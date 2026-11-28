import * as React from 'react'
import {
  useLightboxState,
  type LightboxState,
  type UseLightboxStateResult,
} from '@folio/base-collection-ui/client'
import { isEqualFileMetaRecord, mergeMetadataSnapshot } from '../merge.js'
import type {
  FavoritesState,
  FileEntry,
  FileMetaRecord,
  GroupBy,
  MetadataSnapshot,
  PaneId,
  PaneState,
  RootsResult,
  SortBy,
  SortDir,
  TagDef,
  TreeNodeInfo,
  ViewMode,
} from '../types.js'

const UI_PREFS_STORAGE_KEY = 'folio.files.ui.v1'
const SELF_APPLY_GRACE_MS = 1800

export interface PersistedFilesPrefs {
  readonly dualPane?: boolean
  readonly viewMode?: ViewMode
  readonly cardSize?: number
  /** Legacy key kept so pre-existing profiles migrate on read. */
  readonly gridSize?: number
  readonly groupBy?: GroupBy | 'parent'
  readonly sortBy?: SortBy
  readonly sortDir?: SortDir
  readonly showHidden?: boolean
  readonly leftPath?: string
  readonly rightPath?: string
}

function readPersistedPrefs(): PersistedFilesPrefs {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(UI_PREFS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as PersistedFilesPrefs
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writePersistedPrefs(prefs: PersistedFilesPrefs): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // ignore quota / storage errors
  }
}

function normalizeViewMode(value: unknown): ViewMode {
  return value === 'waterfall' || value === 'equal' || value === 'list' ? value : 'grid'
}

function normalizeGroupBy(value: unknown): GroupBy {
  if (value === 'time' || value === 'type' || value === 'name') return value
  if (value === 'folder' || value === 'parent') return 'folder'
  return 'none'
}

function createInitialPane(id: PaneId, prefs: PersistedFilesPrefs): PaneState {
  const savedPath = id === 'left' ? prefs.leftPath : prefs.rightPath
  const savedCardSize = prefs.cardSize ?? prefs.gridSize
  return {
    id,
    mode: 'directory',
    activeTagId: null,
    missingPaths: [],
    path: typeof savedPath === 'string' ? savedPath : '',
    parentPath: null,
    breadcrumbs: [],
    entries: [],
    childGroups: [],
    totalEntries: 0,
    truncated: false,
    history: [],
    historyIndex: -1,
    filterQuery: '',
    categoryFilter: 'all',
    minRating: 0,
    viewMode: normalizeViewMode(prefs.viewMode),
    cardSize:
      typeof savedCardSize === 'number' && savedCardSize >= 96 && savedCardSize <= 320
        ? savedCardSize
        : 176,
    groupBy: normalizeGroupBy(prefs.groupBy),
    sortBy:
      prefs.sortBy === 'mtime' ||
      prefs.sortBy === 'size' ||
      prefs.sortBy === 'type' ||
      prefs.sortBy === 'rating'
        ? prefs.sortBy
        : 'name',
    sortDir: prefs.sortDir === 'desc' ? 'desc' : 'asc',
    showHidden: Boolean(prefs.showHidden),
    loading: false,
    error: null,
    selectedPath: null,
  }
}

export function computeTagCountsLocal(
  tags: readonly TagDef[],
  files: Readonly<Record<string, FileMetaRecord>>,
): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const tag of tags) counts[tag.id] = 0
  for (const rec of Object.values(files)) {
    for (const id of rec.tagIds) {
      if (id in counts) counts[id] += 1
    }
  }
  return counts
}

export interface KeyedStoreApi<T> {
  get(key: string): T
  subscribe(key: string, listener: () => void): () => void
  notify(keys: readonly string[]): void
}

export interface UnkeyedStoreApi<T> {
  get(): T
  subscribe(listener: () => void): () => void
  notify(): void
}

const DEFAULT_FAVORITES: FavoritesState = {
  version: 1,
  groups: [{ id: 'default', name: '常用收藏', color: '#3b82f6', order: 0 }],
  items: [],
}

const DEFAULT_METADATA: MetadataSnapshot = {
  tags: [],
  files: {},
  tagCounts: {},
}

/**
 * Files workspace runtime container: prefs snapshot, public values, setters,
 * live refs and the keyed external stores. Member identity is stable across
 * renders; consumers destructure instead of depending on this object.
 */
export interface FilesState {
  /** Persisted UI preferences, read once on mount. */
  readonly initialPrefs: PersistedFilesPrefs

