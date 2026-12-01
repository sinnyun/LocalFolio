import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import { toPathKey } from '../format.js'
import { mergeChildGroups, mergeFileEntries } from '../merge.js'
import type { FilesState } from '../state/files-state.js'
import type {
  FileEntry,
  GroupBy,
  ListDirectoryResult,
  PaneId,
  PaneLocation,
  PaneState,
  SearchResult,
  SelectionMode,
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
  loadSearchView: (
    paneId: PaneId,
    rootPath: string,
    query: string,
    options?: LoadTagViewOptions,
  ) => Promise<void>
  loadTreeChildren: (dirPath: string) => Promise<void>
  navigatePane: (paneId: PaneId, path: string, options?: { pushHistory?: boolean }) => Promise<void>
  navigateActivePane: (path: string) => Promise<void>
  openTagView: (paneId: PaneId, tagId: string, options?: { pushHistory?: boolean }) => Promise<void>
  openTagViewActivePane: (tagId: string) => Promise<void>
  openSearch: (paneId: PaneId, rootPath: string, query: string) => Promise<void>
  goBack: (paneId: PaneId) => Promise<void>
  goForward: (paneId: PaneId) => Promise<void>
  goUp: (paneId: PaneId) => Promise<void>
  refreshPane: (paneId: PaneId) => Promise<void>
  updatePane: (paneId: PaneId, patch: Partial<PaneState>) => void
  setGroupBy: (paneId: PaneId, groupBy: GroupBy) => Promise<void>
  setShowHidden: (paneId: PaneId, showHidden: boolean) => Promise<void>
  toggleDualPane: () => void
  closeSecondaryPane: () => void
  selectEntry: (
    paneId: PaneId,
    entry: FileEntry,
    mode?: SelectionMode,
    orderedPaths?: readonly string[],
  ) => void
  selectAll: (paneId: PaneId, entries: readonly FileEntry[]) => void
  /** 用一组路径直接替换 / 追加选中集合（框选、批量操作使用）。 */
  selectPaths: (paneId: PaneId, paths: readonly string[], mode?: 'replace' | 'add') => void
  clearSelection: (paneId: PaneId) => void
  toggleTreeNode: (dirPath: string) => Promise<void>
  locateInTree: (dirPath: string) => Promise<void>
  openInOtherPane: (dirPath: string) => Promise<void>
}

