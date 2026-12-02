import fsp from 'node:fs/promises'
import os from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import {
  FolioError,
  defineAction,
  type FolioFsService,
  type FolioNativeService,
  type FolioRuntimeService,
  type FolioStorageService,
  type FolioTasksService,
  type FolioThumbsService,
} from '@folio/base-contract'
import { createFileOpsActionDisposers } from './actions-file-ops.js'
import { createPrefsActionDisposers } from './actions-prefs.js'
import { createShellActionDisposers } from './actions-shell.js'
import { createTransferActionDisposers } from './actions-transfer.js'
import { normalizeBrowsePath } from './classify.js'
import { listDrives, listQuickFolders } from './drives.js'
import { createDefaultFavoritesState, createFavoritesManager } from './favorites.js'
import { inspectFile, listDirectory, listTreeChildren, statEntries } from './fs-ops.js'
import {
  createDownloadRouteHandler,
  createMediaRouteHandler,
  createThumbRouteHandler,
} from './media-route.js'
import { createMetadataManager } from './metadata.js'
import type { FilesProjectProvider } from './project-browse.js'
import { FavoritesStateSchema, FilesPrefsSchema, MetadataStateSchema } from './types.js'
import { createFilesDirectoryWatcher } from './watcher.js'
import { createWindowsShellThumbProvider, type ShellThumbProvider } from './win-thumb.js'

export interface RegisterWorkspaceFilesHostOptions {
  readonly runtime: FolioRuntimeService
  readonly storage: FolioStorageService
  readonly fs?: FolioFsService
  readonly thumbs?: FolioThumbsService
  readonly native?: FolioNativeService
  readonly tasks?: FolioTasksService
  readonly thumbProvider?: ShellThumbProvider
  /**
   * 项目库后端（`folioProjectsHost`）的懒取用。装在同一个实例里时，
   * 浏览项目目录会合并清单条目并支持归档内文件；没装则完全退化为纯文件系统浏览。
   */
  readonly projects?: () => FilesProjectProvider | undefined
}

