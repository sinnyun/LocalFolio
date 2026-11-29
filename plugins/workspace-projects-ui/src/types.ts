/**
 * 工作区界面的类型入口。
 *
 * 项目库的数据形状（清单、摘要、索引、AI 分层、归档元信息…）统一由
 * `@folio/base-contract` 的 `project-schema.ts` 提供，Host 与界面共用同一份定义。
 * 这里只保留「界面独有的视图状态」类型，不再抄写数据形状。
 */
export type {
  AiExtractionOutput,
  AiModelOption,
  AiPromptConfig,
  AiStatusResult,
  FileCategory,
  LibraryIndex,
  LibraryRoot,
  ProjectAiLayer,
  ProjectAiSamplePreview,
  ProjectAiTrace,
  ProjectArchiveMeta,
  ProjectChangeSummary,
  ProjectCheckResult,
  ProjectContentLayer,
  ProjectDetailResult,
  ProjectFileEntry,
  ProjectFolderGroup,
  ProjectLayers,
  ProjectManifest,
  ProjectSampleSummary,
  ProjectStats,
  ProjectSummary,
  TaskSnapshot,
} from '@folio/base-contract'

import type { FileCategory } from '@folio/base-contract'

export type CardZoom = 'sm' | 'md' | 'lg'
export type SortMode = 'name' | 'size' | 'mtime'
export type CategoryFilter = 'all' | FileCategory

export type FileViewMode = 'grid' | 'waterfall' | 'equal' | 'list'
export type FileGroupBy = 'none' | 'time' | 'type' | 'name' | 'folder'
export type FileSortKey = 'name' | 'mtime' | 'size' | 'type'
export type SortDir = 'asc' | 'desc'
