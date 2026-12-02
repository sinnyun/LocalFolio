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
} from '../types.js'
import { useDirectoryViews } from './use-directory-views.js'
import { useFilesSelectionAndTree } from './use-files-selection-tree.js'

type SelectionSnapshot = Pick<PaneState, 'selectedPath' | 'selectedPaths' | 'selectionAnchor'>
  & Partial<Pick<PaneState, 'filterQuery'>>

function restoreSelection(
  snapshot: SelectionSnapshot | undefined,
  entries: readonly FileEntry[],
  childGroups: PaneState['childGroups'] = [],
): SelectionSnapshot {
  if (!snapshot) return { selectedPath: null, selectedPaths: [], selectionAnchor: null }
  const paths = new Set(entries.map(entry => entry.path))
  for (const group of childGroups) {
    for (const entry of group.entries) paths.add(entry.path)
  }
  const selectedPaths = snapshot.selectedPaths.filter(path => paths.has(path))
  const selectedPath = snapshot.selectedPath && paths.has(snapshot.selectedPath)
    ? snapshot.selectedPath
    : selectedPaths.at(-1) ?? null
  return {
    selectedPath,
    selectedPaths,
    selectionAnchor: snapshot.selectionAnchor && paths.has(snapshot.selectionAnchor)
      ? snapshot.selectionAnchor
      : selectedPath,
  }
}

export interface LoadDirectoryOptions {
  revealPath?: string
  selection?: SelectionSnapshot
  pushHistory?: boolean
  historyIndex?: number
  overrideGroupBy?: GroupBy
  overrideShowHidden?: boolean
  silent?: boolean
}

