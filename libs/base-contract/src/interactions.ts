export interface FolioContextMenuPoint {
  readonly x: number
  readonly y: number
}

export interface FolioContextMenuTarget {
  readonly kind: string
  readonly value: Readonly<Record<string, unknown>>
}

export interface FolioContextMenuAction {
  readonly id: string
  readonly label: string
  readonly disabled?: boolean
  readonly danger?: boolean
  readonly separatorBefore?: boolean
  readonly children?: readonly FolioContextMenuAction[]
  readonly failureLabel?: string
  readonly run?: () => void | Promise<void>
}

export interface FolioContextMenuContribution {
  readonly id: string
  readonly target: string
  readonly order: number
  resolve(
    value: Readonly<Record<string, unknown>>,
    signal: AbortSignal,
  ): readonly FolioContextMenuAction[] | Promise<readonly FolioContextMenuAction[]>
}

export type FolioFileDragSource =
  | {
      readonly kind: 'url'
      readonly url: string
      readonly name: string
      readonly mediaType?: string
    }
  | {
      readonly kind: 'blob'
      readonly blob: Blob
      readonly name: string
      readonly mediaType?: string
    }

export interface FolioFileDragPayload {
  readonly paths: readonly string[]
  readonly sourceWorkspace?: string
}

export interface FolioFileDragSession {
  /** 文件载荷是否已就绪；为 true 时起拖带出去的是真实文件。 */
  readonly ready: boolean
  prepare(): void
  /**
   * Replaces the cross-workspace payload written on the next `start()`.
   *
   * Archive-only entries learn their extracted path after preparation begins, so
   * the payload has to be updated without re-creating the session.
   */
  setFallbackPayload(payload?: FolioFileDragPayload): void
  /**
   * Start dragging. Returns `true` for browser drag, or `false` when the drag
   * was taken over (Desktop native drag) or had to be cancelled because no file
   * payload was ready yet (caller must call `event.preventDefault()`).
   */
  start(transfer: DataTransfer, source: HTMLElement): boolean
  release(): void
  dispose(): void
}

export interface FolioFileTransferSource {
  readonly url: string
  readonly name?: string
  readonly mediaType?: string
}

/**
 * Client Cordis service (`ctx.folioInteractions`) provided by `@folio/bridge-dsh-interactions-ui`.
 * Bridges DSH native `contextMenus`, `fileDrag`, and `fileActions` with clean fallbacks.
 */
export interface FolioInteractionsService {
  hasNativeContextMenu(): boolean
  hasNativeFileDrag(): boolean
  canSaveAs(): boolean
  registerContextMenu(contribution: FolioContextMenuContribution): () => void
  openContextMenu(target: FolioContextMenuTarget, point: FolioContextMenuPoint): void
  closeContextMenu(): void
  notify(text: string, success?: boolean): void
  createFileDragSession(
    source: FolioFileDragSource,
    fallbackPayload?: FolioFileDragPayload,
  ): FolioFileDragSession
  readDroppedFile(transfer: DataTransfer): File | undefined
  copyImage(source: FolioFileTransferSource): Promise<void>
  saveFile(source: FolioFileTransferSource, mode?: 'download' | 'saveAs'): Promise<void>
}
