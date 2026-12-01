import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import type { FilesState } from '../state/files-state.js'
import type { FileEntry, PaneId, PaneState, SelectionMode, TreeNodeInfo } from '../types.js'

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

export interface FilesSelectionAndTree {
  loadTreeChildren: (dirPath: string) => Promise<void>
  selectEntry: (
    paneId: PaneId,
    entry: FileEntry,
    mode?: SelectionMode,
    orderedPaths?: readonly string[],
  ) => void
  selectAll: (paneId: PaneId, entries: readonly FileEntry[]) => void
  selectPaths: (paneId: PaneId, paths: readonly string[], mode?: 'replace' | 'add') => void
  clearSelection: (paneId: PaneId) => void
  toggleTreeNode: (dirPath: string) => Promise<void>
  locateInTree: (dirPath: string) => Promise<void>
}

/** 拆出目录树按需加载与多选操作，控制 `use-files-navigation.ts` 体积。 */
export function useFilesSelectionAndTree(state: FilesState): FilesSelectionAndTree {
  const {
    panesRef,
    activePaneIdRef,
    setPanes,
    setActivePaneId,
    setSelectedPaneId,
    setSelectedEntry,
    setTreeChildren,
    setTreeExpanded,
    setTreeLoading,
    treeChildrenRef,
  } = state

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
  }, [panesRef, setTreeChildren, setTreeLoading])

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
    [panesRef, setActivePaneId, setPanes, setSelectedEntry, setSelectedPaneId],
  )

  const selectAll = React.useCallback(
    (paneId: PaneId, entries: readonly FileEntry[]) => {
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
    },
    [setActivePaneId, setPanes, setSelectedEntry, setSelectedPaneId],
  )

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
    [panesRef, setActivePaneId, setPanes, setSelectedEntry, setSelectedPaneId],
  )

  const clearSelection = React.useCallback(
    (paneId: PaneId) => {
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
    },
    [setPanes, setSelectedEntry],
  )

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
    [loadTreeChildren, setTreeExpanded, treeChildrenRef],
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
    [activePaneIdRef, loadTreeChildren, panesRef, setTreeExpanded, treeChildrenRef],
  )

  return {
    loadTreeChildren,
    selectEntry,
    selectAll,
    selectPaths,
    clearSelection,
    toggleTreeNode,
    locateInTree,
  }
}
