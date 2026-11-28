import * as React from 'react'
import type {
  CanvasLinkSourceProvider,
  FolioCanvasService,
} from '@folio/base-contract'
import type { Editor, JsonObject, TLAsset } from 'tldraw'
import { useCanvasDocument } from './hooks/use-canvas-document.js'
import { useCanvasLinks } from './hooks/use-canvas-links.js'
import { useCanvasState, type SaveStatus } from './state/canvas-state.js'
import type {
  BoardDocument,
  BoardLinkedImageItem,
  BoardMeta,
  CanvasCacheStats,
  LinkStatus,
  PickerMode,
  PickerRequest,
} from './types.js'

export interface CanvasContextValue {
  readonly boards: readonly BoardMeta[]
  readonly boardsLoading: boolean
  readonly boardsError: string | null
  readonly activeBoardId: string
  readonly activeBoard: BoardMeta | null
  readonly activeDoc: BoardDocument | null
  readonly docLoading: boolean
  readonly saveStatus: SaveStatus
  readonly linkedImages: readonly BoardLinkedImageItem[]
  readonly linkSources: readonly CanvasLinkSourceProvider[]
  readonly brokenCount: number
  readonly relinkPanelOpen: boolean
  readonly relinkFilter: 'all' | 'missing'
  readonly selectedBrokenAssetId: string | null
  readonly pickerRequest: PickerRequest | null
  readonly cacheStats: CanvasCacheStats | null
  readonly CanvasStageComponent?: React.ComponentType
  setRelinkPanelOpen(open: boolean): void
  setRelinkFilter(filter: 'all' | 'missing'): void
  setSelectedBrokenAssetId(assetId: string | null): void
  openPicker(request: PickerRequest): void
  closePicker(): void
  refreshBoards(): Promise<void>
  selectBoard(id: string): Promise<void>
  createBoard(title?: string): Promise<BoardMeta | null>
  renameBoard(id: string, title: string): Promise<void>
  duplicateBoard(id: string): Promise<void>
  deleteBoard(id: string): Promise<void>
  attachEditor(editor: Editor | null): void
  syncLinkedImagesFromEditor(): void
  scheduleSave(): void
  saveNow(): Promise<void>
  checkAllLinks(): Promise<void>
  getLinkStatus(linkId: string): LinkStatus
  markLinkMissingByPath(localPath: string): void
  insertLinkedImages(
    paths: readonly string[],
    dropPoint?: { readonly x: number; readonly y: number },
  ): Promise<boolean>
  canHandleExternalText(text: string): boolean
  insertFromExternalText(
    text: string,
    dropPoint?: { readonly x: number; readonly y: number },
  ): Promise<boolean>
  pickAndInsertImages(dropPoint?: { readonly x: number; readonly y: number }): Promise<void>
  relinkAsset(assetId: string, newLocalPath: string): Promise<boolean>
  pickAndRelinkImage(assetId: string): Promise<void>
  batchRelocateFromFolder(folderPath: string): Promise<number>
  pickAndBatchRelocate(): Promise<void>
  focusLinkedImage(assetId: string): void
  revealLinkedImage(localPath: string): Promise<void>
  refreshCacheStats(): Promise<void>
  clearLodCache(): Promise<void>
  linkElectronDroppedFile(
    asset: TLAsset,
    localPath: string,
  ): Promise<{ readonly src: string; readonly meta: JsonObject }>
  importWebFile(file: File): Promise<{ readonly src: string; readonly meta: JsonObject }>
  importDroppedFiles(
    files: readonly File[],
    dropPoint?: { readonly x: number; readonly y: number },
  ): Promise<void>
  handleBlockedWebUpload(file: File): void
}

const CanvasContext = React.createContext<CanvasContextValue | null>(null)

export function useCanvas(): CanvasContextValue {
  const ctx = React.useContext(CanvasContext)
  if (!ctx) throw new Error('useCanvas 必须在 CanvasProvider 内使用')
  return ctx
}

export interface CanvasProviderProps {
  readonly children: React.ReactNode
  readonly CanvasStageComponent?: React.ComponentType
  readonly canvasService?: FolioCanvasService
}

