import * as React from 'react'
import type {
  FolioContextMenuAction,
  FolioInteractionsService,
  FrameProviderProps,
  InvalidateEvent,
} from '@folio/base-contract'
import { useLightboxState, type LightboxState } from '@folio/base-collection-ui/client'
import { copyTextToClipboard } from '@folio/base-metadata-ui/client'
import { rpcCall, useFolioInvalidate, useFolioTopic } from '@folio/base-contract/rpc'
import { toast } from '@folio/base-ui-kit/client'
import {
  buildDownloadUrl,
  buildMediaUrl,
  getParentDirLabel,
  toPathKey,
} from './format.js'
import {
  isEqualFileEntry,
  isEqualFileMetaRecord,
  mergeChildGroups,
  mergeFileEntries,
  mergeMetadataSnapshot,
  patchEntriesByPath,
} from './merge.js'
import type {
  FavoritesState,
  FileEntry,
  FileMetaRecord,
  GroupBy,
  ListDirectoryResult,
  MetadataSnapshot,
  PaneId,
  PaneLocation,
  PaneState,
  RootsResult,
  SortBy,
  SortDir,
  TagDef,
  TagFilesResult,
  TreeNodeInfo,
  ViewMode,
} from './types.js'

const UI_PREFS_STORAGE_KEY = 'folio.files.ui.v1'
const SELF_APPLY_GRACE_MS = 1800

