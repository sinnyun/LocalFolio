import {
  defineAction,
  FolioError,
  type FolioNativeService,
  type FolioRuntimeService,
  type JsonStore,
} from '@folio/base-contract'
import { z } from 'zod'
import { probeDirectories } from './liveness.js'
import { defaultDisplayName, isAbsolutePath, normalizeProjectPath } from './paths.js'
import type { ActiveProjectRecord, ActiveProjectView, ActiveProjectsStore } from './types.js'

export interface ActiveActionOptions {
  readonly runtime: FolioRuntimeService
  readonly store: JsonStore<ActiveProjectsStore>
  readonly native?: () => FolioNativeService | undefined
  /** 测试注入点：替换失效探测的 stat 实现。 */
  readonly stat?: (targetPath: string) => Promise<{ isDirectory(): boolean }>
}

const PathInput = z.object({ path: z.string().min(1) })

function requireAbsolute(rawPath: string): string {
  if (!isAbsolutePath(rawPath)) {
    throw new FolioError('invalid_path', `需要绝对路径：${rawPath}`, 400)
  }
  return normalizeProjectPath(rawPath)
}

async function assertDirectory(
  targetPath: string,
  stat: ActiveActionOptions['stat'],
): Promise<void> {
  const probe = stat ?? (p => import('node:fs/promises').then(fsp => fsp.stat(p)))
  try {
    const stats = await probe(targetPath)
    if (!stats.isDirectory()) {
      throw new FolioError('not_a_directory', `目标不是文件夹：${targetPath}`, 400)
    }
  } catch (error) {
    if (error instanceof FolioError) throw error
    throw new FolioError('not_a_directory', `目标文件夹不可访问：${targetPath}`, 400)
  }
}

function sortByAddedAt(projects: readonly ActiveProjectRecord[]): ActiveProjectRecord[] {
  return [...projects].sort((left, right) => left.addedAt - right.addedAt)
}

