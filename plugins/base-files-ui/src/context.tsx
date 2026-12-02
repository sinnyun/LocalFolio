import * as React from 'react'
import type {
  FolioInteractionsService,
  FrameProviderProps,
} from '@folio/base-contract'
import { toPathKey } from './format.js'
import { useFilesData } from './hooks/use-files-data.js'
import { useFilesNavigation } from './hooks/use-files-navigation.js'
import { useFilesOps as useFilesOpsState, type FilesOpsValue } from './hooks/use-files-ops.js'
import { useFilesSync } from './hooks/use-files-sync.js'
import { useFilesState, type KeyedStoreApi, type UnkeyedStoreApi } from './state/files-state.js'
import type {
  FavoritesState,
  FileEntry,
  FileMetaRecord,
  GroupBy,
  PaneId,
  PaneState,
  RootsResult,
  SelectionMode,
  TagDef,
  TreeNodeInfo,
} from './types.js'

export interface FilesActionsValue {
  readonly interactions: FolioInteractionsService | undefined
  setFavoritesManagerOpen: (open: boolean) => void
  setTagManagerOpen: (open: boolean) => void
  setQuickFoldersManagerOpen: (open: boolean) => void
  setActivePane: (paneId: PaneId) => void
  toggleDualPane: () => void
  closeSecondaryPane: () => void
  navigatePane: (paneId: PaneId, path: string, options?: { pushHistory?: boolean; revealPath?: string }) => Promise<void>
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
  /** 弹出 Windows 原生 Shell 右键菜单（`x/y` 是物理屏幕坐标，`paths` 为多选目标）。 */
  showShellContextMenu: (input: {
    path: string
    paths?: readonly string[]
    x?: number
    y?: number
    background?: boolean
  }) => Promise<void>
  revealInExplorer: (targetPath: string) => Promise<void>
  /** 用系统 Quick Look 预览文件（图片与文档统一走这一条）。 */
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
  readonly selectedPaths: readonly string[]
}

export interface FilesDialogsValue {
  readonly favoritesManagerOpen: boolean
  readonly tagManagerOpen: boolean
  readonly quickFoldersManagerOpen: boolean
}

const FilesActionsContext = React.createContext<FilesActionsValue | null>(null)
const FilesOpsContext = React.createContext<FilesOpsValue | null>(null)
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

export function useFilesActions(): FilesActionsValue {
  const value = React.useContext(FilesActionsContext)
  if (!value) throw new Error('useFilesActions must be used inside FilesProvider')
  return value
}

export function useFilesOps(): FilesOpsValue {
  const value = React.useContext(FilesOpsContext)
  if (!value) throw new Error('useFilesOps must be used inside FilesProvider')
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

export interface FilesProviderProps extends FrameProviderProps {
  readonly getInteractions?: () => FolioInteractionsService | undefined
}

export function FilesProvider({
  children,
  getInteractions,
}: FilesProviderProps): React.ReactElement {
  const interactions = React.useMemo(() => getInteractions?.(), [getInteractions])
  const state = useFilesState()
  const navigation = useFilesNavigation(state)
  const data = useFilesData(state, navigation)
  const ops = useFilesOpsState(state, navigation)
  useFilesSync(state, navigation, data, interactions, ops)

  const {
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
    quickFoldersManagerOpen,
    metaFilesStore,
    fileMetaStore,
    fileThumbRevStore,
    fileEntryRevStore,
    setFavoritesManagerOpen,
    setTagManagerOpen,
    setQuickFoldersManagerOpen,
    setActivePaneId,
  } = state

  const {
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
    selectAll,
    selectPaths,
    clearSelection,
    toggleTreeNode,
    locateInTree,
  } = navigation

  const {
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
  } = data

  const actionsValue = React.useMemo<FilesActionsValue>(
    () => ({
      interactions,
      setFavoritesManagerOpen,
      setTagManagerOpen,
      setQuickFoldersManagerOpen,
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
      selectAll,
      selectPaths,
      clearSelection,
      toggleTreeNode,
      locateInTree,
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
      selectAll,
      selectPaths,
      clearSelection,
      toggleTreeNode,
      locateInTree,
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
    () => ({
      selectedEntry,
      selectedPaneId,
      selectedPaths: panes[selectedPaneId].selectedPaths,
    }),
    [selectedEntry, selectedPaneId, panes],
  )

  const dialogsValue = React.useMemo<FilesDialogsValue>(
    () => ({ favoritesManagerOpen, tagManagerOpen, quickFoldersManagerOpen }),
    [favoritesManagerOpen, tagManagerOpen, quickFoldersManagerOpen],
  )

  return (
    <FileMetaStoreContext.Provider value={fileMetaStore}>
      <FileThumbRevStoreContext.Provider value={fileThumbRevStore}>
        <FileEntryRevStoreContext.Provider value={fileEntryRevStore}>
          <FilesActionsContext.Provider value={actionsValue}>
            <FilesOpsContext.Provider value={ops}>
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
                                {children}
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
            </FilesOpsContext.Provider>
          </FilesActionsContext.Provider>
        </FileEntryRevStoreContext.Provider>
      </FileThumbRevStoreContext.Provider>
    </FileMetaStoreContext.Provider>
  )
}
