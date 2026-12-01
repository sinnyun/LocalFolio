import { z } from 'zod'
import type * as React from 'react'
import type { MaterialDataScope, MaterialFieldCategory, MaterialFields, MaterialOptionItem, MaterialTemplateItem } from './materials.js'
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


export interface MaterialCatalogData {
  readonly defaultOptions: readonly MaterialOptionItem[]
  readonly defaultTemplates: readonly MaterialTemplateItem[]
  readonly projectOptions: readonly MaterialOptionItem[]
  readonly projectTemplates: readonly MaterialTemplateItem[]
}
export interface MaterialOptionInput {
  readonly scope: MaterialDataScope
  readonly projectId?: string
  readonly id?: string
  readonly category: MaterialFieldCategory
  readonly value: string
  readonly label?: string
  readonly description?: string
  readonly sortOrder?: number
}
export interface MaterialTemplateInput extends Partial<Omit<MaterialFields, 'projectNameOverride'>> {
  readonly scope: MaterialDataScope
  readonly projectId?: string
  readonly id?: string
  readonly name: string
  readonly sortOrder?: number
}
export interface MaterialCatalogSession {
  getCatalog(projectId?: string | null): Promise<MaterialCatalogData>
  upsertOption(input: MaterialOptionInput): Promise<void>
  deleteOptions(input: {scope: MaterialDataScope; projectId?: string; ids: readonly string[]}): Promise<void>
  copyOption(input: {id: string; fromScope: MaterialDataScope; toScope: MaterialDataScope; projectId: string}): Promise<void>
  upsertTemplate(input: MaterialTemplateInput): Promise<void>
  deleteTemplates(input: {scope: MaterialDataScope; projectId?: string; ids: readonly string[]}): Promise<void>
  copyTemplate(input: {id: string; fromScope: MaterialDataScope; toScope: MaterialDataScope; projectId: string}): Promise<void>
  resetDefaults(): Promise<void>
  removeProject(projectId: string): Promise<void>
}
export interface FolioMaterialCatalogService {
  forWorkspace(workspaceId: string): MaterialCatalogSession
}
export interface MaterialCatalogBinding {
  readonly activeProject: {readonly id: string; readonly name: string} | null
  readonly catalog: MaterialCatalogData
  readonly dataScopeDefault: MaterialDataScope
  readonly onBack: () => void
  readonly templateAction?: { readonly label: string; readonly enabled: boolean; readonly run: (template: MaterialTemplateItem) => Promise<void> }
  upsertOption(input: MaterialOptionInput): Promise<void>
  deleteOptions(scope: MaterialDataScope, ids: readonly string[]): Promise<void>
  copyOption(id: string, fromScope: MaterialDataScope, toScope: MaterialDataScope): Promise<void>
  upsertTemplate(input: MaterialTemplateInput): Promise<void>
  deleteTemplates(scope: MaterialDataScope, ids: readonly string[]): Promise<void>
  copyTemplate(id: string, fromScope: MaterialDataScope, toScope: MaterialDataScope): Promise<void>
  resetCatalogDefaults(): Promise<void>
}
export interface MaterialFormProps {
  readonly fields: MaterialFields
  readonly catalog: MaterialCatalogData
  readonly projectName?: string
  readonly onChange: (fields: MaterialFields) => void
  readonly onCommit?: (fields: MaterialFields) => void
  readonly onSaveOption?: (category: MaterialFieldCategory, value: string) => Promise<void>
}
export interface FolioMaterialFormsService {
  readonly DataManager: React.ComponentType<{readonly binding: MaterialCatalogBinding}>
  readonly Form: React.ComponentType<MaterialFormProps>
}
export function formatMaterialSpec(fields: Pick<MaterialFields,'material'|'craft'|'size'|'quantity'|'note'>): string {
  return [fields.material, fields.craft, fields.size, fields.quantity, fields.note].map(v=>v.trim()).filter(Boolean).join(' | ')
}
