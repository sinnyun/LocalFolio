import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
  FolioError,
  defineAction,
  type FolioNativeService,
  type LibraryRoot,
  type ProjectCheckResult,
  type ProjectDetailResult,
  type ProjectFileResolveContext,
  type ProjectFileResolver,
} from '@folio/base-contract'
import { computeLibraryId, isPathInside, normalizeProjectPath } from './classify.js'
import {
  EMPTY_CHANGE_SUMMARY,
  buildProjectSummary,
  toHostRecord,
  type ScanDeps,
  type ScanHelpers,
} from './scan.js'

/** 库 / 详情 / 同步九件动作与缩略图、文件三件动作需要的依赖。 */
export interface LibraryActionDeps extends ScanDeps, ScanHelpers {
  readonly native: FolioNativeService
  readonly getSortedResolvers: () => ProjectFileResolver[]
}

/**
 * 把项目内的相对路径解析成一个可交给系统处理的实际文件路径。
 * 压缩包内的条目必须先由扩展解析器解出来，`open` 与 Quick Look 预览共用这一条链路。
 */
async function resolveFileForSystem(
  deps: Pick<LibraryActionDeps, 'resolveProjectById' | 'metaStore' | 'getSortedResolvers'>,
  input: { projectId: string; relPath: string },
): Promise<{ localPath: string; extractedFromArchive: boolean }> {
  const summary = await deps.resolveProjectById(input.projectId)
  if (!summary) {
    throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
  }
  const absPath = normalizeProjectPath(path.join(summary.path, input.relPath))
  if (!isPathInside(summary.path, absPath)) {
    throw new FolioError('forbidden_path', '拒绝越权路径访问', 403)
  }
  const liveStat = await fsp.stat(absPath).catch(() => null)
  if (liveStat?.isFile()) {
    return { localPath: absPath, extractedFromArchive: false }
  }

  const manifest = await deps.metaStore.readManifest(summary.path, summary.id)
  const entry = manifest?.groups.flatMap(g => g.files).find(f => f.relPath === input.relPath)
  const ctx: ProjectFileResolveContext = {
    project: toHostRecord(summary),
    relPath: input.relPath,
    thumbKey: entry?.thumbKey,
    archive: manifest?.archive ?? null,
  }
  for (const resolver of deps.getSortedResolvers()) {
    if (!resolver.resolveForOpen) continue
    const resolved = await resolver.resolveForOpen(ctx)
    if (resolved?.localPath) {
      return {
        localPath: resolved.localPath,
        extractedFromArchive: Boolean(resolved.extractedFromArchive),
      }
    }
  }

  throw new FolioError('not_found', `文件不存在: ${input.relPath}`, 404)
}