export function registerWorkspaceFilesHost(options: RegisterWorkspaceFilesHostOptions): () => void {
  const { runtime, storage, fs: fsService, thumbs, native, tasks } = options
  const usesSharedServices = Boolean(thumbs || native)
  const ownsThumbProvider = !options.thumbProvider && !usesSharedServices
  const thumbProvider =
    options.thumbProvider ?? (usesSharedServices ? undefined : createWindowsShellThumbProvider(native))

  const pluginStorage = storage.forPlugin('base-files-host')
  const prefsStore = pluginStorage.jsonStore('preferences.json', FilesPrefsSchema, () => ({
    pinnedFolders: [],
    quickFolderOverrides: {},
    hiddenQuickFolders: [],
    customQuickFolders: [],
    hideNetworkDrives: false,
  }))
  const favoritesStore = pluginStorage.jsonStore(
    'favorites.json',
    FavoritesStateSchema,
    createDefaultFavoritesState,
  )
  const metadataStore = pluginStorage.jsonStore('metadata.json', MetadataStateSchema, () => ({
    version: 1 as const,
    tags: [],
    files: {},
  }))

  const favorites = createFavoritesManager(favoritesStore)
  const metadata = createMetadataManager(metadataStore)
  const dirWatcher = createFilesDirectoryWatcher(payload => {
    runtime.events.emitEvent('files:changed', payload)
  }, fsService)

  const projects = (): FilesProjectProvider | undefined => {
    try {
      return options.projects?.() ?? undefined
    } catch {
      return undefined
    }
  }

  /**
   * 归档内条目没有磁盘实体，需要先让项目库的解析器（zpaq 等）给出实体路径。
   * 路径不在项目里或解析不出来时返回 null，调用方按原逻辑报错。
   */
  const resolveProjectTarget = async (
    targetPath: string,
    purpose: 'open' | 'media' | 'reveal' = 'open',
  ): Promise<{ readonly localPath: string; readonly extractedFromArchive: boolean } | null> => {
    const provider = projects()
    if (!provider) return null
    const match = await provider.findProjectForPath(targetPath).catch(() => null)
    if (!match || !match.relPath) return null
    return provider
      .resolveProjectFile(match.project.id, match.relPath, purpose)
      .catch(() => null)
  }

  const fileExists = async (targetPath: string): Promise<boolean> => {
    const st = await fsp.stat(targetPath).catch(() => null)
    return Boolean(st)
  }

  const disposers = [
    runtime.registerAction(
      defineAction({
        id: 'files.roots',
        title: '获取快捷文件夹与驱动器列表',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => {
          const prefs = await prefsStore.read()
          const [quickFolders, allDrives] = await Promise.all([
            listQuickFolders(prefs.pinnedFolders, fsService, {
              overrides: prefs.quickFolderOverrides,
              hidden: prefs.hiddenQuickFolders,
              custom: prefs.customQuickFolders,
            }),
            listDrives(fsService),
          ])
          const networkDriveCount = allDrives.filter(drive => drive.kind === 'network').length
          const drives = prefs.hideNetworkDrives
            ? allDrives.filter(drive => drive.kind !== 'network')
            : allDrives
          return {
            homePath: normalizeBrowsePath(os.homedir()),
            platform: process.platform,
            quickFolders,
            drives,
            pinnedFolders: prefs.pinnedFolders,
            hideNetworkDrives: prefs.hideNetworkDrives,
            hiddenNetworkDriveCount: prefs.hideNetworkDrives ? networkDriveCount : 0,
          }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.list',
        title: '列取本地目录内容',
        tier: 'read',
        input: z
          .object({
            path: z.string().optional(),
            showHidden: z.boolean().optional().default(false),
            includeSubdirChildren: z.boolean().optional().default(false),
            entryLimit: z.number().int().min(1).max(5000).optional(),
            nameSortDir: z.enum(['asc', 'desc']).optional(),
          })
          .default({ showHidden: false, includeSubdirChildren: false }),
        run: async (input, context) => listDirectory({ ...input, projects: projects(), signal: context.signal }),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.tree',
        title: '获取文件树子目录',
        tier: 'read',
        input: z.object({
          path: z.string().min(1),
          showHidden: z.boolean().optional().default(false),
        }),
        run: async input => ({
          path: normalizeBrowsePath(input.path),
          children: await listTreeChildren(input),
        }),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.inspect',
        title: '检查文件详情与预览信息',
        tier: 'read',
        input: z.object({
          path: z.string().min(1),
        }),
        run: async input => inspectFile(input.path, { projects: projects() }),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.entries.stat',
        title: '按路径批量刷新指定文件或目录条目',
        tier: 'read',
        input: z.object({
          paths: z.array(z.string().min(1)).max(200),
        }),
        run: async input => ({
          entries: await statEntries(input.paths),
        }),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.watch.set',
        title: '设置当前需要增量监听的浏览目录',
        tier: 'modify',
        input: z.object({
          paths: z.array(z.string().min(1)).max(8),
        }),
        run: async input => {
          await dirWatcher.setWatchedDirs(input.paths)
          return { watchedCount: input.paths.length }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.reveal',
        title: '在系统资源管理器中打开',
        tier: 'read',
        input: z.object({
          path: z.string().min(1),
        }),
        run: async input => {
          if (!native) {
            throw new FolioError('native_unavailable', '基础桌面原生服务未就绪', 503)
          }
          if (await fileExists(input.path)) {
            return native.revealPath(input.path)
          }
          const resolved = await resolveProjectTarget(input.path, 'reveal')
          if (resolved) {
            return native.revealPath(resolved.localPath)
          }
          return native.revealPath(input.path)
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.preview',
        title: '用系统 Quick Look 预览文件',
        tier: 'read',
        input: z.object({
          path: z.string().min(1),
        }),
        run: async input => {
          if (!native?.previewPath) {
            throw new FolioError('native_unavailable', '基础桌面原生服务未就绪', 503)
          }
          let targetPath = input.path
          let extractedFromArchive = false
          if (!(await fileExists(targetPath))) {
            const resolved = await resolveProjectTarget(targetPath, 'open')
            if (resolved) {
              targetPath = resolved.localPath
              extractedFromArchive = resolved.extractedFromArchive
            }
          }
          const result = await native.previewPath(targetPath)
          if (!result.supported) {
            throw new FolioError(
              'quicklook_unavailable',
              result.reason === 'not-installed'
                ? '未检测到 Quick Look，请先安装 QuickLook（QL-Win）再试'
                : result.reason === 'not-found'
                  ? '目标文件不存在，无法预览'
                  : '当前系统不支持 Quick Look 预览',
              503,
            )
          }
          return { ...result, extractedFromArchive }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.project.materialize',
        title: '把归档内条目提取成可复制的实体路径',
        tier: 'read',
        input: z.object({
          paths: z.array(z.string().min(1)).min(1).max(200),
        }),
        run: async input => {
          const results = await Promise.all(
            input.paths.map(async targetPath => {
              if (await fileExists(targetPath)) {
                return { path: targetPath, localPath: targetPath, archiveOnly: false }
              }
              const resolved = await resolveProjectTarget(targetPath, 'open')
              return {
                path: targetPath,
                localPath: resolved?.localPath ?? null,
                archiveOnly: Boolean(resolved),
              }
            }),
          )
          return { results }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.prefs.pin',
        title: '固定快捷文件夹',
        tier: 'modify',
        input: z.object({
          path: z.string().min(1),
        }),
        run: async input => {
          const normalized = normalizeBrowsePath(input.path)
          const st = await fsp.stat(normalized).catch(() => null)
          if (!st || !st.isDirectory()) {
            throw new FolioError('not_a_directory', `目标不是有效文件夹: ${normalized}`, 400)
          }
          const next = await prefsStore.update(curr => {
            const exists = curr.pinnedFolders.some(
              p => p.toLowerCase() === normalized.toLowerCase(),
            )
            return exists ? curr : { ...curr, pinnedFolders: [...curr.pinnedFolders, normalized] }
          })
          runtime.events.emitInvalidate('files', normalized)
          return next
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.prefs.unpin',
        title: '取消固定快捷文件夹',
        tier: 'modify',
        input: z.object({
          path: z.string().min(1),
        }),
        run: async input => {
          const normalized = normalizeBrowsePath(input.path)
          const next = await prefsStore.update(curr => ({
            ...curr,
            pinnedFolders: curr.pinnedFolders.filter(
              p => p.toLowerCase() !== normalized.toLowerCase(),
            ),
          }))
          runtime.events.emitInvalidate('files', normalized)
          return next
        },
      }),
    ),

    ...createPrefsActionDisposers({ runtime, prefsStore, fs: fsService }),
    ...createShellActionDisposers({ runtime, native, resolveProjectTarget }),
    // Favorites actions
    runtime.registerAction(
      defineAction({
        id: 'files.favorites.get',
        title: '读取文件夹收藏夹与分组',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => favorites.get(),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.favorites.add',
        title: '添加文件夹到收藏夹',
        tier: 'modify',
        input: z.object({
          path: z.string().min(1),
          name: z.string().optional(),
          groupId: z.string().optional(),
        }),
        run: async input => {
          const next = await favorites.add(input)
          runtime.events.emitInvalidate('files', input.path)
          return next
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.favorites.update',
        title: '更新收藏文件夹信息',
        tier: 'modify',
        input: z.object({
          id: z.string().min(1),
          name: z.string().optional(),
          groupId: z.string().optional(),
          order: z.number().int().optional(),
        }),
        run: async input => {
          const next = await favorites.update(input)
          runtime.events.emitInvalidate('files', input.id)
          return next
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.favorites.remove',
        title: '移除收藏文件夹',
        tier: 'delete',
        input: z.object({
          id: z.string().optional(),
          path: z.string().optional(),
        }),
        run: async input => {
          const next = await favorites.remove(input)
          runtime.events.emitInvalidate('files', input.id ?? input.path)
          return next
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.favorites.group.create',
        title: '创建收藏夹分组',
        tier: 'modify',
        input: z.object({
          name: z.string().min(1),
          color: z.string().optional(),
        }),
        run: async input => {
          const next = await favorites.createGroup(input)
          runtime.events.emitInvalidate('files')
          return next
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.favorites.group.update',
        title: '更新收藏夹分组',
        tier: 'modify',
        input: z.object({
          id: z.string().min(1),
          name: z.string().optional(),
          color: z.string().optional(),
          order: z.number().int().optional(),
        }),
        run: async input => {
          const next = await favorites.updateGroup(input)
          runtime.events.emitInvalidate('files')
          return next
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.favorites.group.delete',
        title: '删除收藏夹分组',
        tier: 'delete',
        input: z.object({
          id: z.string().min(1),
          mode: z.enum(['move-to-default', 'delete-items']).optional(),
        }),
        run: async input => {
          const next = await favorites.deleteGroup(input)
          runtime.events.emitInvalidate('files')
          return next
        },
      }),
    ),

    // Metadata & Tag actions
    runtime.registerAction(
      defineAction({
        id: 'files.meta.get',
        title: '读取文件标签、星级与备注索引',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => metadata.get(),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.meta.set',
        title: '设置文件星级、标签或备注',
        tier: 'modify',
        input: z.object({
          path: z.string().min(1),
          rating: z.number().int().min(0).max(5).optional(),
          tagIds: z.array(z.string()).optional(),
          note: z.string().optional(),
        }),
        run: async input => {
          const res = await metadata.setFileMeta(input)
          runtime.events.emitInvalidate('files', res.key)
          return res
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.meta.pruneMissing',
        title: '清理已失效的文件元数据记录',
        tier: 'delete',
        input: z.object({
          paths: z.array(z.string().min(1)),
        }),
        run: async input => {
          const res = await metadata.pruneMissing(input)
          runtime.events.emitInvalidate('files')
          return res
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.tags.create',
        title: '创建文件标签',
        tier: 'modify',
        input: z.object({
          name: z.string().min(1),
          color: z.string().optional(),
          description: z.string().optional(),
        }),
        run: async input => {
          const res = await metadata.createTag(input)
          runtime.events.emitInvalidate('files')
          return res
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.tags.update',
        title: '更新文件标签',
        tier: 'modify',
        input: z.object({
          id: z.string().min(1),
          name: z.string().optional(),
          color: z.string().optional(),
          description: z.string().optional(),
        }),
        run: async input => {
          const res = await metadata.updateTag(input)
          runtime.events.emitInvalidate('files')
          return res
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.tags.delete',
        title: '删除文件标签',
        tier: 'delete',
        input: z.object({
          id: z.string().min(1),
        }),
        run: async input => {
          const res = await metadata.deleteTag(input)
          runtime.events.emitInvalidate('files')
          return res
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.tags.files',
        title: '聚合获取指定标签下的本地文件',
        tier: 'read',
        input: z.object({
          tagId: z.string().min(1),
        }),
        run: async input => metadata.listTagFiles(input),
      }),
    ),

    runtime.registerRoute(
      'GET',
      '/files/thumb',
      createThumbRouteHandler({ thumbs, native, thumbProvider }),
    ),
    runtime.registerRoute(
      'GET',
      '/files/media',
      createMediaRouteHandler(fsService, async targetPath => {
        const resolved = await resolveProjectTarget(targetPath, 'media')
        return resolved?.localPath ?? null
      }),
    ),
    runtime.registerRoute(
      'GET',
      '/files/download',
      createDownloadRouteHandler(fsService, async targetPath => {
        const resolved = await resolveProjectTarget(targetPath, 'media')
        return resolved?.localPath ?? null
      }),
    ),

    // 文件写操作（新建 / 重命名 / 删除 / 批量重命名 / 搜索 / 属性）
    ...createFileOpsActionDisposers({ runtime, native, resolveProjectTarget }),
    // 复制 / 移动（后台任务 + 冲突策略 + 失败重试）
    ...createTransferActionDisposers({ runtime, tasks }),
  ]

  return () => {
    dirWatcher.dispose()
    for (const dispose of disposers.reverse()) dispose()
    if (ownsThumbProvider && thumbProvider) {
      thumbProvider.dispose()
    }
  }
}

export const name = 'base-files-host'
export const inject = [
  'folioRuntime',
  'folioStorage',
  'folioThumbs',
  'folioNative',
  'folioFs',
] as const

export function apply(ctx: Context): void {
  ctx.effect(
    () =>
      registerWorkspaceFilesHost({
        runtime: ctx.folioRuntime,
        storage: ctx.folioStorage,
        fs: ctx.folioFs,
        thumbs: ctx.folioThumbs,
        native: ctx.folioNative,
        // 任务服务按可选消费：没装 base-tasks-host 时复制 / 移动动作返回 503，其余能力照常。
        tasks: ctx.get('folioTasks'),
        // 项目库按可选消费：装了就把项目目录合并成归档感知的浏览视图。
        projects: () => ctx.get('folioProjectsHost') as FilesProjectProvider | undefined,
      }),
    'base-files-host: actions + thumb/media routes',
  )
}

export default { name, inject, apply }

export { createWindowsShellThumbProvider, createNoopShellThumbProvider } from './win-thumb.js'
export type { ShellThumbProvider } from './win-thumb.js'
export * from './types.js'
export * from './classify.js'
export * from './actions-file-ops.js'
export * from './actions-prefs.js'
export * from './actions-shell.js'
export * from './actions-transfer.js'
export * from './file-ops.js'
export * from './transfer.js'
export * from './search.js'
export * from './names.js'