export interface LoadTagViewOptions {
  selection?: SelectionSnapshot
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
  navigatePane: (paneId: PaneId, path: string, options?: Pick<LoadDirectoryOptions, 'pushHistory' | 'revealPath'>) => Promise<void>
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

export function useFilesNavigation(state: FilesState): FilesNavigation {
  const {
    panesRef,
    dualPaneRef,
    activePaneIdRef,
    setPanes,
    setDualPane,
    setActivePaneId,
    setSelectedEntry,
    setSelectedPaneId,
    navControllersRef,
    persistFromState,
    roots,
  } = state
  const {
    loadTreeChildren,
    selectEntry,
    selectAll,
    selectPaths,
    clearSelection,
    toggleTreeNode,
    locateInTree,
  } = useFilesSelectionAndTree(state)

  const { views: directoryViews, load: loadDirectoryViews, save: saveDirectoryView } = useDirectoryViews()
  const directorySnapshots = React.useRef(new Map<string, {
    result: ListDirectoryResult
    expiresAt: number
  }>())
  const historySelections = React.useRef(new WeakMap<PaneLocation, SelectionSnapshot>())
  const rememberSelection = (pane: PaneState): void => {
    const location = pane.history[pane.historyIndex]
    if (!location) return
    historySelections.current.set(location, {
      selectedPath: pane.selectedPath,
      selectedPaths: pane.selectedPaths,
      selectionAnchor: pane.selectionAnchor,
      filterQuery: pane.filterQuery,
    })
  }

  const loadDirectory = React.useCallback(
    async (paneId: PaneId, targetPath: string, options: LoadDirectoryOptions = {}) => {
      const currentPane = panesRef.current[paneId]
      if (options.silent && currentPane.loading) return
      navControllersRef.current[paneId]?.abort()
      const controller = new AbortController()
      navControllersRef.current[paneId] = controller
      const targetKey = toPathKey(targetPath)
      const moving = Boolean(targetKey) && (
        currentPane.historyIndex < 0 || currentPane.mode !== 'directory' ||
        toPathKey(currentPane.path) !== targetKey
      )
      let displayedPartial = false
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
        const viewsReady = loadDirectoryViews()
        const currentView = directoryViews.current.get(targetKey) ?? currentPane
        const input = {
          path: targetPath || undefined,
          showHidden,
          includeSubdirChildren: groupBy === 'folder',
          nameSortDir: currentView.sortBy === 'name' ? currentView.sortDir : undefined,
        }
        const request = (entryLimit?: number) => rpcCall<ListDirectoryResult>(
          'files.list',
          entryLimit ? { ...input, entryLimit } : input,
          { signal: controller.signal },
        )
        const cacheKey = JSON.stringify([targetKey, showHidden])
        const cached = groupBy === 'folder' ? undefined : directorySnapshots.current.get(cacheKey)

        const display = (result: ListDirectoryResult, partial: boolean): void => {
          if (controller.signal.aborted) return
          const directoryChanged = !displayedPartial && (
            currentPane.mode !== 'directory' ||
            toPathKey(currentPane.path) !== toPathKey(result.path)
          )

          const reveal = options.revealPath
            ? result.entries.find(entry => toPathKey(entry.path) === toPathKey(options.revealPath!))
            : undefined
          const selection = restoreSelection(
            reveal
              ? { selectedPath: reveal.path, selectedPaths: [reveal.path], selectionAnchor: reveal.path }
              : options.selection,
            result.entries,
            result.childGroups,
          )
          if (directoryChanged) rememberSelection(panesRef.current[paneId])

          setPanes(prev => {
            const prevPane = prev[paneId]
            const sameDirectory =
              prevPane.mode === 'directory' &&
              toPathKey(prevPane.path) === toPathKey(result.path)
            if (controller.signal.aborted) return prev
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
              ...(!sameDirectory || currentPane.historyIndex < 0
                ? directoryViews.current.get(toPathKey(result.path))
                : undefined),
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
              loading: partial,
              error: null,
              ...(directoryChanged || (reveal && !displayedPartial) ? {
                ...selection,
                filterQuery: options.selection?.filterQuery ?? '',
              } : !partial && displayedPartial
                ? restoreSelection(prevPane, result.entries, result.childGroups)
                : {}),
            }
            const next = { ...prev, [paneId]: updatedPane }
            persistFromState(next, dualPaneRef.current, paneId)
            return next
          })
          if ((directoryChanged || (reveal && !displayedPartial)) && activePaneIdRef.current === paneId) {
            setSelectedPaneId(paneId)
            setSelectedEntry(
              result.entries.find(entry => entry.path === selection.selectedPath) ??
              result.childGroups.flatMap(group => group.entries)
                .find(entry => entry.path === selection.selectedPath) ??
              null,
            )
          }
        }

        let result: ListDirectoryResult
        if (!options.silent && moving && options.historyIndex !== undefined && cached &&
          cached.expiresAt > Date.now()) {
          display(cached.result, true)
          displayedPartial = true
          result = await request()
        } else if (!options.silent && moving && !options.revealPath && groupBy === 'none' &&
          !/^[\\/]{2}/.test(targetPath) && options.historyIndex === undefined && input.nameSortDir) {
          const first = await request(160)
          if (controller.signal.aborted) return
          if (first.partial) {
            await viewsReady
            if (controller.signal.aborted) return
            display(first, true)
            displayedPartial = true
            result = await request()
          } else {
            result = first
          }
        } else {
          result = await request()
        }

        await viewsReady
        if (controller.signal.aborted) return
        if (!input.includeSubdirChildren && result.entries.length <= 1200 && !result.archiveOnly) {
          const key = JSON.stringify([toPathKey(result.path), showHidden])
          directorySnapshots.current.delete(key)
          directorySnapshots.current.set(key, { result, expiresAt: Date.now() + 15_000 })
          if (directorySnapshots.current.size > 12) {
            const oldest = directorySnapshots.current.keys().next().value
            if (oldest !== undefined) directorySnapshots.current.delete(oldest)
          }
        }
        display(result, false)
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
    [loadDirectoryViews, persistFromState],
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
        const selection = restoreSelection(options.selection, result.entries)
        if (tagChanged) rememberSelection(panesRef.current[paneId])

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
            ...(tagChanged ? selection : {}),
          }
          return { ...prev, [paneId]: updatedPane }
        })
        if (tagChanged && activePaneIdRef.current === paneId) {
          setSelectedPaneId(paneId)
          setSelectedEntry(result.entries.find(entry => entry.path === selection.selectedPath) ?? null)
        }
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

        rememberSelection(panesRef.current[paneId])
        const selection = restoreSelection(options.selection, result.entries)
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
            searchTruncation: result.reason,
            filterQuery: options.selection?.filterQuery ?? '',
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
            ...selection,
          }
          return { ...prev, [paneId]: updatedPane }
        })
        if (activePaneIdRef.current === paneId) {
          setSelectedPaneId(paneId)
          setSelectedEntry(result.entries.find(entry => entry.path === selection.selectedPath) ?? null)
        }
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

  const navigatePane = React.useCallback(
    async (
      paneId: PaneId,
      targetPath: string,
      options?: Pick<LoadDirectoryOptions, 'pushHistory' | 'revealPath'>,
    ) => {
      setActivePaneId(paneId)
      await loadDirectory(paneId, targetPath, { ...options, pushHistory: options?.pushHistory ?? true })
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
      const options = {
        pushHistory: false,
        historyIndex: nextIdx,
        selection: historySelections.current.get(loc),
      }
      if (loc.kind === 'tag') {
        await loadTagView(paneId, loc.tagId, options)
      } else if (loc.kind === 'search') {
        await loadSearchView(paneId, loc.rootPath, loc.query, options)
      } else {
        await loadDirectory(paneId, loc.path, options)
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
      await loadDirectory(paneId, pane.parentPath, { revealPath: pane.path })
    },
    [loadDirectory, navigatePane, roots?.homePath],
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
      saveDirectoryView(panesRef.current[paneId], patch)
      setPanes(prev => {
        const next = { ...prev, [paneId]: { ...prev[paneId], ...patch } }
        persistFromState(next, dualPaneRef.current, paneId)
        return next
      })
    },
    [persistFromState, saveDirectoryView],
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
