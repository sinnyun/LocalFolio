export type FileCategory =
  | 'folder'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'code'
  | 'archive'
  | 'other'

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
  /** 相对项目根的 posix 路径。 */
  readonly projectRelPath?: string
  /** 项目清单里的缩略图键；归档内条目靠它取项目侧缓存缩略图。 */
  readonly projectThumbKey?: string
  /** 磁盘上没有实体、只能从归档包里按需提取。 */
  readonly archiveOnly?: boolean
  /** 虚拟条目的缩略图 URL 覆盖（优先于按路径/归档路由拼装）。 */
  readonly virtualThumbUrl?: string
  /** 虚拟条目的媒体预览 URL 覆盖（优先于按路径/归档路由拼装）。 */
  readonly virtualMediaUrl?: string
}

/** 当前目录落在哪个项目库项目里。 */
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
  /** 目录本身只存在于归档清单里。 */
  readonly archiveOnly: boolean
  /** 当前目录属于某个项目库项目时给出。 */
  readonly project?: ProjectFolderContext | null
}

export interface RootsResult {
  readonly homePath: string
  readonly platform: string
  readonly quickFolders: readonly QuickFolder[]
  readonly drives: readonly DriveInfo[]
  readonly pinnedFolders: readonly string[]
  /** 驱动器区域是否隐藏了网络驱动器。旧 Host 可能不返回。 */
  readonly hideNetworkDrives?: boolean
  /** 当前被隐藏的网络驱动器数量；隐藏开关关闭时为 0。 */
  readonly hiddenNetworkDriveCount?: number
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

export interface FavoriteGroup {
  readonly id: string
  readonly name: string
  readonly color: string
  readonly order: number
}

export interface FavoriteFolder {
  readonly id: string
  readonly groupId: string
  readonly name: string
  readonly path: string
  readonly order: number
  readonly createdAt: number
}

export interface FavoritesState {
  readonly version: 1
  readonly groups: readonly FavoriteGroup[]
  readonly items: readonly FavoriteFolder[]
}

export interface TagDef {
  readonly id: string
  readonly name: string
  readonly color: string
  readonly description: string
  readonly createdAt: number
}

export interface FileMetaRecord {
  readonly path: string
  readonly rating: number
  readonly tagIds: readonly string[]
  readonly note: string
  readonly updatedAt: number
}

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

export type ViewMode = 'grid' | 'waterfall' | 'equal' | 'list'
export type GroupBy = 'none' | 'time' | 'type' | 'name' | 'folder'
export type SortBy = 'name' | 'mtime' | 'size' | 'type' | 'rating'
export type SortDir = 'asc' | 'desc'
export type CategoryFilter = 'all' | FileCategory
export type PaneId = 'left' | 'right'
export type PaneMode = 'directory' | 'tag' | 'search'
export type SelectionMode = 'replace' | 'toggle' | 'range'
export type TransferMode = 'copy' | 'move'
export type ConflictPolicy = 'overwrite' | 'skip' | 'rename'

export interface TransferCollision {
  readonly sourcePath: string
  readonly targetPath: string
  readonly isDir: boolean
}

export interface TransferPlan {
  readonly mode: TransferMode
  readonly destDir: string
  readonly sources: readonly string[]
  readonly items: ReadonlyArray<{
    readonly path: string
    readonly name: string
    readonly isDir: boolean
    readonly bytes: number
    readonly files: number
    readonly folders: number
  }>
  readonly collisions: readonly TransferCollision[]
  readonly blocked: ReadonlyArray<{ readonly path: string; readonly reason: string }>
  readonly totalBytes: number
  readonly totalFiles: number
  readonly totalFolders: number
  readonly complete: boolean
}

export interface SearchResult {
  readonly rootPath: string
  readonly query: string
  readonly entries: readonly FileEntry[]
  readonly scanned: number
  readonly truncated: boolean
  readonly reason: 'results' | 'scanned' | 'time' | 'depth' | null
}

export type PaneLocation =
  | { readonly kind: 'directory'; readonly path: string }
  | { readonly kind: 'tag'; readonly tagId: string }
  | { readonly kind: 'search'; readonly rootPath: string; readonly query: string }

export interface PaneState {
  readonly id: PaneId
  readonly mode: PaneMode
  readonly activeTagId: string | null
  readonly searchRoot: string | null
  readonly searchQuery: string | null
  readonly searchTruncation?: SearchResult['reason']
  readonly missingPaths: readonly string[]
  readonly path: string
  readonly parentPath: string | null
  readonly breadcrumbs: readonly BreadcrumbItem[]
  readonly entries: readonly FileEntry[]
  readonly childGroups: readonly DirChildGroup[]
  readonly totalEntries: number
  readonly truncated: boolean
  readonly history: readonly PaneLocation[]
  readonly historyIndex: number
  readonly filterQuery: string
  readonly categoryFilter: CategoryFilter
  readonly minRating: number
  readonly viewMode: ViewMode
  readonly cardSize: number
  readonly groupBy: GroupBy
  readonly sortBy: SortBy
  readonly sortDir: SortDir
  readonly showHidden: boolean
  /** 当前目录只存在于归档清单里（归档只读目录）。 */
  readonly archiveOnly: boolean
  /** 当前目录所属的项目库项目；归档项目会显示只读提示。 */
  readonly project: ProjectFolderContext | null
  readonly loading: boolean
  readonly error: string | null
  readonly selectedPath: string | null
  readonly selectedPaths: readonly string[]
  readonly selectionAnchor: string | null
}

export interface FileGroup {
  readonly key: string
  readonly title: string
  readonly folderPath?: string
  readonly entries: readonly FileEntry[]
  readonly totalCount: number
  readonly truncated: boolean
  readonly isSubfolder: boolean
}
