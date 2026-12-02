import { randomUUID } from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
  defineAction,
  FolioError,
  type FolioFsService,
  type FolioRuntimeService,
  type JsonStore,
} from '@folio/base-contract'
import { normalizeBrowsePath } from './classify.js'
import { listQuickFolders } from './drives.js'
import { DirectoryViewSchema, type FilesPrefs } from './types.js'

export interface PrefsActionOptions {
  readonly runtime: FolioRuntimeService
  readonly prefsStore: JsonStore<FilesPrefs>
  readonly fs?: FolioFsService
}

function requireDirectory(rawPath: string): Promise<string> {
  const normalized = normalizeBrowsePath(rawPath)
  if (!normalized) {
    return Promise.reject(new FolioError('invalid_path', '目标路径不能为空', 400))
  }
  return fsp.stat(normalized).then(
    stats => {
      if (!stats.isDirectory()) {
        throw new FolioError('not_a_directory', `目标不是有效文件夹: ${normalized}`, 400)
      }
      return normalized
    },
    () => {
      throw new FolioError('not_a_directory', `目标不是有效文件夹: ${normalized}`, 400)
    },
  )
}

function quickFolderKind(id: string): 'custom' | 'pinned' | 'system' {
  if (id.startsWith('custom:')) return 'custom'
  if (id.startsWith('pin:')) return 'pinned'
  return 'system'
}