  // ---- values ----
  readonly roots: RootsResult | null
  readonly rootsLoading: boolean
  readonly favorites: FavoritesState
  readonly metadata: MetadataSnapshot
  readonly panes: Record<PaneId, PaneState>
  readonly dualPane: boolean
  readonly activePaneId: PaneId
  readonly selectedPaneId: PaneId
  readonly selectedEntry: FileEntry | null
  readonly treeChildren: Record<string, readonly TreeNodeInfo[]>
  readonly treeExpanded: Set<string>
  readonly treeLoading: Set<string>
  readonly favoritesManagerOpen: boolean
  readonly tagManagerOpen: boolean
  readonly lightbox: LightboxState

  // ---- setters ----
  readonly setRoots: React.Dispatch<React.SetStateAction<RootsResult | null>>
  readonly setRootsLoading: React.Dispatch<React.SetStateAction<boolean>>
  readonly setFavorites: React.Dispatch<React.SetStateAction<FavoritesState>>
  readonly setMetadata: React.Dispatch<React.SetStateAction<MetadataSnapshot>>
  readonly setPanes: React.Dispatch<React.SetStateAction<Record<PaneId, PaneState>>>
  readonly setDualPane: React.Dispatch<React.SetStateAction<boolean>>
  readonly setActivePaneId: React.Dispatch<React.SetStateAction<PaneId>>
  readonly setSelectedPaneId: React.Dispatch<React.SetStateAction<PaneId>>
  readonly setSelectedEntry: React.Dispatch<React.SetStateAction<FileEntry | null>>
  readonly setTreeChildren: React.Dispatch<
    React.SetStateAction<Record<string, readonly TreeNodeInfo[]>>
  >
  readonly setTreeExpanded: React.Dispatch<React.SetStateAction<Set<string>>>
  readonly setTreeLoading: React.Dispatch<React.SetStateAction<Set<string>>>
  readonly setFavoritesManagerOpen: React.Dispatch<React.SetStateAction<boolean>>
  readonly setTagManagerOpen: React.Dispatch<React.SetStateAction<boolean>>

  // ---- refs ----
  readonly favoritesRef: React.MutableRefObject<FavoritesState>
  readonly metadataRef: React.MutableRefObject<MetadataSnapshot>
  readonly dualPaneRef: React.MutableRefObject<boolean>
  readonly activePaneIdRef: React.MutableRefObject<PaneId>
  readonly panesRef: React.MutableRefObject<Record<PaneId, PaneState>>
  readonly selectedEntryRef: React.MutableRefObject<FileEntry | null>
  readonly treeChildrenRef: React.MutableRefObject<Record<string, readonly TreeNodeInfo[]>>
  readonly navControllersRef: React.MutableRefObject<Record<PaneId, AbortController | null>>
  readonly thumbRevsRef: React.MutableRefObject<Map<string, string>>

  // ---- stores ----
  readonly metaFilesStore: UnkeyedStoreApi<Readonly<Record<string, FileMetaRecord>>>
  readonly fileMetaStore: KeyedStoreApi<FileMetaRecord | null>
  readonly fileThumbRevStore: KeyedStoreApi<string | undefined>
  readonly fileEntryRevStore: KeyedStoreApi<number>

  // ---- helpers ----
  readonly commitMetadata: (
    updater: MetadataSnapshot | ((prev: MetadataSnapshot) => MetadataSnapshot),
  ) => void
  readonly persistFromState: (
    nextPanes: Record<PaneId, PaneState>,
    nextDualPane: boolean,
    focusPaneId: PaneId,
  ) => void
  readonly markSelfApplied: (target: string) => void
  readonly consumeSelfApplied: (target: string) => boolean

  // ---- lightbox ----
  readonly openLightbox: UseLightboxStateResult['openLightbox']
  readonly setLightboxOpen: (open: boolean) => void
  readonly setLightboxIndex: (index: number) => void
}

