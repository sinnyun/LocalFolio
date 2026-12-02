/**
 * workspace-files-ui 场景测试的共享装配样板。
 *
 * 文件名不以 `.test.tsx` 结尾，vitest 的 `plugins/*\/src/**\/*.test.tsx` 收集规则不会误收本文件。
 * 场景文件在 `beforeEach(installFilesHarness)` / `afterEach(teardownFilesHarness)` 里接线：
 * RPC 替身、fixture 目录树、剪贴板替身与挂载辅助都在这里，用例只断言界面行为。
 */
import * as React from 'react'
import { vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { FolioInteractionsService, WorkspaceViewProps } from '@folio/base-contract'
import { FolioUiHost } from '@folio/base-ui-kit/client'
import { FrameWorkbench } from '../../../../base-frame-ui/src/frame/FrameWorkbench.js'
import { createFolioFrameService } from '../../../../base-frame-ui/src/frame/service.js'
import { frameStore } from '../../../../base-frame-ui/src/frame/store.js'
import { createFilesApp } from '../../client.js'
import { toPathKey } from '../../format.js'
import type { FavoritesState, FileEntry, FileMetaRecord, TagDef } from '../../types.js'

/** 所有 fixture 的时间基准（2026-11-26 15:00），保证分组与相对时间断言稳定。 */
export const NOW = new Date(2026, 10, 26, 15, 0, 0).getTime()

/** 本用例内发生的 `/lf/rpc/` 调用记录，断言「只请求了该请求的 action」。 */
export const rpcCalls: Array<{ actionId: string; input: unknown }> = []

/** `navigator.clipboard.writeText` 替身，复制路径类用例断言其入参。 */
export const writeTextMock = vi.fn().mockResolvedValue(undefined)

let favoritesState: FavoritesState
let tagsState: TagDef[]
let filesMetaState: Record<string, FileMetaRecord>
let quickFoldersState: Array<{
  id: string
  name: string
  path: string
  kind: string
  pinned: boolean
}>
let hideNetworkDrivesState: boolean

/** 造一条完整的 `FileEntry`，只写用例关心的字段，其余按目录/文件默认值补齐。 */
export function makeEntry(overrides: Partial<FileEntry> & { name: string }): FileEntry {
  const isDir = overrides.isDir ?? false
  return {
    name: overrides.name,
    path: overrides.path ?? `C:\\Data\\${overrides.name}`,
    ext: overrides.ext ?? (isDir ? '' : '.txt'),
    isDir,
    isSymlink: false,
    isHidden: false,
    size: isDir ? 0 : (overrides.size ?? 1024),
    mtimeMs: overrides.mtimeMs ?? NOW,
    ctimeMs: overrides.ctimeMs ?? NOW,
    category: overrides.category ?? (isDir ? 'folder' : 'document'),
    mime: overrides.mime ?? (isDir ? 'inode/directory' : 'text/plain'),
    thumbSupported: overrides.thumbSupported ?? false,
    ...(overrides.projectId !== undefined ? { projectId: overrides.projectId } : {}),
    ...(overrides.projectRelPath !== undefined
      ? { projectRelPath: overrides.projectRelPath }
      : {}),
    ...(overrides.projectThumbKey !== undefined
      ? { projectThumbKey: overrides.projectThumbKey }
      : {}),
    ...(overrides.archiveOnly !== undefined ? { archiveOnly: overrides.archiveOnly } : {}),
  }
}

/** 按 `data-lf-*` 标记与取值找元素（同一标记会成组出现，用例只关心目标那一项）。 */
export function findByDataAttr(attr: string, value: string): HTMLElement | null {
  const nodes = Array.from(document.querySelectorAll(`[${attr}]`))
  return (nodes.find(el => el.getAttribute(attr) === value) as HTMLElement | undefined) ?? null
}

/**
 * 重置 fixture 与全部替身：收藏 / 标签 / 文件元数据为空、标签计数从元数据推导，
 * 目录树固定为 `C:\Data`（含 `SubFolder` 子目录），与用例里的断言保持一致。
 */
export function installFilesHarness(options: { readonly archiveEntry?: boolean } = {}): void {
  frameStore.reset()
  window.localStorage.clear()
  rpcCalls.length = 0
  writeTextMock.mockClear()

  favoritesState = {
    version: 1,
    groups: [{ id: 'default', name: '常用收藏', color: '#3b82f6', order: 0 }],
    items: [],
  }
  tagsState = [
    { id: 'tag_existing', name: '设计稿', color: '#8b5cf6', description: '', createdAt: NOW },
  ]
  filesMetaState = {}
  hideNetworkDrivesState = false
  quickFoldersState = [
    { id: 'home', name: '主目录', path: 'C:\\Data', kind: 'home', pinned: false },
    { id: 'desktop', name: '桌面', path: 'C:\\Data\\Desktop', kind: 'desktop', pinned: false },
  ]

  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: writeTextMock },
  })

  const dataEntries: FileEntry[] = [
    makeEntry({
      name: 'SubFolder',
      path: 'C:\\Data\\SubFolder',
      isDir: true,
      category: 'folder',
    }),
    makeEntry({
      name: 'hero.png',
      path: 'C:\\Data\\hero.png',
      ext: '.png',
      category: 'image',
      mime: 'image/png',
      size: 2048,
      thumbSupported: true,
    }),
    makeEntry({
      name: 'readme.md',
      path: 'C:\\Data\\readme.md',
      ext: '.md',
      category: 'document',
      size: 320,
    }),
    // 归档项目里的逻辑文件：磁盘上没有实体，缩略图与打开都走项目库路由。
    ...(options.archiveEntry
      ? [
          makeEntry({
            name: 'archived.psd',
            path: 'C:\\Data\\archived.psd',
            ext: '.psd',
            category: 'image',
            mime: 'image/vnd.adobe.photoshop',
            size: 8192,
            thumbSupported: true,
            projectId: 'prj_archive',
            projectRelPath: 'renders/archived.psd',
            projectThumbKey: 'tk_archived',
            archiveOnly: true,
          }),
        ]
      : []),
  ]

  const subEntries: FileEntry[] = [
    makeEntry({
      name: 'nested.jpg',
      path: 'C:\\Data\\SubFolder\\nested.jpg',
      ext: '.jpg',
      category: 'image',
      mime: 'image/jpeg',
      size: 4096,
      thumbSupported: true,
    }),
  ]

  const allKnownEntries = [...dataEntries, ...subEntries]

  const computeCounts = (): Record<string, number> => {
    const counts: Record<string, number> = {}
    for (const t of tagsState) counts[t.id] = 0
    for (const rec of Object.values(filesMetaState)) {
      for (const tid of rec.tagIds) {
        if (tid in counts) counts[tid] += 1
      }
    }
    return counts
  }

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const actionId = decodeURIComponent(url.split('/lf/rpc/')[1] ?? '')
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
      rpcCalls.push({ actionId, input: body })

      const okJson = (data: unknown): Response =>
        new Response(JSON.stringify({ ok: true, data }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })

      if (actionId === 'files.roots') {
        const allDrives = [
          {
            id: 'C:',
            name: '本地磁盘 (C:)',
            path: 'C:\\',
            label: '',
            kind: 'fixed',
            totalBytes: 100 * 1024 ** 3,
            freeBytes: 40 * 1024 ** 3,
            usedBytes: 60 * 1024 ** 3,
          },
          {
            id: 'W:',
            name: '网络盘 (W:)',
            path: 'W:\\',
            label: '网络盘',
            kind: 'network',
            totalBytes: 0,
            freeBytes: 0,
            usedBytes: 0,
          },
        ]
        return okJson({
          homePath: 'C:\\Data',
          platform: 'win32',
          quickFolders: quickFoldersState,
          drives: hideNetworkDrivesState
            ? allDrives.filter(drive => drive.kind !== 'network')
            : allDrives,
          pinnedFolders: [],
          hideNetworkDrives: hideNetworkDrivesState,
          hiddenNetworkDriveCount: hideNetworkDrivesState ? 1 : 0,
        })
      }

      if (actionId === 'files.prefs.quick.add') {
        const targetPath = String(body.path)
        const name = String(body.name || targetPath.split('\\').pop() || targetPath)
        if (
          quickFoldersState.some(
            folder => folder.path.toLowerCase() === targetPath.toLowerCase(),
          )
        ) {
          return new Response(JSON.stringify({ ok: false, error: '该文件夹已在快捷文件夹中' }), {
            status: 409,
            headers: { 'content-type': 'application/json' },
          })
        }
        const id = `custom:${quickFoldersState.length + 1}`
        quickFoldersState = [
          ...quickFoldersState,
          { id, name, path: targetPath, kind: 'pinned', pinned: true },
        ]
        return okJson({ id, prefs: {} })
      }

      if (actionId === 'files.prefs.quick.update') {
        const id = String(body.id)
        quickFoldersState = quickFoldersState.map(folder =>
          folder.id === id
            ? {
                ...folder,
                name: body.name !== undefined ? String(body.name) : folder.name,
                path: body.path !== undefined ? String(body.path) : folder.path,
              }
            : folder,
        )
        return okJson({})
      }

      if (actionId === 'files.prefs.tabs.get' || actionId === 'files.prefs.views.get') {
        return okJson([])
      }

      if (actionId === 'files.prefs.tabs.set' || actionId === 'files.prefs.views.set') {
        return okJson({ saved: true })
      }

      if (actionId === 'files.prefs.quick.remove') {
        const id = String(body.id)
        quickFoldersState = quickFoldersState.filter(folder => folder.id !== id)
        return okJson({})
      }

      if (actionId === 'files.prefs.networkDrives') {
        hideNetworkDrivesState = Boolean(body.hidden)
        return okJson({ hideNetworkDrives: hideNetworkDrivesState })
      }

      if (actionId === 'files.shell.contextMenu') {
        return okJson({ supported: true, shown: true })
      }

      if (actionId === 'files.list') {
        const reqPath = String(body.path ?? 'C:\\Data')
        if (reqPath === 'C:\\Data\\SubFolder') {
          return okJson({
            path: 'C:\\Data\\SubFolder',
            parentPath: 'C:\\Data',
            breadcrumbs: [
              { name: 'C:', path: 'C:\\' },
              { name: 'Data', path: 'C:\\Data' },
              { name: 'SubFolder', path: 'C:\\Data\\SubFolder' },
            ],
            entries: subEntries,
            childGroups: [],
            totalEntries: subEntries.length,
            truncated: false,
          })
        }
        return okJson({
          path: 'C:\\Data',
          parentPath: 'C:\\',
          breadcrumbs: [
            { name: 'C:', path: 'C:\\' },
            { name: 'Data', path: 'C:\\Data' },
          ],
          entries: dataEntries,
          childGroups: body.includeSubdirChildren
            ? [
                {
                  folderName: 'SubFolder',
                  folderPath: 'C:\\Data\\SubFolder',
                  entries: subEntries,
                  totalChildren: 1,
                  truncated: false,
                },
              ]
            : [],
          totalEntries: dataEntries.length,
          truncated: false,
        })
      }

      if (actionId === 'files.project.materialize') {
        const paths = Array.isArray((body as { paths?: unknown }).paths)
          ? ((body as { paths: string[] }).paths)
          : []
        return okJson({
          results: paths.map(target => ({
            path: target,
            localPath: target.replace('C:\\Data\\', 'C:\\Cache\\'),
            archiveOnly: Boolean(
              allKnownEntries.find(item => item.path === target)?.archiveOnly,
            ),
          })),
        })
      }

      if (actionId === 'files.tree') {
        return okJson({
          path: String(body.path ?? ''),
          children: [{ name: 'SubFolder', path: 'C:\\Data\\SubFolder', hasSubdirs: false }],
        })
      }

      if (actionId === 'files.inspect') {
        const target = String(body.path ?? '')
        const found = allKnownEntries.find(e => e.path === target) ?? dataEntries[1]
        return okJson({
          entry: found,
          resolvedPath: found.path,
          parentPath: 'C:\\Data',
          readonly: false,
          childCount: null,
          folderChildCount: null,
          fileChildCount: null,
          imageDimensions: found.category === 'image' ? { width: 1920, height: 1080 } : null,
          textPreview: found.name === 'readme.md' ? '# Readme' : null,
          textTruncated: false,
          mediaUrl:
            found.category === 'image'
              ? `/lf/files/media?path=${encodeURIComponent(found.path)}`
              : null,
          thumbUrl: found.thumbSupported
            ? `/lf/files/thumb?path=${encodeURIComponent(found.path)}`
            : null,
        })
      }

      if (actionId === 'files.reveal') {
        return okJson({ revealedPath: body.path })
      }

      // 文件写操作与搜索的替身：只记录调用并返回界面需要的最小结构。
      if (actionId === 'files.ops.createFolder') {
        const name = String(body.name)
        return okJson({
          entry: makeEntry({ name, path: `C:\\Data\\${name}`, isDir: true }),
        })
      }
      if (actionId === 'files.ops.createFile') {
        const name = String(body.name)
        return okJson({
          entry: makeEntry({ name, path: `C:\\Data\\${name}`, size: 0 }),
        })
      }
      if (actionId === 'files.ops.rename') {
        const target = String(body.path)
        const newName = String(body.newName)
        const found = allKnownEntries.find(e => e.path === target) ?? dataEntries[1]!
        return okJson({
          entry: { ...found, name: newName, path: `C:\\Data\\${newName}` },
          oldPath: target,
        })
      }
      if (actionId === 'files.ops.duplicate') {
        const paths = (body.paths as string[]) ?? []
        return okJson({
          created: paths.map((p, i) =>
            makeEntry({
              name: `副本${i + 1}.txt`,
              path: `C:\\Data\\副本${i + 1}.txt`,
            }),
          ),
          failed: [],
        })
      }
      if (actionId === 'files.ops.recycle') {
        const paths = (body.paths as string[]) ?? []
        return okJson({ requested: paths.length, recycled: paths.length, failed: [] })
      }
      if (actionId === 'files.ops.deletePermanent') {
        const paths = (body.paths as string[]) ?? []
        return okJson({ deleted: paths.length, failed: [] })
      }
      if (actionId === 'files.ops.batchRename') {
        const paths = (body.paths as string[]) ?? []
        return okJson({
          renamed: paths.map(p => ({ oldPath: p, newPath: `C:\\Data\\renamed.txt` })),
        })
      }
      if (actionId === 'files.ops.setHidden') {
        const paths = (body.paths as string[]) ?? []
        return okJson({ updated: paths.length, failed: [] })
      }
      if (actionId === 'files.ops.planTransfer') {
        const sources = (body.sources as string[]) ?? []
        const destDir = String(body.destDir ?? 'C:\\Data')
        return okJson({
          mode: body.mode === 'move' ? 'move' : 'copy',
          destDir,
          sources,
          items: sources.map(sourcePath => ({
            path: sourcePath,
            name: sourcePath.split('\\').pop() ?? sourcePath,
            isDir: false,
            bytes: 1024,
            files: 1,
            folders: 0,
          })),
          collisions: [],
          blocked: [],
          totalBytes: sources.length * 1024,
          totalFiles: sources.length,
          totalFolders: 0,
          complete: true,
        })
      }
      if (actionId === 'files.ops.transfer') {
        return okJson({ task: { id: 'task_transfer', title: '复制 1 项到「Data」' } })
      }
      if (actionId === 'files.ops.properties') {
        const target = String(body.path ?? '')
        const found = allKnownEntries.find(e => e.path === target) ?? dataEntries[1]!
        return okJson({
          entry: found,
          resolvedPath: found.path,
          readonly: false,
          folderStats: body.includeFolderStats
            ? { bytes: 2048, files: 2, folders: 1, truncated: false }
            : null,
        })
      }
      if (actionId === 'files.ops.hash') {
        return okJson({ algorithm: 'sha256', hash: 'a'.repeat(64), bytes: 1024 })
      }
      if (actionId === 'files.ops.openTerminal') {
        return okJson({ cwd: body.path })
      }
      if (actionId === 'files.ops.pickFolder') {
        return okJson({ supported: true, cancelled: true, folderPath: null })
      }
      if (actionId === 'files.search') {
        const query = String(body.query ?? '').toLowerCase()
        const entries = allKnownEntries.filter(entry =>
          entry.name.toLowerCase().includes(query.replaceAll('*', '')),
        )
        return okJson({
          rootPath: String(body.rootPath ?? 'C:\\Data'),
          query: String(body.query ?? ''),
          entries,
          scanned: allKnownEntries.length,
          truncated: false,
          reason: null,
        })
      }

      // Favorites mocks
      if (actionId === 'files.favorites.get') {
        return okJson(favoritesState)
      }
      if (actionId === 'files.favorites.add') {
        const favPath = String(body.path)
        const favName = String(body.name || favPath.split('\\').pop() || favPath)
        const groupId = String(body.groupId || 'default')
        const existing = favoritesState.items.find(i => i.path.toLowerCase() === favPath.toLowerCase())
        if (existing) {
          favoritesState = {
            ...favoritesState,
            items: favoritesState.items.map(i =>
              i.id === existing.id ? { ...i, name: favName, groupId } : i,
            ),
          }
        } else {
          favoritesState = {
            ...favoritesState,
            items: [
              ...favoritesState.items,
              {
                id: `fav_${favoritesState.items.length + 1}`,
                groupId,
                name: favName,
                path: favPath,
                order: favoritesState.items.length,
                createdAt: NOW,
              },
            ],
          }
        }
        return okJson(favoritesState)
      }
      if (actionId === 'files.favorites.update') {
        const id = String(body.id)
        favoritesState = {
          ...favoritesState,
          items: favoritesState.items.map(i =>
            i.id === id
              ? {
                  ...i,
                  name: body.name !== undefined ? String(body.name) : i.name,
                  groupId: body.groupId !== undefined ? String(body.groupId) : i.groupId,
                }
              : i,
          ),
        }
        return okJson(favoritesState)
      }
      if (actionId === 'files.favorites.remove') {
        favoritesState = {
          ...favoritesState,
          items: favoritesState.items.filter(
            i =>
              i.id !== body.id &&
              (!body.path || i.path.toLowerCase() !== String(body.path).toLowerCase()),
          ),
        }
        return okJson(favoritesState)
      }
      if (actionId === 'files.favorites.group.create') {
        favoritesState = {
          ...favoritesState,
          groups: [
            ...favoritesState.groups,
            {
              id: `grp_${favoritesState.groups.length + 1}`,
              name: String(body.name),
              color: String(body.color || '#10b981'),
              order: favoritesState.groups.length,
            },
          ],
        }
        return okJson(favoritesState)
      }

      // Metadata & Tag mocks
      if (actionId === 'files.meta.get') {
        return okJson({ tags: tagsState, files: filesMetaState, tagCounts: computeCounts() })
      }
      if (actionId === 'files.meta.set') {
        const filePath = String(body.path)
        const key = toPathKey(filePath)
        const prev = filesMetaState[key]
        const rating = body.rating !== undefined ? Number(body.rating) : (prev?.rating ?? 0)
        const tagIds = body.tagIds !== undefined ? (body.tagIds as string[]) : (prev?.tagIds ?? [])
        const note = body.note !== undefined ? String(body.note) : (prev?.note ?? '')
        if (rating === 0 && tagIds.length === 0 && note.trim() === '') {
          delete filesMetaState[key]
        } else {
          filesMetaState[key] = { path: filePath, rating, tagIds, note, updatedAt: NOW }
        }
        return okJson({
          key,
          record: filesMetaState[key] ?? null,
          tagCounts: computeCounts(),
        })
      }
      if (actionId === 'files.tags.create') {
        const newTag: TagDef = {
          id: `tag_${tagsState.length + 1}`,
          name: String(body.name),
          color: String(body.color || '#3b82f6'),
          description: String(body.description || ''),
          createdAt: NOW,
        }
        tagsState = [...tagsState, newTag]
        return okJson({ tag: newTag, tags: tagsState, tagCounts: computeCounts() })
      }
      if (actionId === 'files.tags.update') {
        const id = String(body.id)
        tagsState = tagsState.map(t =>
          t.id === id
            ? {
                ...t,
                name: body.name !== undefined ? String(body.name) : t.name,
                color: body.color !== undefined ? String(body.color) : t.color,
                description:
                  body.description !== undefined ? String(body.description) : t.description,
              }
            : t,
        )
        return okJson({
          tag: tagsState.find(t => t.id === id),
          tags: tagsState,
          tagCounts: computeCounts(),
        })
      }
      if (actionId === 'files.tags.delete') {
        const id = String(body.id)
        tagsState = tagsState.filter(t => t.id !== id)
        for (const [k, rec] of Object.entries(filesMetaState)) {
          const nextTagIds = rec.tagIds.filter(tid => tid !== id)
          if (rec.rating === 0 && nextTagIds.length === 0 && rec.note.trim() === '') {
            delete filesMetaState[k]
          } else {
            filesMetaState[k] = { ...rec, tagIds: nextTagIds }
          }
        }
        return okJson({ tags: tagsState, files: filesMetaState, tagCounts: computeCounts() })
      }
      if (actionId === 'files.tags.files') {
        const tagId = String(body.tagId)
        const tag = tagsState.find(t => t.id === tagId)!
        const matchedEntries = allKnownEntries.filter(entry =>
          filesMetaState[toPathKey(entry.path)]?.tagIds.includes(tagId),
        )
        return okJson({
          tag,
          entries: matchedEntries,
          missingPaths: [],
          totalCount: matchedEntries.length,
        })
      }

      return okJson({})
    }),
  )
}

/**
 * 挂载文件工作区：注册 files app（可选注入 interactions 服务）后渲染 frame 宿主，
 * `extra` 用来挂桥接层的浮层（例如 fallback 上下文菜单）。
 */
export function mountWorkspace(interactions?: FolioInteractionsService, extra?: React.ReactNode) {
  const service = createFolioFrameService({ View: FrameWorkbench })
  service.registerApp(createFilesApp(interactions ? () => interactions : undefined))
  render(
    <>
      <FolioUiHost />
      {extra}
      <service.WorkspaceHost {...({ workspaceId: 'files' } as WorkspaceViewProps)} />
    </>,
  )
}

/** 用例后清理 DOM 与 `vi.stubGlobal` 装的全局替身。 */
export function teardownFilesHarness(): void {
  cleanup()
  vi.unstubAllGlobals()
}