/** 快捷文件夹增删改与网络驱动器开关；偏好写入 preferences.json。 */
export function createPrefsActionDisposers(
  options: PrefsActionOptions,
): Array<() => void> {
  const { runtime, prefsStore, fs: fsService } = options
  const visibleQuickFolders = async (prefs: FilesPrefs) =>
    listQuickFolders(prefs.pinnedFolders, fsService, {
      overrides: prefs.quickFolderOverrides,
      hidden: prefs.hiddenQuickFolders,
      custom: prefs.customQuickFolders,
    })

  return [
    runtime.registerAction(
      defineAction({
        id: 'files.prefs.tabs.get',
        title: '读取固定目录标签',
        tier: 'read',
        input: z.object({ workspaceId: z.string().min(1).max(128) }),
        run: async ({ workspaceId }) => (await prefsStore.read()).pinnedDirectories
          ?.filter(item => item.workspaceId === workspaceId)
          .map(item => item.path) ?? [],
      }),
    ),
    runtime.registerAction(
      defineAction({
        id: 'files.prefs.tabs.set',
        title: '保存固定目录标签',
        tier: 'modify',
        input: z.object({
          workspaceId: z.string().min(1).max(128),
          paths: z.array(z.string().min(1).max(32767)).max(12),
        }),
        run: async ({ workspaceId, paths }) => {
          const normalized = new Map(paths.map(raw => {
            const path = normalizeBrowsePath(raw)
            return [path.toLowerCase(), path]
          }))
          await prefsStore.update(current => ({
            ...current,
            pinnedDirectories: [
              ...(current.pinnedDirectories ?? []).filter(item => item.workspaceId !== workspaceId),
              ...Array.from(normalized.values(), path => ({ workspaceId, path })),
            ],
          }))
          return Array.from(normalized.values())
        },
      }),
    ),
    runtime.registerAction(
      defineAction({
        id: 'files.prefs.views.get',
        title: '读取文件夹视图偏好',
        tier: 'read',
        input: z.object({ workspaceId: z.string().min(1).max(128) }),
        run: async ({ workspaceId }) => (await prefsStore.read()).directoryViews
          ?.filter(item => item.workspaceId === workspaceId)
          .map(({ path, view }) => ({ path, view })) ?? [],
      }),
    ),
    runtime.registerAction(
      defineAction({
        id: 'files.prefs.views.set',
        title: '保存文件夹视图偏好',
        tier: 'modify',
        input: z.object({
          workspaceId: z.string().min(1).max(128),
          path: z.string().min(1),
          view: DirectoryViewSchema,
        }),
        run: async input => {
          const path = normalizeBrowsePath(input.path).toLowerCase()
          await prefsStore.update(current => ({
            ...current,
            directoryViews: [
              ...(current.directoryViews ?? []).filter(
                item => item.workspaceId !== input.workspaceId || item.path !== path,
              ),
              { ...input, path },
            ].slice(-256),
          }))
          return { saved: true }
        },
      }),
    ),
    runtime.registerAction(
      defineAction({
        id: 'files.prefs.quick.add',
        title: '添加快捷文件夹',
        tier: 'modify',
        input: z.object({
          path: z.string().min(1),
          name: z.string().max(120).optional(),
        }),
        run: async input => {
          const normalized = await requireDirectory(input.path)
          const current = await prefsStore.read()
          const visible = await visibleQuickFolders(current)
          if (visible.some(folder => folder.path.toLowerCase() === normalized.toLowerCase())) {
            throw new FolioError('duplicate_quick_folder', '该文件夹已在快捷文件夹中', 409)
          }
          const id = `custom:${randomUUID()}`
          const name = (input.name?.trim() || path.basename(normalized) || normalized).slice(0, 120)
          const next = await prefsStore.update(curr => ({
            ...curr,
            customQuickFolders: [...curr.customQuickFolders, { id, name, path: normalized }],
          }))
          runtime.events.emitInvalidate('files')
          return { id, prefs: next }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.prefs.quick.update',
        title: '修改快捷文件夹名称或路径',
        tier: 'modify',
        input: z.object({
          id: z.string().min(1),
          name: z.string().max(120).optional(),
          path: z.string().optional(),
        }),
        run: async input => {
          const current = await prefsStore.read()
          const nextPath = input.path !== undefined ? await requireDirectory(input.path) : undefined
          const name = input.name?.trim()
          const visible = await visibleQuickFolders(current)
          const self = visible.find(folder => folder.id === input.id) ?? null
          if (!self) {
            throw new FolioError('quick_folder_not_found', '没有找到该快捷文件夹', 404)
          }
          if (
            nextPath &&
            visible.some(
              folder =>
                folder.id !== input.id && folder.path.toLowerCase() === nextPath.toLowerCase(),
            )
          ) {
            throw new FolioError('duplicate_quick_folder', '该路径已被其他快捷文件夹占用', 409)
          }

          const kind = quickFolderKind(input.id)
          let nextPrefs: FilesPrefs
          if (kind === 'custom') {
            if (!current.customQuickFolders.some(folder => folder.id === input.id)) {
              throw new FolioError('quick_folder_not_found', '没有找到该快捷文件夹', 404)
            }
            nextPrefs = await prefsStore.update(curr => ({
              ...curr,
              customQuickFolders: curr.customQuickFolders.map(folder =>
                folder.id === input.id
                  ? {
                      ...folder,
                      name: name || folder.name,
                      path: nextPath ?? folder.path,
                    }
                  : folder,
              ),
            }))
          } else if (kind === 'pinned') {
            const oldPathRaw = input.id.slice('pin:'.length)
            const pinned = current.pinnedFolders.find(
              candidate => candidate.toLowerCase() === oldPathRaw.toLowerCase(),
            )
            if (!pinned) {
              throw new FolioError('quick_folder_not_found', '没有找到该快捷文件夹', 404)
            }
            const finalPath = nextPath ?? pinned
            const overrides = { ...current.quickFolderOverrides }
            const oldOverride = overrides[input.id]
            delete overrides[input.id]
            const nextId = `pin:${finalPath}`
            const nextName = name || oldOverride?.name
            if (nextName) {
              overrides[nextId] = { ...(overrides[nextId] ?? {}), name: nextName }
            }
            nextPrefs = await prefsStore.update(curr => ({
              ...curr,
              pinnedFolders: curr.pinnedFolders.map(candidate =>
                candidate === pinned ? finalPath : candidate,
              ),
              quickFolderOverrides: overrides,
            }))
          } else {
            const overrides = { ...current.quickFolderOverrides }
            overrides[input.id] = {
              ...(overrides[input.id] ?? {}),
              ...(name ? { name } : {}),
              ...(nextPath ? { path: nextPath } : {}),
            }
            nextPrefs = await prefsStore.update(curr => ({
              ...curr,
              quickFolderOverrides: overrides,
              hiddenQuickFolders: curr.hiddenQuickFolders.filter(hidden => hidden !== input.id),
            }))
          }
          runtime.events.emitInvalidate('files')
          return nextPrefs
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.prefs.quick.remove',
        title: '移除快捷文件夹',
        tier: 'delete',
        input: z.object({
          id: z.string().min(1),
        }),
        run: async input => {
          const current = await prefsStore.read()
          const kind = quickFolderKind(input.id)
          const overrides = { ...current.quickFolderOverrides }
          delete overrides[input.id]
          let nextPrefs: FilesPrefs
          if (kind === 'custom') {
            nextPrefs = await prefsStore.update(curr => ({
              ...curr,
              customQuickFolders: curr.customQuickFolders.filter(folder => folder.id !== input.id),
            }))
          } else if (kind === 'pinned') {
            const oldPathRaw = input.id.slice('pin:'.length)
            nextPrefs = await prefsStore.update(curr => ({
              ...curr,
              pinnedFolders: curr.pinnedFolders.filter(
                candidate => candidate.toLowerCase() !== oldPathRaw.toLowerCase(),
              ),
              quickFolderOverrides: overrides,
            }))
          } else {
            nextPrefs = await prefsStore.update(curr => ({
              ...curr,
              hiddenQuickFolders: Array.from(new Set([...curr.hiddenQuickFolders, input.id])),
              quickFolderOverrides: overrides,
            }))
          }
          runtime.events.emitInvalidate('files')
          return nextPrefs
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.prefs.networkDrives',
        title: '设置是否隐藏网络驱动器',
        tier: 'modify',
        input: z.object({
          hidden: z.boolean(),
        }),
        run: async input => {
          const next = await prefsStore.update(curr => ({
            ...curr,
            hideNetworkDrives: input.hidden,
          }))
          runtime.events.emitInvalidate('files')
          return { hideNetworkDrives: next.hideNetworkDrives }
        },
      }),
    ),
  ]
}
