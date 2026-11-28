import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import { buildMediaUrl, toPathKey } from '../format.js'
import { mergeChildGroups, mergeFileEntries } from '../merge.js'
import type { FilesState } from '../state/files-state.js'
import type {
  FileEntry,
  GroupBy,
  ListDirectoryResult,
  PaneId,
  PaneLocation,
  PaneState,
  TagFilesResult,
  TreeNodeInfo,
} from '../types.js'

export interface LoadDirectoryOptions {
  pushHistory?: boolean
  historyIndex?: number
  overrideGroupBy?: GroupBy
  overrideShowHidden?: boolean
  silent?: boolean
}

export interface LoadTagViewOptions {
  pushHistory?: boolean
  historyIndex?: number
  silent?: boolean
}

export interface FilesNavigation {
  loadDirectory: (paneId: PaneId, targetPath: string, options?: LoadDirectoryOptions) => Promise<void>
  loadTagView: (paneId: PaneId, tagId: string, options?: LoadTagViewOptions) => Promise<void>
  loadTreeChildren: (dirPath: string) => Promise<void>
  navigatePane: (paneId: PaneId, path: string, options?: { pushHistory?: boolean }) => Promise<void>
  navigateActivePane: (path: string) => Promise<void>
  openTagView: (paneId: PaneId, tagId: string, options?: { pushHistory?: boolean }) => Promise<void>
  openTagViewActivePane: (tagId: string) => Promise<void>
  goBack: (paneId: PaneId) => Promise<void>
  goForward: (paneId: PaneId) => Promise<void>
  goUp: (paneId: PaneId) => Promise<void>
  refreshPane: (paneId: PaneId) => Promise<void>
  updatePane: (paneId: PaneId, patch: Partial<PaneState>) => void
  setGroupBy: (paneId: PaneId, groupBy: GroupBy) => Promise<void>
  setShowHidden: (paneId: PaneId, showHidden: boolean) => Promise<void>
  toggleDualPane: () => void
  closeSecondaryPane: () => void
  selectEntry: (paneId: PaneId, entry: FileEntry | null) => void
  toggleTreeNode: (dirPath: string) => Promise<void>
  locateInTree: (dirPath: string) => Promise<void>
  openInOtherPane: (dirPath: string) => Promise<void>
  openLightboxForEntry: (paneId: PaneId, entry: FileEntry) => void
}

