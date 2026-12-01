export type {
  BatchRelocateResult,
  BoardDocument,
  BoardMeta,
  BoardSaveResult,
  CanvasCacheStats,
  CanvasDirEntry,
  CanvasDriveInfo,
  CanvasListDirResult,
  CanvasQuickFolder,
  CanvasRootsResult,
  LinkCheckEntry,
  LinkedImageInspectResult,
} from '@folio/base-contract/canvas'

export interface FolioLinkMeta {
  readonly folioLink: true
  readonly linkId: string
  readonly localPath: string
  readonly fileName: string
  readonly fileSize: number
  readonly mtimeMs: number
  readonly naturalWidth: number | null
  readonly naturalHeight: number | null
  readonly mime: string
  readonly relinkRev: number
}

export type LinkStatus = 'ok' | 'missing' | 'checking'

export interface BoardLinkedImageItem {
  readonly assetId: string
  readonly shapeIds: readonly string[]
  readonly meta: FolioLinkMeta
  readonly status: LinkStatus
  readonly rawMeta: Readonly<Record<string, unknown>>
}

export type PickerMode = 'insert' | 'relink' | 'relocate-folder'

export interface PickerRequest {
  readonly mode: PickerMode
  readonly targetAssetId?: string
  readonly targetFileName?: string
  readonly initialDir?: string
  readonly dropPoint?: { readonly x: number; readonly y: number }
}
