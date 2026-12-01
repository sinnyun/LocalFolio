import type {
  ExportFormat,
  ExportResult,
  ExportedFileItem,
  MaterialDataScope,
  MaterialFieldCategory,
  MaterialFields,
  MaterialFileRef,
  MaterialFileState,
  MaterialOptionItem,
  MaterialPageSummary,
  MaterialProject,
  MaterialTemplateItem,
  MaterialsSettings,
  ProjectsState,
  VectorCraftStatus,
} from '@folio/base-contract/materials'

export type {
  ExportFormat,
  ExportResult,
  ExportedFileItem,
  MaterialDataScope,
  MaterialFieldCategory,
  MaterialFields,
  MaterialFileRef,
  MaterialFileState,
  MaterialOptionItem,
  MaterialPageSummary,
  MaterialProject,
  MaterialTemplateItem,
  MaterialsSettings,
  ProjectsState,
  VectorCraftStatus,
}

export type MaterialsViewLayer = 'pages' | 'editor' | 'data'

export interface CatalogResponse {
  readonly defaultOptions: readonly MaterialOptionItem[]
  readonly defaultTemplates: readonly MaterialTemplateItem[]
  readonly projectOptions: readonly MaterialOptionItem[]
  readonly projectTemplates: readonly MaterialTemplateItem[]
}

export function makePageKey(fileId: string, artboardIndex: number): string {
  return `${fileId}::${artboardIndex}`
}

export function formatSpecSummary(
  fields: Pick<MaterialFields, 'material' | 'craft' | 'size' | 'quantity' | 'note'>,
): string {
  return [fields.material, fields.craft, fields.size, fields.quantity, fields.note]
    .map(v => v.trim())
    .filter(Boolean)
    .join(' | ')
}

export function buildPreviewUrl(
  filePath: string,
  artboardIndex: number,
  ppi: number,
  cacheBust: number | string,
): string {
  const params = new URLSearchParams({
    path: filePath,
    artboard: String(artboardIndex),
    ppi: String(ppi),
    v: String(cacheBust),
  })
  return `/lf/materials/preview?${params.toString()}`
}
