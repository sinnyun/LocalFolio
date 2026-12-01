import { z } from 'zod'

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
} from '@folio/base-contract/materials'

export const A3_LANDSCAPE_WIDTH_PT = 1190.5511811023623
export const A3_LANDSCAPE_HEIGHT_PT = 841.8897637795276
export const ARTBOARD_SPACING_PT = 20
export const DEFAULT_CONTROL_PORT = 7979
export const HEADER_LAYER_NAME = 'LF Material Header'
export const LEGACY_HEADER_LAYER_NAME = 'WorkCrate header'

export const MaterialFieldsSchema = z.object({
  title: z.string().default(''),
  showProjectName: z.boolean().default(false),
  projectNameOverride: z.string().default(''),
  material: z.string().default(''),
  craft: z.string().default(''),
  size: z.string().default(''),
  quantity: z.string().default(''),
  note: z.string().default(''),
})

export const MaterialFieldCategorySchema = z.enum([
  'title',
  'material',
  'craft',
  'size',
  'quantity',
  'note',
])

export const MaterialDataScopeSchema = z.enum(['default', 'project'])

export const MaterialOptionItemSchema = z.object({
  id: z.string().min(1),
  category: MaterialFieldCategorySchema,
  label: z.string().min(1),
  value: z.string().min(1),
  description: z.string().default(''),
  sortOrder: z.number().int().default(0),
  createdAt: z.number(),
  updatedAt: z.number(),
})

export const MaterialTemplateItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  title: z.string().default(''),
  material: z.string().default(''),
  craft: z.string().default(''),
  size: z.string().default(''),
  quantity: z.string().default(''),
  note: z.string().default(''),
  showProjectName: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
  createdAt: z.number(),
  updatedAt: z.number(),
})

export const ProjectCatalogBucketSchema = z.object({
  options: z.array(MaterialOptionItemSchema).default([]),
  templates: z.array(MaterialTemplateItemSchema).default([]),
})

export type ProjectCatalogBucket = z.infer<typeof ProjectCatalogBucketSchema>

export const CatalogStateSchema = z.object({
  version: z.literal(1).default(1),
  defaultOptions: z.array(MaterialOptionItemSchema).default([]),
  defaultTemplates: z.array(MaterialTemplateItemSchema).default([]),
  projectData: z
    .record(z.string(), ProjectCatalogBucketSchema)
    .default((): Record<string, z.infer<typeof ProjectCatalogBucketSchema>> => ({})),
})

export type CatalogState = z.infer<typeof CatalogStateSchema>

export const MaterialFileRefSchema = z.object({
  id: z.string().min(1),
  path: z.string().min(1),
  name: z.string().min(1),
  addedAt: z.number(),
})

export const MaterialProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(''),
  files: z.array(MaterialFileRefSchema).default([]),
  createdAt: z.number(),
  updatedAt: z.number(),
})

export const ProjectsStateSchema = z.object({
  version: z.literal(1).default(1),
  activeProjectId: z.string().nullable().default(null),
  projects: z.array(MaterialProjectSchema).default([]),
})

export const PageSidecarEntrySchema = z.object({
  artboardKey: z.string().min(1),
  fields: MaterialFieldsSchema,
  lastRenderedSpecText: z.string().default(''),
  lastRenderedTitle: z.string().default(''),
  updatedAt: z.number(),
})

export type PageSidecarEntry = z.infer<typeof PageSidecarEntrySchema>

export const PageMetaStateSchema = z.object({
  version: z.literal(1).default(1),
  files: z
    .record(z.string(), z.record(z.string(), PageSidecarEntrySchema))
    .default((): Record<string, Record<string, z.infer<typeof PageSidecarEntrySchema>>> => ({})),
})

export type PageMetaState = z.infer<typeof PageMetaStateSchema>

export const MaterialsSettingsSchema = z.object({
  version: z.literal(1).default(1),
  cliPath: z.string().default(''),
  appPath: z.string().default(''),
  controlPort: z.number().int().min(1024).max(65535).default(DEFAULT_CONTROL_PORT),
  autoWatchFiles: z.boolean().default(true),
  autoPollLiveControl: z.boolean().default(true),
  defaultExportDir: z.string().default(''),
})

export const ExportSelectionItemSchema = z.object({
  fileId: z.string().min(1),
  artboardIndex: z.number().int().min(0),
})

export const ExportRequestSchema = z.object({
  projectId: z.string().min(1),
  items: z.array(ExportSelectionItemSchema).min(1),
  format: z.enum(['png', 'jpg', 'webp', 'svg', 'pdf-merged', 'pdf-separate']),
  outputDir: z.string().min(1),
  ppi: z.number().int().min(36).max(600).default(150),
  mergedPdfFileName: z.string().default(''),
  revealAfterExport: z.boolean().default(true),
})

export type ExportRequest = z.infer<typeof ExportRequestSchema>

export interface VectorCraftSymbolicCommand {
  readonly command: string
  readonly params: Record<string, unknown>
  readonly captureAs?: string
}