interface PersistedFilesPrefs {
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

function computeTagCountsLocal(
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

export type { LightboxState }

export interface FilesActionsValue {
  readonly interactions: FolioInteractionsService | undefined
  setFavoritesManagerOpen: (open: boolean) => void
  setTagManagerOpen: (open: boolean) => void
  setActivePane: (paneId: PaneId) => void
  toggleDualPane: () => void
  closeSecondaryPane: () => void
  navigatePane: (paneId: PaneId, path: string, options?: { pushHistory?: boolean }) => Promise<void>
  navigateActivePane: (path: string) => Promise<void>
  openInOtherPane: (dirPath: string) => Promise<void>
  openTagView: (paneId: PaneId, tagId: string, options?: { pushHistory?: boolean }) => Promise<void>
  openTagViewActivePane: (tagId: string) => Promise<void>
  goBack: (paneId: PaneId) => Promise<void>
  goForward: (paneId: PaneId) => Promise<void>
  goUp: (paneId: PaneId) => Promise<void>
  refreshPane: (paneId: PaneId) => Promise<void>
  updatePane: (paneId: PaneId, patch: Partial<PaneState>) => void
  setGroupBy: (paneId: PaneId, groupBy: GroupBy) => Promise<void>
  setShowHidden: (paneId: PaneId, showHidden: boolean) => Promise<void>
  selectEntry: (paneId: PaneId, entry: FileEntry | null) => void
  toggleTreeNode: (dirPath: string) => Promise<void>
  locateInTree: (dirPath: string) => Promise<void>
  pinFolder: (dirPath: string) => Promise<void>
  unpinFolder: (dirPath: string) => Promise<void>
  revealInExplorer: (targetPath: string) => Promise<void>
  openLightboxForEntry: (paneId: PaneId, entry: FileEntry) => void
  setLightboxOpen: (open: boolean) => void
  setLightboxIndex: (index: number) => void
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

export interface FilesContextValue extends FilesActionsValue {
  readonly roots: RootsResult | null
  readonly rootsLoading: boolean
  readonly favorites: FavoritesState
  readonly metadata: MetadataSnapshot
  readonly panes: Readonly<Record<PaneId, PaneState>>
  readonly activePaneId: PaneId
  readonly dualPane: boolean
  readonly selectedEntry: FileEntry | null
  readonly selectedPaneId: PaneId
  readonly treeChildren: Readonly<Record<string, readonly TreeNodeInfo[]>>
  readonly treeExpanded: ReadonlySet<string>
  readonly treeLoading: ReadonlySet<string>
  readonly lightbox: LightboxState
  readonly favoritesManagerOpen: boolean
  readonly tagManagerOpen: boolean
}

export interface FilesSidebarDataValue {
  readonly roots: RootsResult | null
  readonly rootsLoading: boolean
  readonly favorites: FavoritesState
}

export interface FilesTreeValue {
  readonly treeChildren: Readonly<Record<string, readonly TreeNodeInfo[]>>
  readonly treeExpanded: ReadonlySet<string>
  readonly treeLoading: ReadonlySet<string>
}

export interface FilesTagsValue {
  readonly tags: readonly TagDef[]
  readonly tagCounts: Readonly<Record<string, number>>
}

export interface FilesLayoutValue {
  readonly activePaneId: PaneId
  readonly dualPane: boolean
}

export interface FilesActiveLocationValue {
  readonly activePaneId: PaneId
  readonly mode: PaneState['mode']
  readonly path: string
  readonly activeTagId: string | null
}

export interface FilesSelectionValue {
  readonly selectedEntry: FileEntry | null
  readonly selectedPaneId: PaneId
}

export interface FilesDialogsValue {
  readonly favoritesManagerOpen: boolean
  readonly tagManagerOpen: boolean
  readonly lightbox: LightboxState
}

interface KeyedStoreApi<T> {
  get(key: string): T
  subscribe(key: string, listener: () => void): () => void
  notify(keys: readonly string[]): void
}

interface UnkeyedStoreApi<T> {
  get(): T
  subscribe(listener: () => void): () => void
  notify(): void
}

const FilesContext = React.createContext<FilesContextValue | null>(null)
const FilesActionsContext = React.createContext<FilesActionsValue | null>(null)
const FilesSidebarDataContext = React.createContext<FilesSidebarDataValue | null>(null)
const FilesTreeContext = React.createContext<FilesTreeValue | null>(null)
const FilesTagsContext = React.createContext<FilesTagsValue | null>(null)
const FilesMetadataFilesStoreContext = React.createContext<UnkeyedStoreApi<Readonly<Record<string, FileMetaRecord>>> | null>(null)
const FilesPaneLeftContext = React.createContext<PaneState | null>(null)
const FilesPaneRightContext = React.createContext<PaneState | null>(null)
const FilesLayoutContext = React.createContext<FilesLayoutValue | null>(null)
const FilesActiveLocationContext = React.createContext<FilesActiveLocationValue | null>(null)
const FilesSelectionContext = React.createContext<FilesSelectionValue | null>(null)
const FilesDialogsContext = React.createContext<FilesDialogsValue | null>(null)
const FileMetaStoreContext = React.createContext<KeyedStoreApi<FileMetaRecord | null> | null>(null)
const FileThumbRevStoreContext = React.createContext<KeyedStoreApi<string | undefined> | null>(null)
const FileEntryRevStoreContext = React.createContext<KeyedStoreApi<number> | null>(null)

export function useFiles(): FilesContextValue {
  const value = React.useContext(FilesContext)
  if (!value) throw new Error('useFiles must be used inside FilesProvider')
  return value
}

export function useFilesActions(): FilesActionsValue {
  const value = React.useContext(FilesActionsContext)
  if (!value) throw new Error('useFilesActions must be used inside FilesProvider')
  return value
}

export function useFilesSidebarData(): FilesSidebarDataValue {
  const value = React.useContext(FilesSidebarDataContext)
  if (!value) throw new Error('useFilesSidebarData must be used inside FilesProvider')
  return value
}

export function useFilesTree(): FilesTreeValue {
  const value = React.useContext(FilesTreeContext)
  if (!value) throw new Error('useFilesTree must be used inside FilesProvider')
  return value
}

export function useFilesTags(): FilesTagsValue {
  const value = React.useContext(FilesTagsContext)
  if (!value) throw new Error('useFilesTags must be used inside FilesProvider')
  return value
}

export function useFilesMetadataFiles(
  enabled: boolean,
): Readonly<Record<string, FileMetaRecord>> | undefined {
  const store = React.useContext(FilesMetadataFilesStoreContext)
  const subscribe = React.useCallback(
    (listener: () => void) => (enabled && store ? store.subscribe(listener) : () => {}),
    [enabled, store],
  )
  const getSnapshot = React.useCallback(
    () => (enabled && store ? store.get() : undefined),
    [enabled, store],
  )
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function useFilesPane(paneId: PaneId): PaneState {
  const left = React.useContext(FilesPaneLeftContext)
  const right = React.useContext(FilesPaneRightContext)
  const pane = paneId === 'left' ? left : right
  if (!pane) throw new Error('useFilesPane must be used inside FilesProvider')
  return pane
}

export function useFilesLayout(): FilesLayoutValue {
  const value = React.useContext(FilesLayoutContext)
  if (!value) throw new Error('useFilesLayout must be used inside FilesProvider')
  return value
}

export function useFilesActiveLocation(): FilesActiveLocationValue {
  const value = React.useContext(FilesActiveLocationContext)
  if (!value) throw new Error('useFilesActiveLocation must be used inside FilesProvider')
  return value
}

export function useFilesSelection(): FilesSelectionValue {
  const value = React.useContext(FilesSelectionContext)
  if (!value) throw new Error('useFilesSelection must be used inside FilesProvider')
  return value
}

export function useFilesDialogs(): FilesDialogsValue {
  const value = React.useContext(FilesDialogsContext)
  if (!value) throw new Error('useFilesDialogs must be used inside FilesProvider')
  return value
}

export function useFileMetaRecord(filePath: string | null | undefined): FileMetaRecord | null {
  const store = React.useContext(FileMetaStoreContext)
  const key = filePath ? toPathKey(filePath) : ''
  const subscribe = React.useCallback(
    (listener: () => void) => (store && key ? store.subscribe(key, listener) : () => {}),
    [store, key],
  )
  const getSnapshot = React.useCallback(
    () => (store && key ? store.get(key) : null),
    [store, key],
  )
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function useFileThumbRevision(filePath: string | null | undefined): string | undefined {
  const store = React.useContext(FileThumbRevStoreContext)
  const key = filePath ? toPathKey(filePath) : ''
  const subscribe = React.useCallback(
    (listener: () => void) => (store && key ? store.subscribe(key, listener) : () => {}),
    [store, key],
  )
  const getSnapshot = React.useCallback(
    () => (store && key ? store.get(key) : undefined),
    [store, key],
  )
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function useFileEntryRevision(filePath: string | null | undefined): number {
  const store = React.useContext(FileEntryRevStoreContext)
  const key = filePath ? toPathKey(filePath) : ''
  const subscribe = React.useCallback(
    (listener: () => void) => (store && key ? store.subscribe(key, listener) : () => {}),
    [store, key],
  )
  const getSnapshot = React.useCallback(
    () => (store && key ? store.get(key) : 0),
    [store, key],
  )
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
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

export interface FilesProviderProps extends FrameProviderProps {
  readonly getInteractions?: () => FolioInteractionsService | undefined
}

export function FilesProvider({
  children,
  getInteractions,
}: FilesProviderProps): React.ReactElement {
  const interactions = React.useMemo(() => getInteractions?.(), [getInteractions])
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

  const loadDirectory = React.useCallback(
    async (
      paneId: PaneId,
      targetPath: string,
      options: {
        pushHistory?: boolean
        historyIndex?: number
        overrideGroupBy?: GroupBy
        overrideShowHidden?: boolean
        silent?: boolean
      } = {},
    ) => {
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
      options: { pushHistory?: boolean; historyIndex?: number; silent?: boolean } = {},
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

  const actionsValue = React.useMemo<FilesActionsValue>(
    () => ({
      interactions,
      setFavoritesManagerOpen,
      setTagManagerOpen,
      setActivePane: setActivePaneId,
      toggleDualPane,
      closeSecondaryPane,
      navigatePane,
      navigateActivePane,
      openInOtherPane,
      openTagView,
      openTagViewActivePane,
      goBack,
      goForward,
      goUp,
      refreshPane,
      updatePane,
      setGroupBy,
      setShowHidden,
      selectEntry,
      toggleTreeNode,
      locateInTree,
      pinFolder,
      unpinFolder,
      revealInExplorer,
      openLightboxForEntry,
      setLightboxOpen,
      setLightboxIndex,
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
      interactions,
      toggleDualPane,
      closeSecondaryPane,
      navigatePane,
      navigateActivePane,
      openInOtherPane,
      openTagView,
      openTagViewActivePane,
      goBack,
      goForward,
      goUp,
      refreshPane,
      updatePane,
      setGroupBy,
      setShowHidden,
      selectEntry,
      toggleTreeNode,
      locateInTree,
      pinFolder,
      unpinFolder,
      revealInExplorer,
      openLightboxForEntry,
      setLightboxOpen,
      setLightboxIndex,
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

  const sidebarDataValue = React.useMemo<FilesSidebarDataValue>(
    () => ({ roots, rootsLoading, favorites }),
    [roots, rootsLoading, favorites],
  )

  const treeValue = React.useMemo<FilesTreeValue>(
    () => ({ treeChildren, treeExpanded, treeLoading }),
    [treeChildren, treeExpanded, treeLoading],
  )

  const tagsValue = React.useMemo<FilesTagsValue>(
    () => ({ tags: metadata.tags, tagCounts: metadata.tagCounts }),
    [metadata.tags, metadata.tagCounts],
  )

  const layoutValue = React.useMemo<FilesLayoutValue>(
    () => ({ activePaneId, dualPane }),
    [activePaneId, dualPane],
  )

  const activePane = panes[activePaneId]
  const activeLocationValue = React.useMemo<FilesActiveLocationValue>(
    () => ({
      activePaneId,
      mode: activePane.mode,
      path: activePane.path,
      activeTagId: activePane.activeTagId,
    }),
    [activePaneId, activePane.mode, activePane.path, activePane.activeTagId],
  )

  const selectionValue = React.useMemo<FilesSelectionValue>(
    () => ({ selectedEntry, selectedPaneId }),
    [selectedEntry, selectedPaneId],
  )

  const dialogsValue = React.useMemo<FilesDialogsValue>(
    () => ({ favoritesManagerOpen, tagManagerOpen, lightbox }),
    [favoritesManagerOpen, tagManagerOpen, lightbox],
  )

  const fullValue = React.useMemo<FilesContextValue>(
    () => ({
      ...actionsValue,
      roots,
      rootsLoading,
      favorites,
      metadata,
      panes,
      activePaneId,
      dualPane,
      selectedEntry,
      selectedPaneId,
      treeChildren,
      treeExpanded,
      treeLoading,
      lightbox,
      favoritesManagerOpen,
      tagManagerOpen,
    }),
    [
      actionsValue,
      roots,
      rootsLoading,
      favorites,
      metadata,
      panes,
      activePaneId,
      dualPane,
      selectedEntry,
      selectedPaneId,
      treeChildren,
      treeExpanded,
      treeLoading,
      lightbox,
      favoritesManagerOpen,
      tagManagerOpen,
    ],
  )

  return (
    <FileMetaStoreContext.Provider value={fileMetaStore}>
      <FileThumbRevStoreContext.Provider value={fileThumbRevStore}>
        <FileEntryRevStoreContext.Provider value={fileEntryRevStore}>
          <FilesActionsContext.Provider value={actionsValue}>
            <FilesSidebarDataContext.Provider value={sidebarDataValue}>
              <FilesTreeContext.Provider value={treeValue}>
                <FilesTagsContext.Provider value={tagsValue}>
                  <FilesMetadataFilesStoreContext.Provider value={metaFilesStore}>
                    <FilesPaneLeftContext.Provider value={panes.left}>
                      <FilesPaneRightContext.Provider value={panes.right}>
                        <FilesLayoutContext.Provider value={layoutValue}>
                          <FilesActiveLocationContext.Provider value={activeLocationValue}>
                            <FilesSelectionContext.Provider value={selectionValue}>
                              <FilesDialogsContext.Provider value={dialogsValue}>
                                <FilesContext.Provider value={fullValue}>
                                  {children}
                                </FilesContext.Provider>
                              </FilesDialogsContext.Provider>
                            </FilesSelectionContext.Provider>
                          </FilesActiveLocationContext.Provider>
                        </FilesLayoutContext.Provider>
                      </FilesPaneRightContext.Provider>
                    </FilesPaneLeftContext.Provider>
                  </FilesMetadataFilesStoreContext.Provider>
                </FilesTagsContext.Provider>
              </FilesTreeContext.Provider>
            </FilesSidebarDataContext.Provider>
          </FilesActionsContext.Provider>
        </FileEntryRevStoreContext.Provider>
      </FileThumbRevStoreContext.Provider>
    </FileMetaStoreContext.Provider>
  )
}