export function createActiveProjectActionDisposers(
  options: ActiveActionOptions,
): Array<() => void> {
  const { runtime, store, native, stat } = options

  return [
    runtime.registerAction(
      defineAction({
        id: 'active.projects.list',
        title: '列出进行中项目',
        description: '返回用户手动标记的项目文件夹，并附带失效探测结果。探测带硬超时，不会挂住界面。',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => {
          const current = await store.read()
          const targets = current.projects.map(project => project.path)
          const liveness = await probeDirectories(targets, stat === undefined ? {} : { stat })

          let anyCheckTimedOut = false
          const projects: ActiveProjectView[] = sortByAddedAt(current.projects).map(project => {
            const probe = liveness.get(project.path)
            if (probe?.timedOut) {
              anyCheckTimedOut = true
              return { ...project, missing: false, checkTimedOut: true }
            }
            if (probe?.missing) {
              return {
                ...project,
                missing: true,
                ...(probe.reason === undefined ? {} : { missingReason: probe.reason }),
                ...(probe.message === undefined ? {} : { missingMessage: probe.message }),
              }
            }
            return { ...project, missing: false }
          })

          return {
            projects,
            lastSelectedPath: current.lastSelectedPath,
            anyCheckTimedOut,
          }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'active.projects.add',
        title: '标记为进行中项目',
        description: '把一个绝对路径的文件夹标记为进行中项目。重复添加是幂等的。',
        tier: 'modify',
        input: z.object({
          path: z.string().min(1),
          displayName: z.string().min(1).max(120).optional(),
        }),
        run: async input => {
          const normalized = requireAbsolute(input.path)
          const existing = (await store.read()).projects.find(
            project => project.path === normalized,
          )
          if (existing) return existing

          await assertDirectory(normalized, stat)
          const now = Date.now()
          const record: ActiveProjectRecord = {
            path: normalized,
            // 显示名取**用户输入的原路径**的文件夹名：规范化会小写，用它当标签会
            // 把 `2024-客户A` 变成 `2024-客户a`。
            displayName: (input.displayName ?? defaultDisplayName(input.path)).trim(),
            addedAt: now,
            lastOpenedAt: now,
          }
          if (record.displayName === '') {
            throw new FolioError('invalid_display_name', '显示名不能为空', 400)
          }

          await store.update(current =>
            current.projects.some(project => project.path === normalized)
              ? current
              : { ...current, projects: [...current.projects, record] },
          )
          return record
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'active.projects.rename',
        title: '重命名进行中项目',
        description: '只改显示名，不碰磁盘上的文件夹名。',
        tier: 'modify',
        input: z.object({
          path: z.string().min(1),
          displayName: z.string().min(1).max(120),
        }),
        run: async input => {
          const normalized = normalizeProjectPath(input.path)
          const displayName = input.displayName.trim()
          if (displayName === '') {
            throw new FolioError('invalid_display_name', '显示名不能为空', 400)
          }

          let updated: ActiveProjectRecord | null = null
          await store.update(current => ({
            ...current,
            projects: current.projects.map(project => {
              if (project.path !== normalized) return project
              updated = { ...project, displayName }
              return updated
            }),
          }))
          if (updated === null) {
            throw new FolioError('project_not_found', '没有这个进行中项目', 404)
          }
          return updated
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'active.projects.remove',
        title: '移除进行中项目',
        description: '只删除本工作区的记录，绝不触碰磁盘上的任何文件。',
        tier: 'delete',
        input: PathInput,
        run: async input => {
          const normalized = normalizeProjectPath(input.path)
          const before = await store.read()
          if (!before.projects.some(project => project.path === normalized)) {
            throw new FolioError('project_not_found', '没有这个进行中项目', 404)
          }
          await store.update(current => ({
            ...current,
            projects: current.projects.filter(project => project.path !== normalized),
            lastSelectedPath:
              current.lastSelectedPath === normalized ? null : current.lastSelectedPath,
          }))
          return { removed: true }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'active.projects.relink',
        title: '重新链接进行中项目',
        description: '文件夹被改名或移动后，把记录指向新的路径；保留显示名与添加时间。',
        tier: 'modify',
        input: z.object({
          path: z.string().min(1),
          newPath: z.string().min(1),
        }),
        run: async input => {
          const normalized = normalizeProjectPath(input.path)
          const nextPath = requireAbsolute(input.newPath)
          const current = await store.read()
          const target = current.projects.find(project => project.path === normalized)
          if (!target) {
            throw new FolioError('project_not_found', '没有这个进行中项目', 404)
          }
          if (nextPath !== normalized && current.projects.some(project => project.path === nextPath)) {
            throw new FolioError('duplicate_project', '该文件夹已经被标记为另一个进行中项目', 409)
          }
          await assertDirectory(nextPath, stat)

          const updated: ActiveProjectRecord = { ...target, path: nextPath }
          await store.update(state => ({
            ...state,
            projects: state.projects.map(project =>
              project.path === normalized ? updated : project,
            ),
            lastSelectedPath:
              state.lastSelectedPath === normalized ? nextPath : state.lastSelectedPath,
          }))
          return updated
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'active.projects.select',
        title: '记住当前选中的进行中项目',
        description: '用于「打开工作区时恢复上次选中的项目」。传 null 清空。',
        tier: 'modify',
        input: z.object({ path: z.string().min(1).nullable() }),
        run: async input => {
          if (input.path === null) {
            await store.update(current => ({ ...current, lastSelectedPath: null }))
            return { lastSelectedPath: null }
          }

          const normalized = normalizeProjectPath(input.path)
          const now = Date.now()
          let found = false
          await store.update(current => ({
            ...current,
            lastSelectedPath: normalized,
            projects: current.projects.map(project => {
              if (project.path !== normalized) return project
              found = true
              return { ...project, lastOpenedAt: now }
            }),
          }))
          if (!found) {
            throw new FolioError('project_not_found', '没有这个进行中项目', 404)
          }
          return { lastSelectedPath: normalized }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'active.projects.pickFolder',
        title: '选择进行中项目文件夹',
        description: '调用系统文件夹选择框。未安装原生能力时返回 unsupported。',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => {
          const service = native?.()
          if (!service) {
            return { supported: false, cancelled: true, folderPath: null }
          }
          const result = await service.pickFolder({ title: '选择要进行中的项目文件夹' })
          return {
            supported: result.supported,
            cancelled: result.cancelled,
            folderPath: result.folderPath,
          }
        },
      }),
    ),
  ]
}