function findPaneEntry(pane: PaneState, targetPath: string | null): FileEntry | null {
  if (!targetPath) return null
  const direct = pane.entries.find(entry => entry.path === targetPath)
  if (direct) return direct
  for (const group of pane.childGroups) {
    const nested = group.entries.find(entry => entry.path === targetPath)
    if (nested) return nested
  }
  return null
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

        const directoryChanged =
          currentPane.mode !== 'directory' ||
          toPathKey(currentPane.path) !== toPathKey(result.path)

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
            searchRoot: null,
            searchQuery: null,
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
            archiveOnly: result.archiveOnly,
            project: result.project ?? null,
            loading: false,
            error: null,
            selectedPath: directoryChanged ? null : prevPane.selectedPath,
            selectedPaths: directoryChanged ? [] : prevPane.selectedPaths,
            selectionAnchor: directoryChanged ? null : prevPane.selectionAnchor,
          }
          const next = { ...prev, [paneId]: updatedPane }
          persistFromState(next, dualPaneRef.current, paneId)
          return next
        })
        if (directoryChanged) setSelectedEntry(null)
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

        const tagChanged =
          panesRef.current[paneId].mode !== 'tag' ||
          panesRef.current[paneId].activeTagId !== tagId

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
            searchRoot: null,
            searchQuery: null,
            missingPaths: result.missingPaths,
            parentPath: null,
            breadcrumbs: [],
            entries: mergedEntries,
            childGroups: [],
            totalEntries: result.totalCount,
            truncated: false,
            archiveOnly: false,
            project: null,
            history,
            historyIndex,
            loading: false,
            error: null,
            selectedPath: tagChanged ? null : prevPane.selectedPath,
            selectedPaths: tagChanged ? [] : prevPane.selectedPaths,
            selectionAnchor: tagChanged ? null : prevPane.selectionAnchor,
          }
          return { ...prev, [paneId]: updatedPane }
        })
        if (tagChanged) setSelectedEntry(null)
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

  const loadSearchView = React.useCallback(
    async (
      paneId: PaneId,
      rootPath: string,
      query: string,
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
        const result = await rpcCall<SearchResult>(
          'files.search',
          {
            rootPath,
            query,
            showHidden: panesRef.current[paneId].showHidden,
          },
          { signal: controller.signal },
        )
        if (controller.signal.aborted) return

        setPanes(prev => {
          const prevPane = prev[paneId]
          const nextLoc: PaneLocation = { kind: 'search', rootPath: result.rootPath, query }
          let history = [...prevPane.history]
          let historyIndex = prevPane.historyIndex
          if (options.historyIndex !== undefined) {
            historyIndex = options.historyIndex
          } else if (options.pushHistory !== false) {
            const currentAtCursor = history[historyIndex]
            const sameSearch =
              currentAtCursor?.kind === 'search' &&
              currentAtCursor.rootPath === result.rootPath &&
              currentAtCursor.query === result.query
            if (!sameSearch) {
              history = [...history.slice(0, historyIndex + 1), nextLoc]
              historyIndex = history.length - 1
            }
          } else if (history.length === 0) {
            history = [nextLoc]
            historyIndex = 0
          }

          const updatedPane: PaneState = {
            ...prevPane,
            mode: 'search',
            activeTagId: null,
            searchRoot: result.rootPath,
            searchQuery: result.query,
            missingPaths: [],
            parentPath: result.rootPath,
            breadcrumbs: [{ name: result.rootPath, path: result.rootPath }],
            entries: result.entries,
            childGroups: [],
            totalEntries: result.entries.length,
            truncated: result.truncated,
            archiveOnly: false,
            project: null,
            history,
            historyIndex,
            loading: false,
            error: null,
            selectedPath: null,
            selectedPaths: [],
            selectionAnchor: null,
          }
          return { ...prev, [paneId]: updatedPane }
        })
        setSelectedEntry(null)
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

  const openSearch = React.useCallback(
    async (paneId: PaneId, rootPath: string, query: string) => {
      setActivePaneId(paneId)
      await loadSearchView(paneId, rootPath, query, { pushHistory: true })
    },
    [loadSearchView],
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
      } else if (loc.kind === 'search') {
        await loadSearchView(paneId, loc.rootPath, loc.query, {
          pushHistory: false,
          historyIndex: nextIdx,
        })
      } else {
        await loadDirectory(paneId, loc.path, { pushHistory: false, historyIndex: nextIdx })
      }
    },
    [loadDirectory, loadSearchView, loadTagView],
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
      if (pane.mode === 'search') {
        await navigatePane(paneId, pane.searchRoot || pane.path || roots?.homePath || '')
        return
      }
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
      if (pane.mode === 'search' && pane.searchRoot && pane.searchQuery) {
        await loadSearchView(paneId, pane.searchRoot, pane.searchQuery, { pushHistory: false })
      } else if (pane.mode === 'tag' && pane.activeTagId) {
        await loadTagView(paneId, pane.activeTagId, { pushHistory: false })
      } else {
        await loadDirectory(paneId, pane.path, { pushHistory: false })
      }
    },
    [loadDirectory, loadSearchView, loadTagView],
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

  const selectEntry = React.useCallback(
    (
      paneId: PaneId,
      entry: FileEntry,
      mode: SelectionMode = 'replace',
      orderedPaths?: readonly string[],
    ) => {
      setActivePaneId(paneId)
      setSelectedPaneId(paneId)
      const pane = panesRef.current[paneId]
      const current = pane.selectedPaths
      let nextPaths: string[] = [entry.path]
      let nextAnchor = pane.selectionAnchor

      if (mode === 'toggle') {
        const exists = current.includes(entry.path)
        nextPaths = exists ? current.filter(path => path !== entry.path) : [...current, entry.path]
        nextAnchor = entry.path
      } else if (mode === 'range') {
        const order =
          orderedPaths && orderedPaths.length > 0
            ? orderedPaths
            : pane.entries.map(item => item.path)
        const anchorIndex = pane.selectionAnchor ? order.indexOf(pane.selectionAnchor) : -1
        const targetIndex = order.indexOf(entry.path)
        if (anchorIndex >= 0 && targetIndex >= 0) {
          nextPaths = order.slice(
            Math.min(anchorIndex, targetIndex),
            Math.max(anchorIndex, targetIndex) + 1,
          )
        } else {
          nextAnchor = entry.path
        }
      } else {
        nextAnchor = entry.path
      }

      const removedByToggle = mode === 'toggle' && !nextPaths.includes(entry.path)
      const nextSelected = removedByToggle
        ? findPaneEntry(pane, nextPaths[nextPaths.length - 1] ?? null)
        : entry
      setSelectedEntry(nextSelected)
      setPanes(prev => ({
        ...prev,
        [paneId]: {
          ...prev[paneId],
          selectedPath: nextSelected?.path ?? null,
          selectedPaths: nextPaths,
          selectionAnchor: nextAnchor,
        },
      }))
    },
    [],
  )

  const selectAll = React.useCallback((paneId: PaneId, entries: readonly FileEntry[]) => {
    setActivePaneId(paneId)
    setSelectedPaneId(paneId)
    const paths = entries.map(entry => entry.path)
    const first = entries.find(entry => paths.includes(entry.path)) ?? entries[0] ?? null
    setSelectedEntry(first)
    setPanes(prev => ({
      ...prev,
      [paneId]: {
        ...prev[paneId],
        selectedPath: first?.path ?? null,
        selectedPaths: paths,
        selectionAnchor: first?.path ?? null,
      },
    }))
  }, [])

  const selectPaths = React.useCallback(
    (paneId: PaneId, paths: readonly string[], mode: 'replace' | 'add' = 'replace') => {
      setActivePaneId(paneId)
      setSelectedPaneId(paneId)
      const pane = panesRef.current[paneId]
      const nextPaths: string[] = []
      const seen = new Set<string>()
      const push = (path: string): void => {
        if (!path || seen.has(path)) return
        seen.add(path)
        nextPaths.push(path)
      }
      if (mode === 'add') {
        for (const path of pane.selectedPaths) push(path)
      }
      for (const path of paths) push(path)

      const primaryPath = nextPaths[nextPaths.length - 1] ?? null
      setSelectedEntry(findPaneEntry(pane, primaryPath))
      setPanes(prev => ({
        ...prev,
        [paneId]: {
          ...prev[paneId],
          selectedPath: primaryPath,
          selectedPaths: nextPaths,
          selectionAnchor: primaryPath,
        },
      }))
    },
    [],
  )

  const clearSelection = React.useCallback((paneId: PaneId) => {
    setSelectedEntry(null)
    setPanes(prev => ({
      ...prev,
      [paneId]: {
        ...prev[paneId],
        selectedPath: null,
        selectedPaths: [],
        selectionAnchor: null,
      },
    }))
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
      loadSearchView,
      loadTreeChildren,
      navigatePane,
      navigateActivePane,
      openTagView,
      openTagViewActivePane,
      openSearch,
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
      selectAll,
      selectPaths,
      clearSelection,
      toggleTreeNode,
      locateInTree,
      openInOtherPane,
    }),
    [
      loadDirectory,
      loadTagView,
      loadSearchView,
      loadTreeChildren,
      navigatePane,
      navigateActivePane,
      openTagView,
      openTagViewActivePane,
      openSearch,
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
      selectAll,
      selectPaths,
      clearSelection,
      toggleTreeNode,
      locateInTree,
      openInOtherPane,
    ],
  )
}
