import { z } from 'zod'
import { MEDIA_CATEGORIES, type MediaCategory } from './media-formats.js'

/**
 * 项目库的数据形状（单一来源）。
 *
 * 与 `projects.ts` 的分工：`projects.ts` 是服务接口（`FolioProjectsHostService` /
 * `FolioProjectsUiService`），本文件是它们传输的数据结构。Host 与工作区界面都从这里
 * 取类型，不再各写一份；`plugins/workspace-projects-host/src/types.ts` 只是转发。
 */

export const FileCategorySchema = z.enum(MEDIA_CATEGORIES)
export type FileCategory = MediaCategory

export const ProjectFileEntrySchema = z.object({
  relPath: z.string(),
  folderRelPath: z.string(),
  name: z.string(),
  ext: z.string(),
  category: FileCategorySchema,
  mime: z.string(),
  thumbSupported: z.boolean(),
  size: z.number().nonnegative(),
  mtimeMs: z.number().nonnegative(),
  fingerprint: z.string(),
  thumbKey: z.string(),
})
export type ProjectFileEntry = z.infer<typeof ProjectFileEntrySchema>

export const ProjectFolderGroupSchema = z.object({
  relPath: z.string(),
  name: z.string(),
  depth: z.number().int().nonnegative(),
  fileCount: z.number().int().nonnegative(),
  totalBytes: z.number().nonnegative(),
  files: z.array(ProjectFileEntrySchema),
})
export type ProjectFolderGroup = z.infer<typeof ProjectFolderGroupSchema>

export const ProjectChangeSummarySchema = z.object({
  added: z.number().int().nonnegative(),
  modified: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
})
export type ProjectChangeSummary = z.infer<typeof ProjectChangeSummarySchema>

export const ProjectStatsSchema = z.object({
  fileCount: z.number().int().nonnegative(),
  folderCount: z.number().int().nonnegative(),
  totalBytes: z.number().nonnegative(),
  categories: z.record(z.string(), z.number().int().nonnegative()),
})
export type ProjectStats = z.infer<typeof ProjectStatsSchema>

export const AiExtractionOutputSchema = z.object({
  projectType: z.string().trim().min(1).max(40),
  tags: z.array(z.string().trim().min(1).max(24)).min(1).max(8),
  summary: z.string().trim().min(1).max(300),
  recommendedCoverRelPath: z.string().trim().nullable().optional(),
})
export type AiExtractionOutput = z.infer<typeof AiExtractionOutputSchema>

/**
 * AI 提示词覆盖设置（插件持久化形状）。
 *
 * `systemPrompt` 为空表示使用内置默认系统指令；`userPromptExtra` 追加在
 * 采样生成的项目内容之后，用来补充输出偏好，不会改变采样本身。
 */
export const AiPromptSettingsSchema = z.object({
  systemPrompt: z.string().nullable().default(null),
  userPromptExtra: z.string().nullable().default(null),
  updatedAt: z.number().nullable().default(null),
})
export type AiPromptSettings = z.infer<typeof AiPromptSettingsSchema>

/** 界面拿到的提示词配置：生效值 + 默认值 + 是否自定义。 */
export interface AiPromptConfig {
  readonly systemPrompt: string
  readonly defaultSystemPrompt: string
  readonly systemPromptCustom: boolean
  readonly userPromptExtra: string
  readonly updatedAt: number | null
}

export const ProjectAiTraceSchema = z.object({
  extractedAt: z.number(),
  provider: z.string(),
  model: z.string(),
  status: z.enum(['success', 'error']),
  error: z.string().nullable().default(null),
  systemPrompt: z.string(),
  userPrompt: z.string(),
  sampledFiles: z.array(z.string()).default([]),
  coverCandidates: z.array(z.string()).default([]),
  rawResponse: z.string(),
  parsedOutput: AiExtractionOutputSchema.nullable().default(null),
})
export type ProjectAiTrace = z.infer<typeof ProjectAiTraceSchema>

/**
 * 内容层：人工编辑与 AI 生成分开保存。
 *
 * 规则：
 * - AI 重新分析只替换 `ai` 层，永不覆盖 `manual` 层；
 * - 展示与索引读的是「投影值」（Host 侧 `layers.ts`），标签取两层并集、单值字段人工优先；
 * - `manifest.tags/summary/projectType` 保留为投影缓存，旧版本 UI 不必改就能继续工作。
 */
export const ProjectContentLayerSchema = z.object({
  tags: z.array(z.string()).default([]),
  summary: z.string().default(''),
  projectType: z.string().default(''),
  updatedAt: z.number().default(0),
})
export type ProjectContentLayer = z.infer<typeof ProjectContentLayerSchema>

export const ProjectAiLayerSchema = ProjectContentLayerSchema.extend({
  provider: z.string().default(''),
  model: z.string().default(''),
})
export type ProjectAiLayer = z.infer<typeof ProjectAiLayerSchema>

export const ProjectLayersSchema = z.object({
  manual: ProjectContentLayerSchema,
  ai: ProjectAiLayerSchema.nullable().default(null),
})
export type ProjectLayers = z.infer<typeof ProjectLayersSchema>

export type ProjectArchiveSourceDisposal = 'recycle' | 'keep' | 'delete'
export type ProjectArchiveLayout = 'single' | 'backup-chunk'
export type ProjectArchiveCompressionMethod = 'default' | 'm9' | 'm7'

export const ArchiveSourceDisposalSchema = z.enum(['recycle', 'keep', 'delete'])
export type ArchiveSourceDisposal = z.infer<typeof ArchiveSourceDisposalSchema>