export function CanvasProvider({
  children,
  CanvasStageComponent,
  canvasService,
}: CanvasProviderProps): React.ReactElement {
  const { view, runtime } = useCanvasState(canvasService)
  const document = useCanvasDocument(runtime)
  const canvasLinks = useCanvasLinks(runtime, document)

  const {
    boards,
    boardsLoading,
    boardsError,
    activeBoardId,
    activeBoard,
    activeDoc,
    docLoading,
    saveStatus,
    linkedImages,
    linkSources,
    brokenCount,
    relinkPanelOpen,
    relinkFilter,
    selectedBrokenAssetId,
    pickerRequest,
    cacheStats,
    setRelinkPanelOpen,
    setRelinkFilter,
    setSelectedBrokenAssetId,
  } = view
  const { setPickerRequest, saveTimerRef, dirtyRef } = runtime
  const {
    attachEditor,
    syncLinkedImagesFromEditor,
    scheduleSave,
    saveNow,
    refreshBoards,
    selectBoard,
    createBoard,
    renameBoard,
    duplicateBoard,
    deleteBoard,
  } = document
  const {
    checkAllLinks,
    getLinkStatus,
    markLinkMissingByPath,
    insertLinkedImages,
    canHandleExternalText,
    insertFromExternalText,
    pickAndInsertImages,
    relinkAsset,
    pickAndRelinkImage,
    batchRelocateFromFolder,
    pickAndBatchRelocate,
    focusLinkedImage,
    revealLinkedImage,
    refreshCacheStats,
    clearLodCache,
    linkElectronDroppedFile,
    importWebFile,
    importDroppedFiles,
    handleBlockedWebUpload,
  } = canvasLinks

  React.useEffect(() => {
    void refreshBoards()
    void refreshCacheStats()
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      if (dirtyRef.current) {
        void saveNow()
      }
    }
  }, [dirtyRef, refreshBoards, refreshCacheStats, saveNow, saveTimerRef])

  const value: CanvasContextValue = React.useMemo(
    () => ({
      boards,
      boardsLoading,
      boardsError,
      activeBoardId,
      activeBoard,
      activeDoc,
      docLoading,
      saveStatus,
      linkedImages,
      linkSources,
      brokenCount,
      relinkPanelOpen,
      relinkFilter,
      selectedBrokenAssetId,
      pickerRequest,
      cacheStats,
      CanvasStageComponent,
      setRelinkPanelOpen,
      setRelinkFilter,
      setSelectedBrokenAssetId,
      openPicker: req => setPickerRequest(req),
      closePicker: () => setPickerRequest(null),
      refreshBoards,
      selectBoard,
      createBoard,
      renameBoard,
      duplicateBoard,
      deleteBoard,
      attachEditor,
      syncLinkedImagesFromEditor,
      scheduleSave,
      saveNow,
      checkAllLinks,
      getLinkStatus,
      markLinkMissingByPath,
      insertLinkedImages,
      canHandleExternalText,
      insertFromExternalText,
      pickAndInsertImages,
      relinkAsset,
      pickAndRelinkImage,
      batchRelocateFromFolder,
      pickAndBatchRelocate,
      focusLinkedImage,
      revealLinkedImage,
      refreshCacheStats,
      clearLodCache,
      linkElectronDroppedFile,
      importWebFile,
      importDroppedFiles,
      handleBlockedWebUpload,
    }),
    [
      boards,
      boardsLoading,
      boardsError,
      activeBoardId,
      activeBoard,
      activeDoc,
      docLoading,
      saveStatus,
      linkedImages,
      linkSources,
      brokenCount,
      relinkPanelOpen,
      relinkFilter,
      selectedBrokenAssetId,
      pickerRequest,
      cacheStats,
      CanvasStageComponent,
      setRelinkPanelOpen,
      setRelinkFilter,
      setSelectedBrokenAssetId,
      setPickerRequest,
      refreshBoards,
      selectBoard,
      createBoard,
      renameBoard,
      duplicateBoard,
      deleteBoard,
      attachEditor,
      syncLinkedImagesFromEditor,
      scheduleSave,
      saveNow,
      checkAllLinks,
      getLinkStatus,
      markLinkMissingByPath,
      insertLinkedImages,
      canHandleExternalText,
      insertFromExternalText,
      pickAndInsertImages,
      relinkAsset,
      pickAndRelinkImage,
      batchRelocateFromFolder,
      pickAndBatchRelocate,
      focusLinkedImage,
      revealLinkedImage,
      refreshCacheStats,
      clearLodCache,
      linkElectronDroppedFile,
      importWebFile,
      importDroppedFiles,
      handleBlockedWebUpload,
    ],
  )

  return <CanvasContext.Provider value={value}>{children}</CanvasContext.Provider>
}

export type { SaveStatus, PickerMode }
