import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import { toast } from '@folio/base-ui-kit/client'
import { toPathKey } from '../format.js'
import { computeTagCountsLocal, type FilesState } from '../state/files-state.js'
import type { FilesNavigation } from './use-files-navigation.js'
import type {
  FavoritesState,
  FileEntry,
  FileMetaRecord,
  MetadataSnapshot,
  PaneId,
  RootsResult,
  TagDef,
} from '../types.js'

export interface FilesData {
  refreshRoots: () => Promise<void>
  refreshFavorites: () => Promise<void>
  refreshMetadata: () => Promise<void>
  pinFolder: (dirPath: string) => Promise<void>
  unpinFolder: (dirPath: string) => Promise<void>
  addQuickFolder: (input: { name?: string; path: string }) => Promise<boolean>
  updateQuickFolder: (input: {
    id: string
    name?: string
    path?: string
  }) => Promise<boolean>
  removeQuickFolder: (id: string) => Promise<void>
  setHideNetworkDrives: (hidden: boolean) => Promise<void>
  pickFolder: (options?: { title?: string; initialDir?: string }) => Promise<string | null>
  showShellContextMenu: (input: {
    path: string
    paths?: readonly string[]
    x?: number
    y?: number
    background?: boolean
  }) => Promise<void>
  revealInExplorer: (targetPath: string) => Promise<void>
  /** 用系统 Quick Look 预览文件（图片、 PDF、视频等统一走这一条）。 */
  previewEntry: (entry: FileEntry) => Promise<void>
  isFavoritePath: (dirPath: string) => boolean
  addFavorite: (dirPath: string, name?: string, groupId?: string) => Promise<void>
  updateFavorite: (input: {
    id: string
    name?: string
    groupId?: string
    order?: number
  }) => Promise<void>
  removeFavorite: (input: { id?: string; path?: string }) => Promise<void>
  createFavoriteGroup: (name: string, color?: string) => Promise<void>
  updateFavoriteGroup: (input: {
    id: string
    name?: string
    color?: string
    order?: number
  }) => Promise<void>
  deleteFavoriteGroup: (id: string, mode?: 'move-to-default' | 'delete-items') => Promise<void>
  getFileMeta: (filePath: string) => FileMetaRecord | null
  setFileMeta: (
    filePath: string,
    patch: { rating?: number; tagIds?: readonly string[]; note?: string },
  ) => Promise<void>
  createTag: (name: string, color?: string, description?: string) => Promise<TagDef | null>
  updateTag: (input: {
    id: string
    name?: string
    color?: string
    description?: string
  }) => Promise<void>
  deleteTag: (id: string) => Promise<void>
  pruneMissingTaggedFiles: (paneId: PaneId) => Promise<void>
}