export function useFilesState(): FilesState {
  const initialPrefs = React.useMemo(() => readPersistedPrefs(), [])
  const [roots, setRoots] = React.useState<RootsResult | null>(null)
  const [rootsLoading, setRootsLoading] = React.useState<boolean>(true)
  const [favorites, setFavorites] = React.useState<FavoritesState>(DEFAULT_FAVORITES)
  const favoritesRef = React.useRef(favorites)
  favoritesRef.current = favorites
  const [metadata, setMetadata] = React.useState<MetadataSnapshot>(DEFAULT_METADATA)
  const metadataRef = React.useRef(metadata)
  metadataRef.current = metadata

  const [favoritesManagerOpen, setFavoritesManagerOpen] = React.useState(false)
  const [tagManagerOpen, setTagManagerOpen] = React.useState(false)

  const [dualPane, setDualPane] = React.useState<boolean>(Boolean(initialPrefs.dualPane))
  const dualPaneRef = React.useRef(dualPane)
  dualPaneRef.current = dualPane
  const [activePaneId, setActivePaneId] = React.useState<PaneId>('left')
  const activePaneIdRef = React.useRef(activePaneId)
  activePaneIdRef.current = activePaneId
  const [panes, setPanes] = React.useState<Record<PaneId, PaneState>>(() => ({
    left: createInitialPane('left', initialPrefs),
    right: createInitialPane('right', initialPrefs),
  }))
  const panesRef = React.useRef(panes)
  panesRef.current = panes

  const [selectedPaneId, setSelectedPaneId] = React.useState<PaneId>('left')
  const [selectedEntry, setSelectedEntry] = React.useState<FileEntry | null>(null)
  const selectedEntryRef = React.useRef(selectedEntry)
  selectedEntryRef.current = selectedEntry

  const [treeChildren, setTreeChildren] = React.useState<Record<string, readonly TreeNodeInfo[]>>({})
  const treeChildrenRef = React.useRef(treeChildren)
  treeChildrenRef.current = treeChildren
  const [treeExpanded, setTreeExpanded] = React.useState<Set<string>>(() => new Set())
  const [treeLoading, setTreeLoading] = React.useState<Set<string>>(() => new Set())

  const {
    lightbox,
    openLightbox,
    setLightboxOpen,
    setLightboxIndex,
  } = useLightboxState()

  const navControllersRef = React.useRef<Record<PaneId, AbortController | null>>({
    left: null,
    right: null,
  })

  // Keyed external stores for O(1) single-file metadata, thumbnail, and inspect updates.
  const metaFilesListenersRef = React.useRef<Set<() => void>>(new Set())
  const metaFilesStore = React.useMemo<UnkeyedStoreApi<Readonly<Record<string, FileMetaRecord>>>>(
    () => ({
      get() {
        return metadataRef.current.files
      },
      subscribe(listener: () => void) {
        metaFilesListenersRef.current.add(listener)
        return () => {
          metaFilesListenersRef.current.delete(listener)
        }
      },
      notify() {
        for (const listener of [...metaFilesListenersRef.current]) listener()
      },
    }),
    [],
  )

  const metaListenersRef = React.useRef<Map<string, Set<() => void>>>(new Map())
  const fileMetaStore = React.useMemo<KeyedStoreApi<FileMetaRecord | null>>(
    () => ({
      get(key: string): FileMetaRecord | null {
        return metadataRef.current.files[key] ?? null
      },
      subscribe(key: string, listener: () => void): () => void {
        let set = metaListenersRef.current.get(key)
        if (!set) {
          set = new Set()
          metaListenersRef.current.set(key, set)
        }
        set.add(listener)
        return () => {
          const cur = metaListenersRef.current.get(key)
          if (!cur) return
          cur.delete(listener)
          if (cur.size === 0) metaListenersRef.current.delete(key)
        }
      },
      notify(keys: readonly string[]): void {
        for (const key of keys) {
          const listeners = metaListenersRef.current.get(key)
          if (listeners) {
            for (const listener of [...listeners]) listener()
          }
        }
      },
    }),
    [],
  )

  const thumbRevsRef = React.useRef<Map<string, string>>(new Map())
  const thumbListenersRef = React.useRef<Map<string, Set<() => void>>>(new Map())
  const fileThumbRevStore = React.useMemo<KeyedStoreApi<string | undefined>>(
    () => ({
      get(key: string): string | undefined {
        return thumbRevsRef.current.get(key)
      },
      subscribe(key: string, listener: () => void): () => void {
        let set = thumbListenersRef.current.get(key)
        if (!set) {
          set = new Set()
          thumbListenersRef.current.set(key, set)
        }
        set.add(listener)
        return () => {
          const cur = thumbListenersRef.current.get(key)
          if (!cur) return
          cur.delete(listener)
          if (cur.size === 0) thumbListenersRef.current.delete(key)
        }
      },
      notify(keys: readonly string[]): void {
        for (const key of keys) {
          const listeners = thumbListenersRef.current.get(key)
          if (listeners) {
            for (const listener of [...listeners]) listener()
          }
        }
      },
    }),
    [],
  )

  const entryRevsRef = React.useRef<Map<string, number>>(new Map())
  const entryRevListenersRef = React.useRef<Map<string, Set<() => void>>>(new Map())
  const fileEntryRevStore = React.useMemo<KeyedStoreApi<number>>(
    () => ({
      get(key: string): number {
        return entryRevsRef.current.get(key) ?? 0
      },
      subscribe(key: string, listener: () => void): () => void {
        let set = entryRevListenersRef.current.get(key)
        if (!set) {
          set = new Set()
          entryRevListenersRef.current.set(key, set)
        }
        set.add(listener)
        return () => {
          const cur = entryRevListenersRef.current.get(key)
          if (!cur) return
          cur.delete(listener)
          if (cur.size === 0) entryRevListenersRef.current.delete(key)
        }
      },
      notify(keys: readonly string[]): void {
        for (const key of keys) {
          entryRevsRef.current.set(key, (entryRevsRef.current.get(key) ?? 0) + 1)
          const listeners = entryRevListenersRef.current.get(key)
          if (listeners) {
            for (const listener of [...listeners]) listener()
          }
        }
      },
    }),
    [],
  )

  const commitMetadata = React.useCallback(
    (updater: MetadataSnapshot | ((prev: MetadataSnapshot) => MetadataSnapshot)) => {
      setMetadata(prev => {
        const candidate = typeof updater === 'function' ? updater(prev) : updater
        const merged = mergeMetadataSnapshot(prev, candidate)
        if (merged === prev) return prev
        const changedKeys: string[] = []
        const allKeys = new Set([...Object.keys(prev.files), ...Object.keys(merged.files)])
        for (const key of allKeys) {
          if (!isEqualFileMetaRecord(prev.files[key], merged.files[key])) {
            changedKeys.push(key)
          }
        }
        if (changedKeys.length > 0) {
          queueMicrotask(() => {
            fileMetaStore.notify(changedKeys)
            metaFilesStore.notify()
          })
        }
        return merged
      })
    },
    [fileMetaStore, metaFilesStore],
  )

  const selfAppliedRef = React.useRef<Map<string, number>>(new Map())
  const markSelfApplied = React.useCallback((target: string) => {
    selfAppliedRef.current.set(target, Date.now() + SELF_APPLY_GRACE_MS)
  }, [])
  const consumeSelfApplied = React.useCallback((target: string): boolean => {
    const until = selfAppliedRef.current.get(target)
    if (!until) return false
    selfAppliedRef.current.delete(target)
    return Date.now() <= until
  }, [])

  const persistFromState = React.useCallback(
    (nextPanes: Record<PaneId, PaneState>, nextDualPane: boolean, focusPaneId: PaneId) => {
      const refPane = nextPanes[focusPaneId]
      writePersistedPrefs({
        dualPane: nextDualPane,
        viewMode: refPane.viewMode,
        cardSize: refPane.cardSize,
        groupBy: refPane.groupBy,
        sortBy: refPane.sortBy,
        sortDir: refPane.sortDir,
        showHidden: refPane.showHidden,
        leftPath: nextPanes.left.path,
        rightPath: nextPanes.right.path,
      })
    },
    [],
  )

  return React.useMemo<FilesState>(
    () => ({
      initialPrefs,
      roots,
      rootsLoading,
      favorites,
      metadata,
      panes,
      dualPane,
      activePaneId,
      selectedPaneId,
      selectedEntry,
      treeChildren,
      treeExpanded,
      treeLoading,
      favoritesManagerOpen,
      tagManagerOpen,
      lightbox,
      setRoots,
      setRootsLoading,
      setFavorites,
      setMetadata,
      setPanes,
      setDualPane,
      setActivePaneId,
      setSelectedPaneId,
      setSelectedEntry,
      setTreeChildren,
      setTreeExpanded,
      setTreeLoading,
      setFavoritesManagerOpen,
      setTagManagerOpen,
      favoritesRef,
      metadataRef,
      dualPaneRef,
      activePaneIdRef,
      panesRef,
      selectedEntryRef,
      treeChildrenRef,
      navControllersRef,
      thumbRevsRef,
      metaFilesStore,
      fileMetaStore,
      fileThumbRevStore,
      fileEntryRevStore,
      commitMetadata,
      persistFromState,
      markSelfApplied,
      consumeSelfApplied,
      openLightbox,
      setLightboxOpen,
      setLightboxIndex,
    }),
    [
      initialPrefs,
      roots,
      rootsLoading,
      favorites,
      metadata,
      panes,
      dualPane,
      activePaneId,
      selectedPaneId,
      selectedEntry,
      treeChildren,
      treeExpanded,
      treeLoading,
      favoritesManagerOpen,
      tagManagerOpen,
      lightbox,
      metaFilesStore,
      fileMetaStore,
      fileThumbRevStore,
      fileEntryRevStore,
      commitMetadata,
      persistFromState,
      markSelfApplied,
      consumeSelfApplied,
      openLightbox,
      setLightboxOpen,
      setLightboxIndex,
    ],
  )
}