export function useFilesNavigation(state: FilesState): FilesNavigation {
  const {
    panesRef,
    dualPaneRef,
    activePaneIdRef,
    setPanes,
    setDualPane,
    setActivePaneId,
    setSelectedPaneId,
    setSelectedEntry,
    setTreeChildren,
    setTreeExpanded,
    setTreeLoading,
    treeChildrenRef,
    navControllersRef,
    persistFromState,
    roots,
    openLightbox,
  } = state

  const loadDirectory = React.useCallback(
    async (paneId: PaneId, targetPath: string, options: LoadDirectoryOptions = {}) => {
      navControllersRef.current[paneId]?.abort()
      const controller = new AbortController()
      navControllersRef.current[paneId] = controller

      const currentPane = panesRef.current[paneId]
      const groupBy = options.overrideGroupBy ?? currentPane.groupBy
      const showHidden = options.overrideShowHidden ?? currentPane.showHidden

      if (!options.silent) {
        setPanes(prev => ({
          ...prev,
          [paneId]: {
            ...prev[paneId],
            loading: true,
            error: null,
          },
        }))
      }

      try {
        const result = await rpcCall<ListDirectoryResult>(
          'files.list',
          {
            path: targetPath || undefined,
            showHidden,
            includeSubdirChildren: groupBy === 'folder',
          },
          { signal: controller.signal },
        )
        if (controller.signal.aborted) return

        setPanes(prev => {
          const prevPane = prev[paneId]
          const sameDirectory =
            prevPane.mode === 'directory' &&
            toPathKey(prevPane.path) === toPathKey(result.path)
          const mergedEntries = sameDirectory
            ? mergeFileEntries(prevPane.entries, result.entries)
            : result.entries
          const mergedChildGroups = sameDirectory
            ? mergeChildGroups(prevPane.childGroups, result.childGroups)
            : result.childGroups

          let history = [...prevPane.history]
          let historyIndex = prevPane.historyIndex

          const nextLoc: PaneLocation = { kind: 'directory', path: result.path }
          if (options.historyIndex !== undefined) {
            historyIndex = options.historyIndex
          } else if (options.pushHistory !== false) {
            const currentAtCursor = history[historyIndex]
            const sameDir =
              currentAtCursor?.kind === 'directory' &&
              currentAtCursor.path.toLowerCase() === result.path.toLowerCase()
            if (!sameDir) {
              history = [...history.slice(0, historyIndex + 1), nextLoc]
              historyIndex = history.length - 1
            }
          } else if (history.length === 0) {
            history = [nextLoc]
            historyIndex = 0
          }

          const updatedPane: PaneState = {
            ...prevPane,
            mode: 'directory',
            activeTagId: null,
            missingPaths: [],
            path: result.path,
            parentPath: result.parentPath,
            breadcrumbs: sameDirectory && prevPane.breadcrumbs.length === result.breadcrumbs.length
              ? prevPane.breadcrumbs
              : result.breadcrumbs,
            entries: mergedEntries,
            childGroups: mergedChildGroups,
            totalEntries: result.totalEntries,
            truncated: result.truncated,
            history,
            historyIndex,
            groupBy,
            showHidden,
            loading: false,
            error: null,
          }
          const next = { ...prev, [paneId]: updatedPane }
          persistFromState(next, dualPaneRef.current, paneId)
          return next
        })
      } catch (err) {
        if (controller.signal.aborted) return
        if (options.silent) return
        const msg = err instanceof Error ? err.message : String(err)
        setPanes(prev => ({
          ...prev,
          [paneId]: {
            ...prev[paneId],
            loading: false,
            error: msg,
          },
        }))
      }
    },
    [persistFromState],
  )

  const loadTagView = React.useCallback(
    async (
      paneId: PaneId,
      tagId: string,
      options: LoadTagViewOptions = {},
    ) => {
      navControllersRef.current[paneId]?.abort()
      const controller = new AbortController()
      navControllersRef.current[paneId] = controller

      if (!options.silent) {
        setPanes(prev => ({
          ...prev,
          [paneId]: {
            ...prev[paneId],
            loading: true,
            error: null,
          },
        }))
      }

      try {
        const result = await rpcCall<TagFilesResult>(
          'files.tags.files',
          { tagId },
          { signal: controller.signal },
        )
        if (controller.signal.aborted) return

        setPanes(prev => {
          const prevPane = prev[paneId]
          const sameTagView = prevPane.mode === 'tag' && prevPane.activeTagId === tagId
          const mergedEntries = sameTagView
            ? mergeFileEntries(prevPane.entries, result.entries)
            : result.entries
          let history = [...prevPane.history]
          let historyIndex = prevPane.historyIndex
          const nextLoc: PaneLocation = { kind: 'tag', tagId }

          if (options.historyIndex !== undefined) {
            historyIndex = options.historyIndex
          } else if (options.pushHistory !== false) {
            const currentAtCursor = history[historyIndex]
            const sameTag = currentAtCursor?.kind === 'tag' && currentAtCursor.tagId === tagId
            if (!sameTag) {
              history = [...history.slice(0, historyIndex + 1), nextLoc]
              historyIndex = history.length - 1
            }
          } else if (history.length === 0) {
            history = [nextLoc]
            historyIndex = 0
          }

          const updatedPane: PaneState = {
            ...prevPane,
            mode: 'tag',
            activeTagId: tagId,
            missingPaths: result.missingPaths,
            parentPath: null,
            breadcrumbs: [],
            entries: mergedEntries,
            childGroups: [],
            totalEntries: result.totalCount,
            truncated: false,
            history,
            historyIndex,
            loading: false,
            error: null,
          }
          return { ...prev, [paneId]: updatedPane }
        })
      } catch (err) {
        if (controller.signal.aborted) return
        if (options.silent) return
        const msg = err instanceof Error ? err.message : String(err)
        setPanes(prev => ({
          ...prev,
          [paneId]: {
            ...prev[paneId],
            loading: false,
            error: msg,
          },
        }))
      }
    },
    [],
  )

  const loadTreeChildren = React.useCallback(async (dirPath: string) => {
    setTreeLoading(prev => {
      const next = new Set(prev)
      next.add(dirPath)
      return next
    })
    try {
      const res = await rpcCall<{ path: string; children: readonly TreeNodeInfo[] }>('files.tree', {
        path: dirPath,
        showHidden: panesRef.current.left.showHidden,
      })
      setTreeChildren(prev => ({ ...prev, [dirPath]: res.children }))
    } catch {
      // ignore tree load errors
    } finally {
      setTreeLoading(prev => {
        const next = new Set(prev)
        next.delete(dirPath)
        return next
      })
    }
  }, [])

  const navigatePane = React.useCallback(
    async (paneId: PaneId, targetPath: string, options?: { pushHistory?: boolean }) => {
      setActivePaneId(paneId)
      await loadDirectory(paneId, targetPath, { pushHistory: options?.pushHistory ?? true })
    },
    [loadDirectory],
  )

  const navigateActivePane = React.useCallback(
    async (targetPath: string) => {
      await navigatePane(activePaneIdRef.current, targetPath)
    },
    [navigatePane],
  )

  const openTagView = React.useCallback(
    async (paneId: PaneId, tagId: string, options?: { pushHistory?: boolean }) => {
      setActivePaneId(paneId)
      await loadTagView(paneId, tagId, { pushHistory: options?.pushHistory ?? true })
    },
    [loadTagView],
  )

  const openTagViewActivePane = React.useCallback(
    async (tagId: string) => {
      await openTagView(activePaneIdRef.current, tagId)
    },
    [openTagView],
  )

  const navigateHistoryIndex = React.useCallback(
    async (paneId: PaneId, nextIdx: number) => {
      const pane = panesRef.current[paneId]
      const loc = pane.history[nextIdx]
      if (!loc) return
      setActivePaneId(paneId)
      if (loc.kind === 'tag') {
        await loadTagView(paneId, loc.tagId, { pushHistory: false, historyIndex: nextIdx })
      } else {
        await loadDirectory(paneId, loc.path, { pushHistory: false, historyIndex: nextIdx })
      }
    },
    [loadDirectory, loadTagView],
  )

  const goBack = React.useCallback(
    async (paneId: PaneId) => {
      const pane = panesRef.current[paneId]
      if (pane.historyIndex <= 0) return
      await navigateHistoryIndex(paneId, pane.historyIndex - 1)
    },
    [navigateHistoryIndex],
  )

  const goForward = React.useCallback(
    async (paneId: PaneId) => {
      const pane = panesRef.current[paneId]
      if (pane.historyIndex >= pane.history.length - 1) return
      await navigateHistoryIndex(paneId, pane.historyIndex + 1)
    },
    [navigateHistoryIndex],
  )

  const goUp = React.useCallback(
    async (paneId: PaneId) => {
      const pane = panesRef.current[paneId]
      if (pane.mode === 'tag') {
        const lastDir = [...pane.history]
          .slice(0, Math.max(0, pane.historyIndex + 1))
          .reverse()
          .find((loc): loc is { kind: 'directory'; path: string } => loc.kind === 'directory')
        const fallback = lastDir?.path || pane.path || roots?.homePath || ''
        await navigatePane(paneId, fallback)
        return
      }
      if (!pane.parentPath) return
      await navigatePane(paneId, pane.parentPath)
    },
    [navigatePane, roots?.homePath],
  )

  const refreshPane = React.useCallback(
    async (paneId: PaneId) => {
      const pane = panesRef.current[paneId]
      if (pane.mode === 'tag' && pane.activeTagId) {
        await loadTagView(paneId, pane.activeTagId, { pushHistory: false })
      } else {
        await loadDirectory(paneId, pane.path, { pushHistory: false })
      }
    },
    [loadDirectory, loadTagView],
  )

  const updatePane = React.useCallback(
    (paneId: PaneId, patch: Partial<PaneState>) => {
      setPanes(prev => {
        const next = { ...prev, [paneId]: { ...prev[paneId], ...patch } }
        persistFromState(next, dualPaneRef.current, paneId)
        return next
      })
    },
    [persistFromState],
  )

  const setGroupBy = React.useCallback(
    async (paneId: PaneId, groupBy: GroupBy) => {
      const pane = panesRef.current[paneId]
      updatePane(paneId, { groupBy })
      if (pane.mode === 'directory' && groupBy === 'folder') {
        await loadDirectory(paneId, pane.path, {
          pushHistory: false,
          overrideGroupBy: groupBy,
        })
      }
    },
    [loadDirectory, updatePane],
  )

  const setShowHidden = React.useCallback(
    async (paneId: PaneId, showHidden: boolean) => {
      const pane = panesRef.current[paneId]
      updatePane(paneId, { showHidden })
      if (pane.mode === 'directory') {
        await loadDirectory(paneId, pane.path, {
          pushHistory: false,
          overrideShowHidden: showHidden,
        })
      }
    },
    [loadDirectory, updatePane],
  )

  const toggleDualPane = React.useCallback(() => {
    setDualPane(prev => {
      const next = !prev
      if (next) {
        const rightPath = panesRef.current.right.path || panesRef.current.left.path
        void loadDirectory('right', rightPath, { pushHistory: false })
      } else {
        setActivePaneId('left')
      }
      persistFromState(panesRef.current, next, activePaneIdRef.current)
      return next
    })
  }, [loadDirectory, persistFromState])

  const closeSecondaryPane = React.useCallback(() => {
    setDualPane(false)
    setActivePaneId('left')
    persistFromState(panesRef.current, false, 'left')
  }, [persistFromState])

  const selectEntry = React.useCallback((paneId: PaneId, entry: FileEntry | null) => {
    setActivePaneId(prev => (prev === paneId ? prev : paneId))
    setSelectedPaneId(prev => (prev === paneId ? prev : paneId))
    setSelectedEntry(entry)
    const nextSelectedPath = entry?.path ?? null
    setPanes(prev => {
      if (prev[paneId].selectedPath === nextSelectedPath) return prev
      return {
        ...prev,
        [paneId]: {
          ...prev[paneId],
          selectedPath: nextSelectedPath,
        },
      }
    })
  }, [])

  const toggleTreeNode = React.useCallback(
    async (dirPath: string) => {
      let shouldLoad = false
      setTreeExpanded(prev => {
        const next = new Set(prev)
        if (next.has(dirPath)) {
          next.delete(dirPath)
        } else {
          next.add(dirPath)
          if (!treeChildrenRef.current[dirPath]) shouldLoad = true
        }
        return next
      })
      if (shouldLoad) {
        await loadTreeChildren(dirPath)
      }
    },
    [loadTreeChildren],
  )

  const locateInTree = React.useCallback(
    async (dirPath: string) => {
      const pane = panesRef.current[activePaneIdRef.current]
      const crumbs = pane.path.toLowerCase() === dirPath.toLowerCase() ? pane.breadcrumbs : []
      const ancestors = crumbs.map(c => c.path)
      if (ancestors.length === 0) return

      setTreeExpanded(prev => {
        const next = new Set(prev)
        for (const anc of ancestors) next.add(anc)
        return next
      })

      await Promise.all(
        ancestors
          .filter(anc => !treeChildrenRef.current[anc])
          .map(anc => loadTreeChildren(anc)),
      )
    },
    [loadTreeChildren],
  )

  const openLightboxForEntry = React.useCallback(
    (paneId: PaneId, entry: FileEntry) => {
      const pane = panesRef.current[paneId]
      const pool = [
        ...pane.entries.filter(e => !e.isDir && e.category === 'image'),
        ...pane.childGroups.flatMap(g => g.entries.filter(e => !e.isDir && e.category === 'image')),
      ]
      const dedup = new Map<string, FileEntry>()
      for (const item of pool) {
        if (!dedup.has(item.path)) dedup.set(item.path, item)
      }
      if (!dedup.has(entry.path)) dedup.set(entry.path, entry)
      const imageList = Array.from(dedup.values())
      const idx = Math.max(
        0,
        imageList.findIndex(item => item.path === entry.path),
      )
      openLightbox(
        imageList.map(item => ({
          src: buildMediaUrl(item),
          alt: item.name,
          caption: item.name,
        })),
        idx,
      )
    },
    [openLightbox],
  )

  const openInOtherPane = React.useCallback(
    async (dirPath: string) => {
      const otherPane: PaneId = activePaneIdRef.current === 'left' ? 'right' : 'left'
      setDualPane(true)
      await loadDirectory(otherPane, dirPath, { pushHistory: true })
    },
    [loadDirectory],
  )

  return React.useMemo<FilesNavigation>(
    () => ({
      loadDirectory,
      loadTagView,
      loadTreeChildren,
      navigatePane,
      navigateActivePane,
      openTagView,
      openTagViewActivePane,
      goBack,
      goForward,
      goUp,
      refreshPane,
      updatePane,
      setGroupBy,
      setShowHidden,
      toggleDualPane,
      closeSecondaryPane,
      selectEntry,
      toggleTreeNode,
      locateInTree,
      openInOtherPane,
      openLightboxForEntry,
    }),
    [
      loadDirectory,
      loadTagView,
      loadTreeChildren,
      navigatePane,
      navigateActivePane,
      openTagView,
      openTagViewActivePane,
      goBack,
      goForward,
      goUp,
      refreshPane,
      updatePane,
      setGroupBy,
      setShowHidden,
      toggleDualPane,
      closeSecondaryPane,
      selectEntry,
      toggleTreeNode,
      locateInTree,
      openInOtherPane,
      openLightboxForEntry,
    ],
  )
}