/** `projects.libraries.*`、`projects.project.get`、`projects.detail.*`、`projects.sync` 共 9 个动作。 */
export function registerLibraryActions(deps: LibraryActionDeps): (() => void)[] {
  const {
    runtime,
    native,
    indexStore,
    metaStore,
    resolveProjectById,
    runScanInWorker,
    runCheckInWorker,
    upsertProjectsInIndex,
    enqueueLibraryScanTask,
    syncSingleProject,
  } = deps

  return [
    runtime.registerAction(
      defineAction({
        id: 'projects.libraries.list',
        title: '获取项目库与项目轻量索引',
        tier: 'read',
        input: z
          .object({
            libraryId: z.string().optional(),
          })
          .default({}),
        run: async input => {
          const idx = await indexStore.read()
          if (!input.libraryId) return idx
          return {
            version: idx.version,
            libraries: idx.libraries.filter(l => l.id === input.libraryId),
            projects: idx.projects.filter(p => p.libraryId === input.libraryId),
          }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.project.get',
        title: '按 ID 获取单个项目的轻量索引摘要',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
        }),
        run: async input => ({
          summary: await resolveProjectById(input.projectId),
        }),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.libraries.pickFolder',
        title: '打开系统文件夹选择框添加项目库',
        tier: 'read',
        input: z
          .object({
            initialDir: z.string().optional(),
          })
          .default({}),
        run: async input =>
          native.pickFolder({
            title: '选择要加入项目库的根目录',
            initialDir: input.initialDir,
          }),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.libraries.add',
        title: '添加项目库根目录并启动后台扫描',
        tier: 'modify',
        input: z.object({
          rootPath: z.string().min(1),
          name: z.string().optional(),
        }),
        run: async input => {
          const normalizedRoot = normalizeProjectPath(input.rootPath)
          if (!normalizedRoot) {
            throw new FolioError('invalid_path', '库目录路径不能为空', 400)
          }
          let st: fs.Stats
          try {
            st = await fsp.stat(normalizedRoot)
          } catch {
            throw new FolioError('not_found', `库目录不存在: ${normalizedRoot}`, 404)
          }
          if (!st.isDirectory()) {
            throw new FolioError('not_a_directory', `目标不是有效文件夹: ${normalizedRoot}`, 400)
          }

          const libraryId = computeLibraryId(normalizedRoot)
          const libName = input.name?.trim() || path.basename(normalizedRoot) || normalizedRoot
          const now = Date.now()
          let savedLibrary!: LibraryRoot

          await indexStore.update(curr => {
            const existing = curr.libraries.find(l => l.id === libraryId)
            if (existing) {
              savedLibrary = { ...existing, name: libName }
              return {
                ...curr,
                libraries: curr.libraries.map(l => (l.id === libraryId ? savedLibrary : l)),
              }
            }
            savedLibrary = {
              id: libraryId,
              name: libName,
              rootPath: normalizedRoot,
              addedAt: now,
              lastScannedAt: null,
              projectCount: 0,
            }
            return {
              ...curr,
              libraries: [...curr.libraries, savedLibrary],
            }
          })

          runtime.events.emitInvalidate('projects', libraryId)
          const task = enqueueLibraryScanTask(savedLibrary, 'add')
          return { library: savedLibrary, task }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.libraries.remove',
        title: '移除项目库索引（不删除磁盘文件）',
        tier: 'delete',
        input: z.object({
          libraryId: z.string().min(1),
        }),
        run: async input => {
          await indexStore.update(curr => ({
            version: 1,
            libraries: curr.libraries.filter(l => l.id !== input.libraryId),
            projects: curr.projects.filter(p => p.libraryId !== input.libraryId),
          }))
          runtime.events.emitInvalidate('projects', input.libraryId)
          return { removedLibraryId: input.libraryId }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.libraries.rescan',
        title: '后台重新扫描项目库并检测变更',
        tier: 'modify',
        input: z.object({
          libraryId: z.string().min(1),
        }),
        run: async input => {
          const idx = await indexStore.read()
          const lib = idx.libraries.find(l => l.id === input.libraryId)
          if (!lib) {
            throw new FolioError('library_not_found', `项目库不存在: ${input.libraryId}`, 404)
          }
          const task = enqueueLibraryScanTask(lib, 'rescan')
          return { library: lib, task }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.detail.get',
        title: '获取单个项目的就地清单与分组结构',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
        }),
        run: async (input): Promise<ProjectDetailResult> => {
          const summary = await resolveProjectById(input.projectId)
          if (!summary) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          let manifest = await metaStore.readManifest(summary.path, summary.id)
          if (!manifest) {
            const scanRes = await runScanInWorker(summary.path, null)
            manifest = { ...scanRes.manifest, projectId: summary.id, name: summary.name }
            const writeRes = await metaStore.writeManifest(summary.path, manifest)
            const refreshedSummary = buildProjectSummary({
              libraryId: summary.libraryId,
              projectPath: summary.path,
              manifest,
              hasChanges: false,
              changeSummary: EMPTY_CHANGE_SUMMARY,
              missing: false,
              metaWritable: writeRes.metaWritable,
            })
            await upsertProjectsInIndex(summary.libraryId, null, [refreshedSummary], false)
            return { summary: refreshedSummary, manifest }
          }
          return { summary, manifest }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.checkChanges',
        title: '检测单个项目的文件变更（size+mtimeMs）',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
        }),
        run: async (input): Promise<ProjectCheckResult> => {
          const summary = await resolveProjectById(input.projectId)
          if (!summary) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          const manifest = await metaStore.readManifest(summary.path, summary.id)
          if (!manifest) {
            return {
              projectId: summary.id,
              hasChanges: true,
              changeSummary: { added: 0, modified: 0, removed: 0 },
              missing: false,
            }
          }
          const check = await runCheckInWorker(summary.path, manifest)
          await indexStore.update(curr => ({
            ...curr,
            projects: curr.projects.map(p =>
              p.id === summary.id
                ? {
                    ...p,
                    hasChanges: check.hasChanges,
                    changeSummary: check.changeSummary,
                    missing: check.missing,
                    extractedUnmodified: check.extractedUnmodified ?? 0,
                  }
                : p,
            ),
          }))
          runtime.events.emitInvalidate('projects', summary.id)
          return check
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.sync',
        title: '增量更新项目元数据并清理失效缩略图',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
        }),
        run: async (input): Promise<ProjectDetailResult> => {
          const summary = await resolveProjectById(input.projectId)
          if (!summary) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          return syncSingleProject(summary)
        },
      }),
    ),
  ]
}