export function useFilesData(state: FilesState, navigation: FilesNavigation): FilesData {
  const {
    favoritesRef,
    metadataRef,
    setRoots,
    setRootsLoading,
    setFavorites,
    setPanes,
    panesRef,
    selectedEntryRef,
    commitMetadata,
    markSelfApplied,
  } = state
  const { loadTagView, goUp } = navigation

  const refreshRoots = React.useCallback(async () => {
    setRootsLoading(true)
    try {
      const res = await rpcCall<RootsResult>('files.roots', {})
      setRoots(res)
    } catch (err) {
      toast({
        title: '无法加载驱动器与快捷目录',
        description: err instanceof Error ? err.message : String(err),
        tone: 'danger',
      })
    } finally {
      setRootsLoading(false)
    }
  }, [])

  const refreshFavorites = React.useCallback(async () => {
    try {
      const res = await rpcCall<FavoritesState>('files.favorites.get', {})
      if (res && Array.isArray(res.groups)) {
        setFavorites(res)
      }
    } catch {
      // Optional in older hosts or mocked tests
    }
  }, [])

  const refreshMetadata = React.useCallback(async () => {
    try {
      const res = await rpcCall<MetadataSnapshot>('files.meta.get', {})
      if (res && Array.isArray(res.tags)) {
        commitMetadata(res)
      }
    } catch {
      // Optional in older hosts or mocked tests
    }
  }, [commitMetadata])

  const pinFolder = React.useCallback(
    async (dirPath: string) => {
      try {
        await rpcCall('files.prefs.pin', { path: dirPath })
        markSelfApplied(dirPath)
        await refreshRoots()
        toast({ title: '已添加到快捷文件夹', description: dirPath, tone: 'success' })
      } catch (err) {
        toast({
          title: '添加快捷文件夹失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [markSelfApplied, refreshRoots],
  )

  const unpinFolder = React.useCallback(
    async (dirPath: string) => {
      try {
        await rpcCall('files.prefs.unpin', { path: dirPath })
        markSelfApplied(dirPath)
        await refreshRoots()
      } catch (err) {
        toast({
          title: '移除快捷文件夹失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [markSelfApplied, refreshRoots],
  )

  const addQuickFolder = React.useCallback(
    async (input: { name?: string; path: string }) => {
      try {
        await rpcCall('files.prefs.quick.add', input)
        await refreshRoots()
        toast({
          title: '已添加快捷文件夹',
          description: input.name?.trim() || input.path,
          tone: 'success',
        })
        return true
      } catch (err) {
        toast({
          title: '添加快捷文件夹失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
        return false
      }
    },
    [refreshRoots],
  )

  const updateQuickFolder = React.useCallback(
    async (input: { id: string; name?: string; path?: string }) => {
      try {
        await rpcCall('files.prefs.quick.update', input)
        await refreshRoots()
        return true
      } catch (err) {
        toast({
          title: '更新快捷文件夹失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
        return false
      }
    },
    [refreshRoots],
  )

  const removeQuickFolder = React.useCallback(
    async (id: string) => {
      try {
        await rpcCall('files.prefs.quick.remove', { id })
        await refreshRoots()
        toast({ title: '已移除快捷文件夹', tone: 'neutral' })
      } catch (err) {
        toast({
          title: '移除快捷文件夹失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [refreshRoots],
  )

  const setHideNetworkDrives = React.useCallback(
    async (hidden: boolean) => {
      try {
        await rpcCall('files.prefs.networkDrives', { hidden })
        await refreshRoots()
      } catch (err) {
        toast({
          title: hidden ? '隐藏网络驱动器失败' : '显示网络驱动器失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [refreshRoots],
  )

  const pickFolder = React.useCallback(
    async (options?: { title?: string; initialDir?: string }): Promise<string | null> => {
      try {
        const result = await rpcCall<{
          supported: boolean
          cancelled: boolean
          folderPath: string | null
        }>('files.ops.pickFolder', {
          title: options?.title ?? '选择文件夹',
          initialDir: options?.initialDir,
        })
        if (!result.supported) {
          toast({ title: '当前环境不支持选择文件夹', tone: 'neutral' })
          return null
        }
        return result.folderPath
      } catch (err) {
        toast({
          title: '无法选择文件夹',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
        return null
      }
    },
    [],
  )

  const showShellContextMenu = React.useCallback(
    async (input: {
      path: string
      paths?: readonly string[]
      x?: number
      y?: number
      background?: boolean
    }) => {
      try {
        const result = await rpcCall<{
          supported: boolean
          shown: boolean
          reason?: string
          error?: string
        }>('files.shell.contextMenu', input)
        if (!result.shown) {
          toast({
            title: '无法打开系统右键菜单',
            description:
              result.error ||
              (result.reason === 'unsupported-platform'
                ? '当前系统不支持系统原生右键菜单'
                : '系统右键菜单没有弹出'),
            tone: 'danger',
          })
        }
      } catch (err) {
        toast({
          title: '无法打开系统右键菜单',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [],
  )

  const revealInExplorer = React.useCallback(async (targetPath: string) => {
    try {
      await rpcCall('files.reveal', { path: targetPath })
    } catch (err) {
      toast({
        title: '无法打开系统资源管理器',
        description: err instanceof Error ? err.message : String(err),
        tone: 'danger',
      })
    }
  }, [])

  const previewEntry = React.useCallback(async (entry: FileEntry) => {
    try {
      const result = await rpcCall<{ readonly extractedFromArchive?: boolean }>('files.preview', {
        path: entry.path,
      })
      if (result?.extractedFromArchive) {
        toast({
          title: '已从归档提取并预览',
          description: '文件解到本地缓存后交给 Quick Look，原归档包未被修改。',
          tone: 'success',
        })
      }
    } catch (err) {
      toast({
        title: '无法用 Quick Look 预览',
        description: err instanceof Error ? err.message : String(err),
        tone: 'danger',
      })
    }
  }, [])

  const isFavoritePath = React.useCallback(
    (dirPath: string) => {
      const key = toPathKey(dirPath)
      if (!key) return false
      return favoritesRef.current.items.some(item => toPathKey(item.path) === key)
    },
    [],
  )

  const addFavorite = React.useCallback(
    async (dirPath: string, name?: string, groupId?: string) => {
      try {
        const res = await rpcCall<FavoritesState>('files.favorites.add', {
          path: dirPath,
          name,
          groupId,
        })
        markSelfApplied(dirPath)
        setFavorites(res)
        toast({ title: '已添加到收藏夹', description: name || dirPath, tone: 'success' })
      } catch (err) {
        toast({
          title: '收藏失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [markSelfApplied],
  )

  const updateFavorite = React.useCallback(
    async (input: { id: string; name?: string; groupId?: string; order?: number }) => {
      try {
        const res = await rpcCall<FavoritesState>('files.favorites.update', input)
        markSelfApplied(input.id)
        setFavorites(res)
      } catch (err) {
        toast({
          title: '更新收藏失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [markSelfApplied],
  )

  const removeFavorite = React.useCallback(
    async (input: { id?: string; path?: string }) => {
      try {
        const res = await rpcCall<FavoritesState>('files.favorites.remove', input)
        if (input.id) markSelfApplied(input.id)
        if (input.path) markSelfApplied(input.path)
        setFavorites(res)
        toast({ title: '已从收藏夹移除', tone: 'neutral' })
      } catch (err) {
        toast({
          title: '移除收藏失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [markSelfApplied],
  )

  const createFavoriteGroup = React.useCallback(async (name: string, color?: string) => {
    try {
      const res = await rpcCall<FavoritesState>('files.favorites.group.create', { name, color })
      setFavorites(res)
      toast({ title: '已创建收藏分组', description: name, tone: 'success' })
    } catch (err) {
      toast({
        title: '创建分组失败',
        description: err instanceof Error ? err.message : String(err),
        tone: 'danger',
      })
    }
  }, [])

  const updateFavoriteGroup = React.useCallback(
    async (input: { id: string; name?: string; color?: string; order?: number }) => {
      try {
        const res = await rpcCall<FavoritesState>('files.favorites.group.update', input)
        setFavorites(res)
      } catch (err) {
        toast({
          title: '更新分组失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [],
  )

  const deleteFavoriteGroup = React.useCallback(
    async (id: string, mode: 'move-to-default' | 'delete-items' = 'move-to-default') => {
      try {
        const res = await rpcCall<FavoritesState>('files.favorites.group.delete', { id, mode })
        setFavorites(res)
        toast({ title: '已删除收藏分组', tone: 'neutral' })
      } catch (err) {
        toast({
          title: '删除分组失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [],
  )

  const getFileMeta = React.useCallback((filePath: string): FileMetaRecord | null => {
    const key = toPathKey(filePath)
    return key ? (metadataRef.current.files[key] ?? null) : null
  }, [])

  const findKnownEntryByKey = React.useCallback((key: string): FileEntry | null => {
    if (selectedEntryRef.current && toPathKey(selectedEntryRef.current.path) === key) {
      return selectedEntryRef.current
    }
    for (const pId of ['left', 'right'] as const) {
      const pane = panesRef.current[pId]
      const direct = pane.entries.find(e => toPathKey(e.path) === key)
      if (direct) return direct
      for (const cg of pane.childGroups) {
        const nested = cg.entries.find(e => toPathKey(e.path) === key)
        if (nested) return nested
      }
    }
    return null
  }, [])

  const setFileMeta = React.useCallback(
    async (
      filePath: string,
      patch: { rating?: number; tagIds?: readonly string[]; note?: string },
    ) => {
      const key = toPathKey(filePath)
      if (!key) return

      commitMetadata(prev => {
        const existing = prev.files[key]
        const nextRating = patch.rating !== undefined ? patch.rating : (existing?.rating ?? 0)
        const nextTagIds = patch.tagIds !== undefined ? [...patch.tagIds] : (existing?.tagIds ?? [])
        const nextNote = patch.note !== undefined ? patch.note : (existing?.note ?? '')
        const nextFiles = { ...prev.files }
        if (nextRating === 0 && nextTagIds.length === 0 && nextNote.trim() === '') {
          delete nextFiles[key]
        } else {
          nextFiles[key] = {
            path: filePath,
            rating: nextRating,
            tagIds: nextTagIds,
            note: nextNote,
            updatedAt: Date.now(),
          }
        }
        return {
          ...prev,
          files: nextFiles,
          tagCounts:
            patch.tagIds !== undefined
              ? computeTagCountsLocal(prev.tags, nextFiles)
              : prev.tagCounts,
        }
      })

      // Incrementally keep open tag-aggregation panes synchronized without reloading the whole view.
      if (patch.tagIds !== undefined) {
        for (const pId of ['left', 'right'] as const) {
          const pane = panesRef.current[pId]
          if (pane.mode === 'tag' && pane.activeTagId) {
            if (!patch.tagIds.includes(pane.activeTagId)) {
              setPanes(prev => {
                const target = prev[pId]
                const nextEntries = target.entries.filter(e => toPathKey(e.path) !== key)
                if (nextEntries.length === target.entries.length) return prev
                return {
                  ...prev,
                  [pId]: {
                    ...target,
                    entries: nextEntries,
                    totalEntries: nextEntries.length,
                  },
                }
              })
            } else if (!pane.entries.some(e => toPathKey(e.path) === key)) {
              const known = findKnownEntryByKey(key)
              if (known) {
                setPanes(prev => {
                  const target = prev[pId]
                  if (target.entries.some(e => toPathKey(e.path) === key)) return prev
                  const nextEntries = [...target.entries, known]
                  return {
                    ...prev,
                    [pId]: {
                      ...target,
                      entries: nextEntries,
                      totalEntries: nextEntries.length,
                    },
                  }
                })
              } else {
                void loadTagView(pId, pane.activeTagId, { pushHistory: false, silent: true })
              }
            }
          }
        }
      }

      try {
        const res = await rpcCall<{
          readonly key: string
          readonly record: FileMetaRecord | null
          readonly tagCounts: Readonly<Record<string, number>>
        }>('files.meta.set', {
          path: filePath,
          ...patch,
        })
        markSelfApplied(res.key)
        commitMetadata(prev => {
          const nextFiles = { ...prev.files }
          if (res.record) {
            nextFiles[res.key] = res.record
          } else {
            delete nextFiles[res.key]
          }
          return {
            ...prev,
            files: nextFiles,
            tagCounts: res.tagCounts,
          }
        })
      } catch (err) {
        toast({
          title: '保存文件标记失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
        await refreshMetadata()
      }
    },
    [commitMetadata, findKnownEntryByKey, loadTagView, markSelfApplied, refreshMetadata],
  )

  const createTag = React.useCallback(
    async (name: string, color?: string, description?: string): Promise<TagDef | null> => {
      try {
        const res = await rpcCall<{
          readonly tag: TagDef
          readonly tags: readonly TagDef[]
          readonly tagCounts: Readonly<Record<string, number>>
        }>('files.tags.create', { name, color, description })
        commitMetadata(prev => ({
          ...prev,
          tags: res.tags,
          tagCounts: res.tagCounts,
        }))
        return res.tag
      } catch (err) {
        toast({
          title: '创建标签失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
        return null
      }
    },
    [commitMetadata],
  )

  const updateTag = React.useCallback(
    async (input: { id: string; name?: string; color?: string; description?: string }) => {
      try {
        const res = await rpcCall<{
          readonly tag: TagDef
          readonly tags: readonly TagDef[]
          readonly tagCounts: Readonly<Record<string, number>>
        }>('files.tags.update', input)
        commitMetadata(prev => ({
          ...prev,
          tags: res.tags,
          tagCounts: res.tagCounts,
        }))
      } catch (err) {
        toast({
          title: '更新标签失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [commitMetadata],
  )

  const deleteTag = React.useCallback(
    async (id: string) => {
      try {
        const res = await rpcCall<MetadataSnapshot>('files.tags.delete', { id })
        commitMetadata(res)
        for (const pId of ['left', 'right'] as const) {
          const pane = panesRef.current[pId]
          if (pane.mode === 'tag' && pane.activeTagId === id) {
            await goUp(pId)
          }
        }
        toast({ title: '已删除标签', tone: 'neutral' })
      } catch (err) {
        toast({
          title: '删除标签失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [commitMetadata, goUp],
  )

  const pruneMissingTaggedFiles = React.useCallback(
    async (paneId: PaneId) => {
      const pane = panesRef.current[paneId]
      if (pane.missingPaths.length === 0) return
      try {
        const res = await rpcCall<{
          readonly removedCount: number
          readonly files: Readonly<Record<string, FileMetaRecord>>
          readonly tagCounts: Readonly<Record<string, number>>
        }>('files.meta.pruneMissing', { paths: pane.missingPaths })
        commitMetadata(prev => ({
          ...prev,
          files: res.files,
          tagCounts: res.tagCounts,
        }))
        setPanes(prev => ({
          ...prev,
          [paneId]: {
            ...prev[paneId],
            missingPaths: [],
          },
        }))
        toast({ title: `已清理 ${res.removedCount} 条失效记录`, tone: 'success' })
      } catch (err) {
        toast({
          title: '清理失效记录失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [commitMetadata],
  )

  return React.useMemo<FilesData>(
    () => ({
      refreshRoots,
      refreshFavorites,
      refreshMetadata,
      pinFolder,
      unpinFolder,
      addQuickFolder,
      updateQuickFolder,
      removeQuickFolder,
      setHideNetworkDrives,
      pickFolder,
      showShellContextMenu,
      revealInExplorer,
      previewEntry,
      isFavoritePath,
      addFavorite,
      updateFavorite,
      removeFavorite,
      createFavoriteGroup,
      updateFavoriteGroup,
      deleteFavoriteGroup,
      getFileMeta,
      setFileMeta,
      createTag,
      updateTag,
      deleteTag,
      pruneMissingTaggedFiles,
    }),
    [
      refreshRoots,
      refreshFavorites,
      refreshMetadata,
      pinFolder,
      unpinFolder,
      addQuickFolder,
      updateQuickFolder,
      removeQuickFolder,
      setHideNetworkDrives,
      pickFolder,
      showShellContextMenu,
      revealInExplorer,
      previewEntry,
      isFavoritePath,
      addFavorite,
      updateFavorite,
      removeFavorite,
      createFavoriteGroup,
      updateFavoriteGroup,
      deleteFavoriteGroup,
      getFileMeta,
      setFileMeta,
      createTag,
      updateTag,
      deleteTag,
      pruneMissingTaggedFiles,
    ],
  )
}