export const ProjectArchiveExtractedFileSchema = z.object({
  relPath: z.string(),
  fingerprint: z.string(),
  originalFingerprint: z.string(),
  extractedAt: z.number(),
})
export type ProjectArchiveExtractedFile = z.infer<typeof ProjectArchiveExtractedFileSchema>

export const ProjectArchiveMetaSchema = z.object({
  mode: z.enum(['none', 'archived']),
  engine: z.string(),
  archiveFileName: z.string(),
  archiveLayout: z.enum(['single', 'backup-chunk']).optional(),
  chunkSizeGb: z.number().positive().nullable().optional(),
  volumeCount: z.number().int().positive().optional(),
  compressionMethod: z.enum(['default', 'm9', 'm7']).optional(),
  archiveBytes: z.number().nonnegative(),
  originalBytes: z.number().nonnegative(),
  archivedFileCount: z.number().int().nonnegative(),
  archivedAt: z.number(),
  verifiedAt: z.number().nullable().default(null),
  sourceDisposal: ArchiveSourceDisposalSchema,
  versions: z.number().int().positive().default(1),
  extractedFiles: z.array(ProjectArchiveExtractedFileSchema).default([]),
})
/** 落盘形状：schema 默认值已生效，字段齐全。 */
export type ProjectArchiveMeta = z.infer<typeof ProjectArchiveMetaSchema>
/** 传入形状：可省字段由 schema 默认值补齐。服务接口接受这种形状。 */
export type ProjectArchiveMetaInfo = z.input<typeof ProjectArchiveMetaSchema>

export const ProjectManifestSchema = z.object({
  version: z.literal(1),
  projectId: z.string(),
  name: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  lastScannedAt: z.number(),
  coverRelPath: z.string().nullable(),
  coverThumbFile: z.string().nullable(),
  summary: z.string(),
  projectType: z.string(),
  tags: z.array(z.string()),
  aiExtractedAt: z.number().nullable(),
  aiLastTrace: ProjectAiTraceSchema.nullable().default(null),
  /** 人工层与 AI 层。缺失表示旧版清单：此时扁平字段整体视为人工内容。 */
  layers: ProjectLayersSchema.optional(),
  archive: ProjectArchiveMetaSchema.nullable().default(null),
  projectCanvas: z.object({
    path: z.literal('project-canvas.json'),
    version: z.literal(1),
  }).optional(),
  stats: ProjectStatsSchema,
  fingerprintDigest: z.string(),
  groups: z.array(ProjectFolderGroupSchema),
})
export type ProjectManifest = z.infer<typeof ProjectManifestSchema>

export const LibraryRootSchema = z.object({
  id: z.string(),
  name: z.string(),
  rootPath: z.string(),
  addedAt: z.number(),
  lastScannedAt: z.number().nullable(),
  projectCount: z.number().int().nonnegative(),
})
export type LibraryRoot = z.infer<typeof LibraryRootSchema>

export const ProjectSummarySchema = z.object({
  id: z.string(),
  libraryId: z.string(),
  name: z.string(),
  path: z.string(),
  coverRelPath: z.string().nullable(),
  coverFingerprint: z.string().nullable(),
  coverThumbKey: z.string().nullable(),
  tags: z.array(z.string()),
  summary: z.string(),
  projectType: z.string(),
  fileCount: z.number().int().nonnegative(),
  folderCount: z.number().int().nonnegative(),
  totalBytes: z.number().nonnegative(),
  lastScannedAt: z.number(),
  aiExtractedAt: z.number().nullable().default(null),
  hasChanges: z.boolean(),
  changeSummary: ProjectChangeSummarySchema,
  missing: z.boolean(),
  metaWritable: z.boolean(),
  archived: z.boolean().default(false),
  archiveBytes: z.number().nonnegative().nullable().default(null),
  archiveFileName: z.string().nullable().default(null),
  extractedUnmodified: z.number().int().nonnegative().default(0),
})
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>

export const LibraryIndexSchema = z.object({
  version: z.literal(1),
  libraries: z.array(LibraryRootSchema),
  projects: z.array(ProjectSummarySchema),
})
export type LibraryIndex = z.infer<typeof LibraryIndexSchema>

export interface AiModelOption {
  readonly provider: string
  readonly model: string
  readonly name: string
}

export interface AiStatusResult {
  readonly available: boolean
  readonly defaultRoute: { readonly provider: string; readonly model: string } | null
  readonly models: readonly AiModelOption[]
  readonly reason?: string
}

/** AI 采样预览里的项目摘要（采样快照，不是持久化数据）。 */
export interface ProjectSampleSummary {
  readonly projectName: string
  readonly fileCount: number
  readonly folderCount: number
  readonly totalBytes: number
  readonly categories: Readonly<Record<string, number>>
  readonly topExtensions: readonly { readonly ext: string; readonly count: number }[]
  readonly treeLines: readonly string[]
  readonly textSnippets: readonly { readonly relPath: string; readonly content: string }[]
  readonly coverCandidates: readonly string[]
}

export interface ProjectAiSamplePreview {
  readonly sample: ProjectSampleSummary
  readonly systemPrompt: string
  readonly userPrompt: string
}

export interface ProjectDetailResult {
  readonly summary: ProjectSummary
  readonly manifest: ProjectManifest
}

export interface ProjectCheckResult {
  readonly projectId: string
  readonly hasChanges: boolean
  readonly changeSummary: ProjectChangeSummary
  readonly missing: boolean
  readonly extractedUnmodified?: number
}
