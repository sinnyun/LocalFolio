import { z } from 'zod'

export const FileCategorySchema = z.enum([
  'folder',
  'image',
  'video',
  'audio',
  'document',
  'code',
  'archive',
  'other',
])
export type FileCategory = z.infer<typeof FileCategorySchema>

export interface FileEntry {
  readonly name: string
  readonly path: string
  readonly ext: string
  readonly isDir: boolean
  readonly isSymlink: boolean
  readonly isHidden: boolean
  readonly size: number
  readonly mtimeMs: number
  readonly ctimeMs: number
  readonly category: FileCategory
  readonly mime: string
  readonly thumbSupported: boolean
  /** 条目所属的项目库项目；只在浏览项目目录时出现。 */
  readonly projectId?: string
  /** 相对项目根的 posix 路径（`a/b.png`）。 */
  readonly projectRelPath?: string
  /** 项目清单里记录的缩略图键，归档内条目靠它取项目侧缓存缩略图。 */
  readonly projectThumbKey?: string
  /** true 表示磁盘上没有实体，只能从归档包里按需提取。 */
  readonly archiveOnly?: boolean
}

/** 当前目录落在哪个项目库项目里；界面据此切换成项目浏览语义。 */
export interface ProjectFolderContext {
  readonly id: string
  readonly name: string
  readonly archived: boolean
  readonly archiveFileName: string | null
}

export interface DriveInfo {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly label: string
  readonly kind: 'fixed' | 'removable' | 'network' | 'root'
  readonly totalBytes: number
  readonly freeBytes: number
  readonly usedBytes: number
}

export interface QuickFolder {
  readonly id: string
  readonly name: string
  readonly path: string
  readonly kind: 'home' | 'desktop' | 'documents' | 'downloads' | 'pictures' | 'videos' | 'music' | 'pinned'
  readonly pinned: boolean
}

export interface BreadcrumbItem {
  readonly name: string
  readonly path: string
}

export interface DirChildGroup {
  readonly folderName: string
  readonly folderPath: string
  readonly entries: readonly FileEntry[]
  readonly totalChildren: number
  readonly truncated: boolean
}

export interface ListDirectoryResult {
  readonly path: string
  readonly parentPath: string | null
  readonly breadcrumbs: readonly BreadcrumbItem[]
  readonly entries: readonly FileEntry[]
  readonly childGroups: readonly DirChildGroup[]
  readonly partial?: boolean
  readonly totalEntries: number
  readonly truncated: boolean
  /** 目录本身只存在于归档清单里（磁盘上没有这个文件夹）。 */
  readonly archiveOnly: boolean
  /** 当前目录属于某个项目库项目时给出，界面用于展示「项目内 / 已归档」状态。 */
  readonly project?: ProjectFolderContext | null
}

export interface TreeNodeInfo {
  readonly name: string
  readonly path: string
  readonly hasSubdirs: boolean
}

export interface ImageDimensions {
  readonly width: number
  readonly height: number
}

export interface FileInspectResult {
  readonly entry: FileEntry
  readonly resolvedPath: string
  readonly parentPath: string | null
  readonly readonly: boolean
  readonly childCount: number | null
  readonly folderChildCount: number | null
  readonly fileChildCount: number | null
  readonly imageDimensions: ImageDimensions | null
  readonly textPreview: string | null
  readonly textTruncated: boolean
  readonly mediaUrl: string | null
  readonly thumbUrl: string | null
}

export const QuickFolderPrefSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  path: z.string().min(1),
})
export type QuickFolderPref = z.infer<typeof QuickFolderPrefSchema>

export const QuickFolderOverrideSchema = z.object({
  name: z.string().optional(),
  path: z.string().optional(),
})

export const DirectoryViewSchema = z.object({
  viewMode: z.enum(['list', 'grid', 'waterfall', 'equal']),
  cardSize: z.number().int().min(96).max(320),
  sortBy: z.enum(['name', 'mtime', 'size', 'type', 'rating']),
  sortDir: z.enum(['asc', 'desc']),
})
export type DirectoryView = z.infer<typeof DirectoryViewSchema>

export const FilesPrefsSchema = z.object({
  pinnedDirectories: z.array(z.object({ workspaceId: z.string(), path: z.string() })).optional(),
  directoryViews: z.array(z.object({
    workspaceId: z.string(),
    path: z.string(),
    view: DirectoryViewSchema,
  })).optional(),
  pinnedFolders: z.array(z.string()).default([]),
  /** 系统快捷文件夹（主目录 / 桌面…）的改名与换路径覆盖，键是快捷文件夹 id。 */
  quickFolderOverrides: z.record(z.string(), QuickFolderOverrideSchema).default({}),
  /** 用户移除的系统项 id，重新加回来时从该列表删除。 */
  hiddenQuickFolders: z.array(z.string()).default([]),
  /** 用户新增的快捷文件夹。 */
  customQuickFolders: z.array(QuickFolderPrefSchema).default([]),
  /** 驱动器区域是否隐藏网络驱动器。 */
  hideNetworkDrives: z.boolean().default(false),
})
export type FilesPrefs = z.infer<typeof FilesPrefsSchema>

export const FavoriteGroupSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  color: z.string().min(1).default('#3b82f6'),
  order: z.number().int().default(0),
})
export type FavoriteGroup = z.infer<typeof FavoriteGroupSchema>

export const FavoriteFolderSchema = z.object({
  id: z.string().min(1),
  groupId: z.string().min(1),
  name: z.string().min(1),
  path: z.string().min(1),
  order: z.number().int().default(0),
  createdAt: z.number().nonnegative().default(0),
})
export type FavoriteFolder = z.infer<typeof FavoriteFolderSchema>

export const FavoritesStateSchema = z.object({
  version: z.literal(1).default(1),
  groups: z.array(FavoriteGroupSchema).default([]),
  items: z.array(FavoriteFolderSchema).default([]),
})
export type FavoritesState = z.infer<typeof FavoritesStateSchema>

export const TagDefSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  color: z.string().min(1).default('#3b82f6'),
  description: z.string().default(''),
  createdAt: z.number().nonnegative().default(0),
})
export type TagDef = z.infer<typeof TagDefSchema>

export const FileMetaRecordSchema = z.object({
  path: z.string().min(1),
  rating: z.number().int().min(0).max(5).default(0),
  tagIds: z.array(z.string()).default([]),
  note: z.string().default(''),
  updatedAt: z.number().nonnegative().default(0),
})
export type FileMetaRecord = z.infer<typeof FileMetaRecordSchema>

export const MetadataStateSchema = z.object({
  version: z.literal(1).default(1),
  tags: z.array(TagDefSchema).default([]),
  files: z.record(z.string(), FileMetaRecordSchema).default({}),
})
export type MetadataState = z.infer<typeof MetadataStateSchema>

export interface MetadataSnapshot {
  readonly tags: readonly TagDef[]
  readonly files: Readonly<Record<string, FileMetaRecord>>
  readonly tagCounts: Readonly<Record<string, number>>
}

export interface TagFilesResult {
  readonly tag: TagDef
  readonly entries: readonly FileEntry[]
  readonly missingPaths: readonly string[]
  readonly totalCount: number
}
