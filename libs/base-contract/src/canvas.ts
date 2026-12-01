import type * as React from 'react'

export interface CanvasLinkResolveResult {
  readonly localPath: string
  readonly meta?: Readonly<Record<string, unknown>>
}

export interface CanvasLinkedItemInfo {
  readonly assetId: string
  readonly shapeIds: readonly string[]
  readonly linkId: string
  readonly localPath: string
  readonly fileName: string
  readonly fileSize: number
  readonly mtimeMs: number
  readonly naturalWidth: number | null
  readonly naturalHeight: number | null
  readonly mime: string
  readonly relinkRev: number
  readonly status: 'ok' | 'missing' | 'checking'
  readonly rawMeta: Readonly<Record<string, unknown>>
}

export interface CanvasLinkSourceProvider {
  readonly id: string
  readonly order?: number
  readonly ownedMetaKeys?: readonly string[]
  resolveLocalPaths?(
    localPaths: readonly string[],
  ): Promise<readonly (CanvasLinkResolveResult | null)[]>
  canHandleExternalText?(text: string): boolean
  resolveExternalText?(text: string): Promise<readonly CanvasLinkResolveResult[] | null>
  renderLinkedItemDetails?(item: CanvasLinkedItemInfo): React.ReactNode
  renderLinkedItemActions?(item: CanvasLinkedItemInfo): React.ReactNode
  renderPanelExtra?(items: readonly CanvasLinkedItemInfo[]): React.ReactNode
}

export interface FolioCanvasService {
  registerLinkSource(provider: CanvasLinkSourceProvider): () => void
  listLinkSources(): readonly CanvasLinkSourceProvider[]
  subscribe(listener: () => void): () => void
}

export interface BoardMeta {
  readonly id: string
  readonly title: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly imageCount: number
  readonly brokenCount: number
}

export interface BoardDocument {
  readonly version: 1
  readonly id: string
  readonly snapshot: Record<string, unknown>
  readonly updatedAt: number
}

export interface BoardSaveResult {
  readonly meta: BoardMeta
  readonly updatedAt: number
  readonly strippedInlineCount: number
}

export interface LinkedImageInspectResult {
  readonly path: string
  readonly exists: boolean
  readonly fileName: string
  readonly ext: string
  readonly mime: string
  readonly size: number
  readonly mtimeMs: number
  readonly naturalWidth: number | null
  readonly naturalHeight: number | null
  readonly isImage: boolean
}

export interface LinkCheckEntry {
  readonly path: string
  readonly exists: boolean
  readonly size: number | null
  readonly mtimeMs: number | null
}

export interface MissingLinkQueryItem {
  readonly linkId: string
  readonly fileName: string
  readonly expectedSize?: number
}

export interface BatchRelocateMatch {
  readonly linkId: string
  readonly inspected: LinkedImageInspectResult
}

export interface BatchRelocateResult {
  readonly folderPath: string
  readonly scannedFiles: number
  readonly matches: readonly BatchRelocateMatch[]
}

export interface CanvasQuickFolder {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly kind: 'home' | 'desktop' | 'documents' | 'downloads' | 'pictures'
}

export interface CanvasDriveInfo {
  readonly name: string
  readonly path: string
}

export interface CanvasRootsResult {
  readonly homePath: string
  readonly platform: string
  readonly quickFolders: readonly CanvasQuickFolder[]
  readonly drives: readonly CanvasDriveInfo[]
}

export interface CanvasDirEntry {
  readonly name: string
  readonly path: string
  readonly isDir: boolean
  readonly ext: string
  readonly mime: string
  readonly size: number
  readonly mtimeMs: number
}

export interface CanvasListDirResult {
  readonly path: string
  readonly parentPath: string | null
  readonly entries: readonly CanvasDirEntry[]
  readonly truncated: boolean
}

export interface CanvasCacheStats {
  readonly fileCount: number
  readonly totalBytes: number
  readonly maxBytes: number
  readonly maxFiles: number
  readonly tiers: readonly number[]
}
