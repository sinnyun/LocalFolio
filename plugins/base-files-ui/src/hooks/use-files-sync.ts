import * as React from 'react'
import type {
  FilesUiEntryRef,
  FilesUiExtensionContext,
  FolioContextMenuAction,
  FolioInteractionsService,
  InvalidateEvent,
} from '@folio/base-contract'
import { rpcCall, useFolioInvalidate, useFolioTopic } from '@folio/base-contract/rpc'
import { copyTextToClipboard, toast } from '@folio/base-ui-kit/client'
import { getFilesUiService } from '../extension-registry.js'
import {
  buildDownloadUrl,
  buildMediaUrl,
  getParentDirLabel,
  isArchiveEntry,
  toPathKey,
} from '../format.js'
import { isEqualFileEntry, patchEntriesByPath } from '../merge.js'
import type { FilesState } from '../state/files-state.js'
import { useFilesWorkspaceId } from '../workspace-id.js'
import type { FilesData } from './use-files-data.js'
import type { FilesNavigation } from './use-files-navigation.js'
import type { FilesOpsValue } from './use-files-ops.js'
import type { FileEntry, PaneId, PaneState } from '../types.js'

export function useFilesSync(
  state: FilesState,
  navigation: FilesNavigation,
  data: FilesData,
  interactions: FolioInteractionsService | undefined,
  ops: FilesOpsValue,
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
    openInOtherPane,
    selectAll,
    clearSelection,
    refreshPane,
    setShowHidden,
  } = navigation
  const {
    refreshRoots,
    refreshFavorites,
    refreshMetadata,
    addFavorite,
    removeFavorite,
    setFileMeta,
    revealInExplorer,
    previewEntry,
    showShellContextMenu,
  } = data
  const workspaceId = useFilesWorkspaceId()
  const isWindowsHost = state.roots?.platform === 'win32'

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
        for (const pId of ['left', 'right'] as const) {
          if (pId === 'right' && !dualPaneRef.current) continue
          const pane = panesRef.current[pId]
          if (pane.mode === 'directory' && toPathKey(pane.path) === key) {
            void loadDirectory(pId, pane.path, { pushHistory: false, silent: true })
          }
        }
      }
      return
    }
    void refreshMetadata()
    void refreshFavorites()
    void refreshRoots()
  })

  React.useEffect(() => {
    if (!interactions) return undefined

    const findEntry = (pane: PaneState, targetPath: string): FileEntry | null => {
      const direct = pane.entries.find(item => item.path === targetPath)
      if (direct) return direct
      for (const group of pane.childGroups) {
        const nested = group.entries.find(item => item.path === targetPath)
        if (nested) return nested
      }
      return null
    }

    const selectionOf = (pane: PaneState, entry: FileEntry): FileEntry[] => {
      const paths = pane.selectedPaths.includes(entry.path)
        ? pane.selectedPaths
        : [entry.path]
      const entries = paths
        .map(targetPath => findEntry(pane, targetPath))
        .filter((item): item is FileEntry => Boolean(item))
      return entries.length > 0 ? entries : [entry]
    }

    const applyMeta = (
      entries: readonly FileEntry[],
      patchFor: (entry: FileEntry) => { rating?: number; tagIds?: readonly string[] },
    ): Promise<void> =>
      Promise.all(
        entries.map(entry => setFileMeta(entry.path, patchFor(entry))),
      ).then(() => undefined)

    const disposeEntryMenu = interactions.registerContextMenu({
      id: 'workspace-files.entry-menu',
      target: 'folio.files.entry',
      order: 10,
      resolve: value => {
        const paneId = value.paneId === 'right' ? 'right' : 'left'
        const targetPath = typeof value.path === 'string' ? value.path : ''
        if (!targetPath) return []
        const shellPoint = {
          x: typeof value.screenX === 'number' ? value.screenX : undefined,
          y: typeof value.screenY === 'number' ? value.screenY : undefined,
        }

        const pane = panesRef.current[paneId]
        const entry = findEntry(pane, targetPath)
        if (!entry) return []

        const selectionEntries = selectionOf(pane, entry)
        const selectedPaths = selectionEntries.map(item => item.path)
        const batch = selectedPaths.length > 1
        const containingDirectory = getParentDirLabel(entry.path).parentPath
        /** 选中项里有归档内条目时，所有会改动磁盘的菜单项统一禁用。 */
        const hasArchiveOnly = selectionEntries.some(isArchiveEntry)
        const meta = metadataRef.current.files[toPathKey(entry.path)]
        const currentRating = meta?.rating ?? 0
        const isFav =
          entry.isDir && favoritesRef.current.items.some(item => toPathKey(item.path) === toPathKey(entry.path))

        const actions: FolioContextMenuAction[] = []

        if (!batch) {
          if (entry.isDir) {
            actions.push({
              id: 'files.open-folder',
              label: '进入文件夹',
              run: () => navigatePane(paneId, entry.path),
            })
          } else {
            actions.push({
              id: 'files.preview',
              label: '用 Quick Look 预览',
              run: () => void previewEntry(entry),
            })
            actions.push({
              id: 'files.open-default',
              label: '用默认程序打开',
              run: () => void ops.openWithDefault(entry.path),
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
        }

        actions.push(
          {
            id: 'files.copy',
            label: batch ? `复制 ${selectedPaths.length} 项` : '复制',
            separatorBefore: batch,
            run: () => ops.copySelection(paneId),
          },
          {
            id: 'files.cut',
            label: batch ? `剪切 ${selectedPaths.length} 项` : '剪切',
            disabled: hasArchiveOnly,
            run: () => ops.cutSelection(paneId),
          },
          {
            id: 'files.paste',
            label: '粘贴到此处',
            disabled: !ops.clipboard,
            run: () =>
              void ops.pasteInto(
                paneId,
                entry.isDir ? entry.path : getParentDirLabel(entry.path).parentPath,
              ),
          },
          {
            id: 'files.duplicate',
            label: batch ? `创建 ${selectedPaths.length} 个副本` : '创建副本',
            disabled: hasArchiveOnly,
            run: () => void ops.duplicateSelection(paneId),
          },
          {
            id: 'files.copy-to',
            label: '复制到…',
            run: () => void ops.transferSelectionViaPicker(paneId, 'copy'),
          },
          {
            id: 'files.move-to',
            label: '移动到…',
            disabled: hasArchiveOnly,
            run: () => void ops.transferSelectionViaPicker(paneId, 'move'),
          },
          {
            id: 'files.rename',
            label: '重命名…',
            disabled: batch || hasArchiveOnly,
            run: () => ops.requestRename(entry.path),
          },
          {
            id: 'files.batch-rename',
            label: `批量重命名 ${selectedPaths.length} 项…`,
            disabled: !batch || hasArchiveOnly,
            run: () => ops.requestBatchRename(selectedPaths),
          },
          {
            id: 'files.delete',
            label: batch ? `删除 ${selectedPaths.length} 项到回收站` : '删除到回收站',
            danger: true,
            disabled: hasArchiveOnly,
            run: () => ops.requestDelete(selectedPaths, false),
          },
          {
            id: 'files.delete-permanent',
            label: '永久删除…',
            danger: true,
            disabled: hasArchiveOnly,
            run: () => ops.requestDelete(selectedPaths, true),
          },
        )

        actions.push({
          id: 'files.rating',
          label: batch ? `星级评分 ${selectedPaths.length} 项` : currentRating > 0 ? `星级评分 (${currentRating}★)` : '星级评分',
          separatorBefore: true,
          children: [
            {
              id: 'files.rating.clear',
              label: currentRating === 0 && !batch ? '✓ 无星级' : '清除星级',
              disabled: currentRating === 0 && !batch,
              run: () =>
                applyMeta(selectionEntries, () => ({
                  rating: 0,
                })),
            },
            ...[5, 4, 3, 2, 1].map(star => ({
              id: `files.rating.${star}`,
              label: `${!batch && currentRating === star ? '✓ ' : ''}${'★'.repeat(star)} ${star} 星`,
              run: () =>
                applyMeta(selectionEntries, () => ({
                  rating: star,
                })),
            })),
          ],
        })

        const tagChildren: FolioContextMenuAction[] = metadataRef.current.tags.map(tag => {
          const allHaveTag = selectionEntries.every(item =>
            (metadataRef.current.files[toPathKey(item.path)]?.tagIds ?? []).includes(tag.id),
          )
          return {
            id: `files.tag.${tag.id}`,
            label: `${allHaveTag ? '✓ ' : ''}${tag.name}`,
            run: () =>
              applyMeta(selectionEntries, item => {
                const current = metadataRef.current.files[toPathKey(item.path)]?.tagIds ?? []
                const next = allHaveTag
                  ? current.filter(id => id !== tag.id)
                  : Array.from(new Set([...current, tag.id]))
                return { tagIds: next }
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

        if (pane.mode === 'search' && containingDirectory) {
          actions.unshift({
            id: 'files.locate-containing-directory',
            label: '定位所在文件夹',
            run: () => void navigatePane(paneId, containingDirectory, { revealPath: entry.path }),
          })
        }

        const hiddenPaths = selectedPaths
        actions.push({
          id: 'files.toggle-hidden',
          label: entry.isHidden ? '取消系统隐藏属性' : '设置系统隐藏属性',
          disabled: hasArchiveOnly,
          run: async () => {
            try {
              await rpcCall('files.ops.setHidden', { paths: hiddenPaths, hidden: !entry.isHidden })
              await refreshPane(paneId)
            } catch (error) {
              toast({
                title: '修改隐藏属性失败',
                description: error instanceof Error ? error.message : String(error),
                tone: 'danger',
              })
            }
          },
        })

        if (!batch && !entry.isDir) {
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
            label: batch ? `复制 ${selectedPaths.length} 条路径` : '复制完整路径',
            separatorBefore: true,
            run: async () => {
              const value = selectedPaths.join('\n')
              const ok = await copyTextToClipboard(value)
              if (ok) {
                toast({
                  title: batch ? `已复制 ${selectedPaths.length} 条路径` : '已复制文件路径',
                  description: batch ? undefined : entry.path,
                  tone: 'success',
                })
              }
            },
          },
          {
            id: 'files.reveal',
            label: '在系统资源管理器中打开',
            disabled: batch,
            run: () => revealInExplorer(entry.path),
          },
          {
            id: 'files.shell-menu',
            label: batch ? `打开系统右键菜单（${selectedPaths.length} 项）` : '打开系统右键菜单',
            disabled: hasArchiveOnly || !isWindowsHost,
            run: () =>
              void showShellContextMenu({
                path: entry.path,
                paths: selectedPaths,
                ...shellPoint,
              }),
          },
          {
            id: 'files.properties',
            label: '属性…',
            disabled: batch || hasArchiveOnly,
            run: () => ops.requestProperties(entry.path),
          },
          {
            id: 'files.terminal',
            label: '在终端中打开',
            disabled: batch,
            run: () =>
              void ops.openTerminal(entry.isDir ? entry.path : getParentDirLabel(entry.path).parentPath),
          },
        )

        const extensions = getFilesUiService()?.listExtensions() ?? []
        if (extensions.length > 0) {
          const extCtx: FilesUiExtensionContext = {
            workspaceId,
            currentPath: pane.mode === 'directory' ? (pane.path || null) : null,
            selectedPaths,
            notify: (message, tone) => {
              toast({ title: message, tone: tone ?? 'neutral' })
            },
            refreshCurrentPane: () => {
              void refreshPane(paneId)
            },
            navigateTo: (path: string) => {
              void navigatePane(paneId, path)
            },
          }
          const entryRef: FilesUiEntryRef = {
            path: entry.path,
            name: entry.name,
            isDirectory: entry.isDir,
          }
          let needSep = true
          for (const ext of extensions) {
            if (!ext.getFileContextMenuActions) continue
            try {
              const extra = ext.getFileContextMenuActions(extCtx, entryRef)
              for (const item of extra) {
                actions.push({
                  id: `${ext.id}:${item.id}`,
                  label: item.label,
                  danger: item.danger,
                  disabled: item.disabled,
                  separatorBefore: needSep,
                  run: item.run,
                })
                needSep = false
              }
            } catch (err) {
              console.warn('[folioFiles] 扩展右键菜单构造失败', ext.id, err)
            }
          }
        }

        return actions
      },
    })

    const disposePaneMenu = interactions.registerContextMenu({
      id: 'workspace-files.pane-menu',
      target: 'folio.files.pane',
      order: 9,
      resolve: value => {
        const paneId = value.paneId === 'right' ? 'right' : 'left'
        const pane = panesRef.current[paneId]
        const dirPath =
          typeof value.path === 'string' && value.path
            ? value.path
            : pane.mode === 'directory'
              ? pane.path
              : pane.mode === 'search'
                ? pane.searchRoot ?? ''
                : ''
        const canWrite = pane.mode !== 'tag' && !pane.archiveOnly
        const shellPoint = {
          x: typeof value.screenX === 'number' ? value.screenX : undefined,
          y: typeof value.screenY === 'number' ? value.screenY : undefined,
        }

        const actions: FolioContextMenuAction[] = [
          {
            id: 'files.pane.new-folder',
            label: '新建文件夹',
            disabled: !canWrite,
            run: () => ops.requestNewFolder(dirPath),
          },
          {
            id: 'files.pane.new-file',
            label: '新建文件',
            disabled: !canWrite,
            run: () => ops.requestNewFile(dirPath),
          },
          {
            id: 'files.pane.paste',
            label: '粘贴',
            disabled: !canWrite || !ops.clipboard,
            separatorBefore: true,
            run: () => void ops.pasteInto(paneId, dirPath),
          },
          {
            id: 'files.pane.select-all',
            label: `全选 (${pane.entries.length} 项)`,
            separatorBefore: true,
            disabled: pane.entries.length === 0,
            run: () => selectAll(paneId, pane.entries),
          },
          {
            id: 'files.pane.clear-selection',
            label: '取消选择',
            disabled: pane.selectedPaths.length === 0,
            run: () => clearSelection(paneId),
          },
          {
            id: 'files.pane.refresh',
            label: '刷新',
            run: () => void refreshPane(paneId),
          },
          {
            id: 'files.pane.search',
            label: '在此文件夹搜索…',
            separatorBefore: true,
            disabled: !canWrite,
            run: () => ops.requestSearch(dirPath),
          },
          {
            id: 'files.pane.terminal',
            label: '在终端中打开',
            disabled: !canWrite,
            run: () => void ops.openTerminal(dirPath),
          },
          {
            id: 'files.pane.shell-menu',
            label: '打开系统右键菜单',
            separatorBefore: true,
            disabled: !dirPath || !isWindowsHost,
            run: () =>
              void showShellContextMenu({
                path: dirPath,
                background: true,
                ...shellPoint,
              }),
          },
        ]

        if (pane.mode === 'directory') {
          actions.push({
            id: 'files.pane.toggle-hidden',
            label: pane.showHidden ? '隐藏点文件' : '显示隐藏文件',
            run: () => void setShowHidden(paneId, !pane.showHidden),
          })
        }

        return actions
      },
    })

    return () => {
      disposeEntryMenu()
      disposePaneMenu()
    }
  }, [
    interactions,
    navigatePane,
    previewEntry,
    openInOtherPane,
    addFavorite,
    removeFavorite,
    setFileMeta,
    setTagManagerOpen,
    revealInExplorer,
    showShellContextMenu,
    isWindowsHost,
    refreshPane,
    selectAll,
    clearSelection,
    setShowHidden,
    ops,
    workspaceId,
  ])
}