/** `projects.thumbs.warmGroup`、`projects.file.open`、`projects.file.reveal` 共 3 个动作。 */
export function registerProjectFileActions(deps: LibraryActionDeps): (() => void)[] {
  const {
    runtime,
    native,
    metaStore,
    thumbService,
    resolveProjectById,
    getSortedResolvers,
  } = deps

  return [
    runtime.registerAction(
      defineAction({
        id: 'projects.thumbs.warmGroup',
        title: '按需预热指定文件夹分组缩略图',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          folderRelPath: z.string(),
          limit: z.number().int().min(1).max(60).optional().default(24),
        }),
        run: async input => {
          const summary = await resolveProjectById(input.projectId)
          if (!summary) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          const manifest = await metaStore.readManifest(summary.path, summary.id)
          if (!manifest) return { warmed: 0 }
          const group = manifest.groups.find(g => g.relPath === input.folderRelPath)
          if (!group) return { warmed: 0 }
          const warmed = await thumbService.warmGroupThumbs(
            summary.path,
            summary.id,
            group.files,
            input.limit,
          )
          return { warmed }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.file.open',
        title: '使用系统默认程序打开项目文件',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
          relPath: z.string().min(1),
        }),
        run: async input => {
          const resolved = await resolveFileForSystem(deps, input)
          const res = await native.openPath(resolved.localPath)
          return { ...res, extractedFromArchive: resolved.extractedFromArchive }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.file.preview',
        title: '用系统 Quick Look 预览项目文件',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
          relPath: z.string().min(1),
        }),
        run: async input => {
          if (!native.previewPath) {
            throw new FolioError('native_unavailable', '基础桌面原生服务未就绪', 503)
          }
          const resolved = await resolveFileForSystem(deps, input)
          const res = await native.previewPath(resolved.localPath)
          if (!res.supported) {
            throw new FolioError(
              'quicklook_unavailable',
              res.reason === 'not-installed'
                ? '未检测到 Quick Look，请先安装 QuickLook（QL-Win）再试'
                : '当前系统不支持 Quick Look 预览',
              503,
            )
          }
          return { ...res, extractedFromArchive: resolved.extractedFromArchive }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.file.reveal',
        title: '在系统资源管理器中定位项目或文件',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
          relPath: z.string().optional(),
        }),
        run: async input => {
          const summary = await resolveProjectById(input.projectId)
          if (!summary) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          const targetPath = input.relPath
            ? normalizeProjectPath(path.join(summary.path, input.relPath))
            : summary.path
          if (input.relPath && !isPathInside(summary.path, targetPath)) {
            throw new FolioError('forbidden_path', '拒绝越权路径访问', 403)
          }
          const exists = await fsp.stat(targetPath).catch(() => null)
          if (exists) {
            return native.revealPath(targetPath)
          }

          if (input.relPath) {
            const manifest = await metaStore.readManifest(summary.path, summary.id)
            const entry = manifest?.groups
              .flatMap(g => g.files)
              .find(f => f.relPath === input.relPath)
            const ctx: ProjectFileResolveContext = {
              project: toHostRecord(summary),
              relPath: input.relPath,
              thumbKey: entry?.thumbKey,
              archive: manifest?.archive ?? null,
            }
            for (const resolver of getSortedResolvers()) {
              if (!resolver.resolveForReveal) continue
              const resolved = await resolver.resolveForReveal(ctx)
              if (resolved?.localPath) {
                return native.revealPath(resolved.localPath)
              }
            }
          }

          return native.revealPath(targetPath)
        },
      }),
    ),
  ]
}