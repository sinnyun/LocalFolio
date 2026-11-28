import * as React from 'react'
import type {
  FolioContextMenuAction,
  FolioInteractionsService,
  InvalidateEvent,
} from '@folio/base-contract'
import { copyTextToClipboard } from '@folio/base-metadata-ui/client'
import { rpcCall, useFolioInvalidate, useFolioTopic } from '@folio/base-contract/rpc'
import { toast } from '@folio/base-ui-kit/client'
import {
  buildDownloadUrl,
  buildMediaUrl,
  getParentDirLabel,
  toPathKey,
} from '../format.js'
import { isEqualFileEntry, patchEntriesByPath } from '../merge.js'
import type { FilesState } from '../state/files-state.js'
import type { FilesData } from './use-files-data.js'
import type { FilesNavigation } from './use-files-navigation.js'
import type { FileEntry, PaneId, PaneState } from '../types.js'

export function useFilesSync(
  state: FilesState,
  navigation: FilesNavigation,
  data: FilesData,
  interactions: FolioInteractionsService | undefined,
): void {
  const {
    initialPrefs,
    panes,
    dualPane,
    panesRef,
    dualPaneRef,
    activePaneIdRef,
    selectedEntryRef,
    treeChildrenRef,
    navControllersRef,
    thumbRevsRef,
    setPanes,
    setSelectedEntry,
    setTagManagerOpen,
    metadataRef,
    favoritesRef,
    fileThumbRevStore,
    fileEntryRevStore,
    consumeSelfApplied,
  } = state
  const {
    loadDirectory,
    loadTagView,
    loadTreeChildren,
    navigatePane,
    openLightboxForEntry,
    openInOtherPane,
  } = navigation
  const {
    refreshRoots,
    refreshFavorites,
    refreshMetadata,
    addFavorite,
    removeFavorite,
    setFileMeta,
    revealInExplorer,
  } = data

  React.useEffect(() => {
    void refreshRoots()
    void refreshFavorites()
    void refreshMetadata()
    void loadDirectory('left', panesRef.current.left.path, { pushHistory: false })
    if (initialPrefs.dualPane) {
      void loadDirectory('right', panesRef.current.right.path || panesRef.current.left.path, {
        pushHistory: false,
      })
    }
    return () => {
      navControllersRef.current.left?.abort()
      navControllersRef.current.right?.abort()
    }
  }, [initialPrefs.dualPane, loadDirectory, refreshFavorites, refreshMetadata, refreshRoots])

  // Keep host directory watcher aligned with currently open directory pane(s).
  const leftWatchDir = panes.left.mode === 'directory' ? panes.left.path : ''
  const rightWatchDir = dualPane && panes.right.mode === 'directory' ? panes.right.path : ''
  React.useEffect(() => {
    const watchPaths = Array.from(new Set([leftWatchDir, rightWatchDir].filter(Boolean)))
    void rpcCall('files.watch.set', { paths: watchPaths }).catch(() => {})
    return () => {
      void rpcCall('files.watch.set', { paths: [] }).catch(() => {})
    }
  }, [leftWatchDir, rightWatchDir])

  // Incremental filesystem change handler: stat and patch ONLY changed file entries.
  useFolioTopic<{
    readonly dirPath?: string
    readonly changedPaths?: readonly string[]
  }>('files:changed', payload => {
    if (!payload?.dirPath) return
    const dirKey = toPathKey(payload.dirPath)
    if (!dirKey) return

    const matchingPanes = (['left', 'right'] as const).filter(pId => {
      if (pId === 'right' && !dualPaneRef.current) return false
      const pane = panesRef.current[pId]
      return pane.mode === 'directory' && toPathKey(pane.path) === dirKey
    })
    if (matchingPanes.length === 0) return

    const changedPaths = Array.isArray(payload.changedPaths) ? payload.changedPaths : []
    if (changedPaths.length === 0) {
      for (const pId of matchingPanes) {
        void loadDirectory(pId, panesRef.current[pId].path, {
          pushHistory: false,
          silent: true,
        })
      }
      if (selectedEntryRef.current) {
        const selKey = toPathKey(selectedEntryRef.current.path)
        const parentKey = toPathKey(getParentDirLabel(selectedEntryRef.current.path).parentPath)
        if (parentKey === dirKey) {
          fileEntryRevStore.notify([selKey])
        }
      }
      return
    }

    void rpcCall<{ readonly entries: Readonly<Record<string, FileEntry | null>> }>(
      'files.entries.stat',
      { paths: changedPaths },
    )
      .then(res => {
        if (!res?.entries) return
        const updates = res.entries
        let hasDirChange = false
        for (const entry of Object.values(updates)) {
          if (!entry || entry.isDir) {
            hasDirChange = true
            break
          }
        }

        setPanes(prev => {
          let nextState: Record<PaneId, PaneState> | null = null
          for (const pId of matchingPanes) {
            const pane = prev[pId]
            if (pane.mode !== 'directory' || toPathKey(pane.path) !== dirKey) continue
            const nextEntries = patchEntriesByPath(
              pane.entries,
              updates,
              pane.path,
              pane.showHidden,
            )
            if (nextEntries !== pane.entries) {
              const delta = nextEntries.length - pane.entries.length
              if (!nextState) nextState = { ...prev }
              nextState[pId] = {
                ...pane,
                entries: nextEntries,
                totalEntries: Math.max(0, pane.totalEntries + delta),
              }
            }
          }
          return nextState ?? prev
        })

        // Refresh only the inspected file if it is among the changed paths.
        const currentSelected = selectedEntryRef.current
        if (currentSelected) {
          const selKey = toPathKey(currentSelected.path)
          const matchedKey = Object.keys(updates).find(p => toPathKey(p) === selKey)
          if (matchedKey !== undefined) {
            const nextEntry = updates[matchedKey] ?? null
            if (nextEntry && !isEqualFileEntry(currentSelected, nextEntry)) {
              setSelectedEntry(nextEntry)
            }
            fileEntryRevStore.notify([selKey])
          }
        }

        if (hasDirChange) {
          const loadedTreeKey = Object.keys(treeChildrenRef.current).find(
            k => toPathKey(k) === dirKey,
          )
          if (loadedTreeKey) {
            void loadTreeChildren(loadedTreeKey)
          }
        }
      })
      .catch(() => {})
  })

  // Per-file thumbnail refresh when Eagle / thumb pipeline finishes generating thumbnails.
  useFolioTopic<{ readonly filePaths?: readonly string[] }>('thumbs:updated', payload => {
    if (!Array.isArray(payload?.filePaths) || payload.filePaths.length === 0) return
    const rev = String(Date.now())
    const keys: string[] = []
    for (const filePath of payload.filePaths) {
      const key = toPathKey(filePath)
      if (!key) continue
      thumbRevsRef.current.set(key, rev)
      keys.push(key)
    }
    if (keys.length > 0) {
      fileThumbRevStore.notify(keys)
    }
  })

  // Granular invalidation for metadata / favorites / prefs changes across sessions.
  useFolioInvalidate((event: InvalidateEvent) => {
    if (event.scope === '*' || event.scope === 'all') {
      void refreshRoots()
      void refreshFavorites()
      void refreshMetadata()
      const activeId = activePaneIdRef.current
      const activePane = panesRef.current[activeId]
      if (activePane.mode === 'tag' && activePane.activeTagId) {
        void loadTagView(activeId, activePane.activeTagId, { pushHistory: false, silent: true })
      } else if (activePane.path) {
        void loadDirectory(activeId, activePane.path, { pushHistory: false, silent: true })
      }
      return
    }
    if (event.scope !== 'files') return
    if (event.target && consumeSelfApplied(event.target)) return
    if (event.target === 'meta' || (event.target && !event.target.includes(':\\') && !event.target.startsWith('/'))) {
      void refreshMetadata()
      return
    }
    if (event.target) {
      // Single file meta or thumb update from outside: refresh only metadata snapshot & target thumb/entry.
      void refreshMetadata()
      const key = toPathKey(event.target)
      if (key) {
        thumbRevsRef.current.set(key, String(Date.now()))
        fileThumbRevStore.notify([key])
      }
      return
    }
    void refreshMetadata()
    void refreshFavorites()
  })

  React.useEffect(() => {
    if (!interactions) return undefined
    return interactions.registerContextMenu({
      id: 'workspace-files.entry-menu',
      target: 'folio.files.entry',
      order: 10,
      resolve: value => {
        const paneId = value.paneId === 'right' ? 'right' : 'left'
        const targetPath = typeof value.path === 'string' ? value.path : ''
        if (!targetPath) return []

        const pane = panesRef.current[paneId]
        const entry =
          pane.entries.find(item => item.path === targetPath) ??
          pane.childGroups.flatMap(g => g.entries).find(item => item.path === targetPath)
        if (!entry) return []

        const key = toPathKey(entry.path)
        const meta = metadataRef.current.files[key]
        const currentRating = meta?.rating ?? 0
        const currentTagIds = meta?.tagIds ?? []
        const isFav =
          entry.isDir && favoritesRef.current.items.some(item => toPathKey(item.path) === key)

        const actions: FolioContextMenuAction[] = []

        if (entry.isDir) {
          actions.push({
            id: 'files.open-folder',
            label: '进入文件夹',
            run: () => navigatePane(paneId, entry.path),
          })
        } else if (entry.category === 'image') {
          actions.push({
            id: 'files.open-lightbox',
            label: '查看大图',
            run: () => openLightboxForEntry(paneId, entry),
          })
        }

        const otherTargetDir = entry.isDir ? entry.path : getParentDirLabel(entry.path).parentPath
        actions.push({
          id: 'files.open-other-pane',
          label: '在另一栏中打开',
          run: () => openInOtherPane(otherTargetDir),
        })

        if (entry.isDir) {
          actions.push({
            id: 'files.toggle-favorite',
            label: isFav ? '取消收藏文件夹' : '收藏文件夹',
            run: () => (isFav ? removeFavorite({ path: entry.path }) : addFavorite(entry.path)),
          })
        }

        actions.push({
          id: 'files.rating',
          label: currentRating > 0 ? `星级评分 (${currentRating}★)` : '星级评分',
          separatorBefore: true,
          children: [
            {
              id: 'files.rating.clear',
              label: currentRating === 0 ? '✓ 无星级' : '清除星级',
              disabled: currentRating === 0,
              run: () => setFileMeta(entry.path, { rating: 0 }),
            },
            ...[5, 4, 3, 2, 1].map(star => ({
              id: `files.rating.${star}`,
              label: `${currentRating === star ? '✓ ' : ''}${'★'.repeat(star)} ${star} 星`,
              run: () => setFileMeta(entry.path, { rating: star }),
            })),
          ],
        })

        const tagChildren: FolioContextMenuAction[] = metadataRef.current.tags.map(tag => {
          const hasTag = currentTagIds.includes(tag.id)
          return {
            id: `files.tag.${tag.id}`,
            label: `${hasTag ? '✓ ' : ''}${tag.name}`,
            run: () =>
              setFileMeta(entry.path, {
                tagIds: hasTag
                  ? currentTagIds.filter(id => id !== tag.id)
                  : [...currentTagIds, tag.id],
              }),
          }
        })
        tagChildren.push({
          id: 'files.tag.manage',
          label: '管理标签…',
          separatorBefore: tagChildren.length > 0,
          run: () => setTagManagerOpen(true),
        })
        actions.push({
          id: 'files.tags',
          label: '标签',
          children: tagChildren,
        })

        if (!entry.isDir) {
          if (entry.category === 'image') {
            actions.push({
              id: 'files.copy-image',
              label: '复制图片',
              separatorBefore: true,
              failureLabel: '复制图片失败',
              run: () =>
                interactions.copyImage({
                  url: buildMediaUrl(entry),
                  name: entry.name,
                  mediaType: entry.mime,
                }),
            })
          }
          actions.push({
            id: 'files.download',
            label: '下载原文件',
            separatorBefore: entry.category !== 'image',
            failureLabel: '下载文件失败',
            run: () =>
              interactions.saveFile(
                {
                  url: buildDownloadUrl(entry),
                  name: entry.name,
                  mediaType: entry.mime,
                },
                'download',
              ),
          })
          if (interactions.canSaveAs()) {
            actions.push({
              id: 'files.save-as',
              label: '另存为…',
              failureLabel: '保存文件失败',
              run: () =>
                interactions.saveFile(
                  {
                    url: buildDownloadUrl(entry),
                    name: entry.name,
                    mediaType: entry.mime,
                  },
                  'saveAs',
                ),
            })
          }
        }

        actions.push(
          {
            id: 'files.copy-path',
            label: '复制完整路径',
            separatorBefore: true,
            run: async () => {
              const ok = await copyTextToClipboard(entry.path)
              if (ok) {
                toast({ title: '已复制文件路径', description: entry.path, tone: 'success' })
              }
            },
          },
          {
            id: 'files.reveal',
            label: '在系统资源管理器中打开',
            run: () => revealInExplorer(entry.path),
          },
        )

        return actions
      },
    })
  }, [
    interactions,
    navigatePane,
    openLightboxForEntry,
    openInOtherPane,
    addFavorite,
    removeFavorite,
    setFileMeta,
    revealInExplorer,
  ])
}
