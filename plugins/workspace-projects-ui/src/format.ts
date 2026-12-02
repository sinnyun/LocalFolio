import {
  compareNaturalName,
  groupItemsByCategory,
  groupItemsByNameInitial,
  groupItemsByTime,
} from '@folio/base-collection-ui/client'
import { matchQuery, parseQueryExpression, type QueryNode } from '@folio/base-contract'
import { categoryLabel, formatBytes, formatDateTime } from '@folio/base-ui-kit/client'
import type {
  CategoryFilter,
  FileGroupBy,
  FileSortKey,
  ProjectFileEntry,
  ProjectFolderGroup,
  ProjectSummary,
  SortDir,
  SortMode,
} from './types.js'

export { categoryLabel, formatBytes, formatDateTime }

export function buildProjectThumbUrl(
  projectId: string,
  relPath: string,
  thumbKey: string,
  revision?: string,
): string {
  const params = new URLSearchParams({
    projectId,
    relPath,
    tk: thumbKey,
  })
  if (revision) params.set('rev', revision)
  return `/lf/projects/thumb?${params.toString()}`
}

export function buildProjectCoverUrl(
  projectId: string,
  coverThumbKey: string | null | undefined,
): string {
  const params = new URLSearchParams({
    projectId,
    kind: 'cover',
    v: coverThumbKey || 'cover',
  })
  return `/lf/projects/thumb?${params.toString()}`
}

export function buildProjectMediaUrl(projectId: string, relPath: string): string {
  const params = new URLSearchParams({
    projectId,
    relPath,
  })
  return `/lf/projects/media?${params.toString()}`
}

export function sortProjectFiles(
  files: readonly ProjectFileEntry[],
  key: FileSortKey,
  dir: SortDir = 'asc',
): ProjectFileEntry[] {
  const factor = dir === 'asc' ? 1 : -1
  const copy = [...files]
  copy.sort((a, b) => {
    let cmp = 0
    if (key === 'mtime') cmp = a.mtimeMs - b.mtimeMs
    else if (key === 'size') cmp = a.size - b.size
    else if (key === 'type') {
      cmp = a.category.localeCompare(b.category) || a.ext.localeCompare(b.ext)
    } else {
      cmp = compareNaturalName(a.name, b.name)
    }
    if (cmp !== 0) return cmp * factor
    return compareNaturalName(a.name, b.name)
  })
  return copy
}

function safeParseQuery(raw: string): QueryNode | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    return parseQueryExpression(trimmed)
  } catch {
    return null
  }
}

export function matchProject(
  project: ProjectSummary,
  query: string,
  tagFilter: string | null,
  onlyChanged: boolean,
): boolean {
  if (onlyChanged && !project.hasChanges) return false
  if (tagFilter && !project.tags.includes(tagFilter)) return false
  const q = query.trim()
  if (!q) return true
  const ast = safeParseQuery(q)
  if (ast) {
    return matchQuery(ast, {
      filename: project.name,
      tags: project.tags,
      description: project.summary,
      folder_path: project.path,
      metadata_text: `${project.projectType} ${project.summary} ${project.tags.join(' ')}`,
    })
  }
  const hay =
    `${project.name} ${project.projectType} ${project.summary} ${project.tags.join(' ')}`.toLowerCase()
  return hay.includes(q.toLowerCase())
}

export function filterProjects(
  projects: readonly ProjectSummary[],
  query: string,
  tagFilter: string | null,
  onlyChanged: boolean,
): ProjectSummary[] {
  return projects.filter(project => matchProject(project, query, tagFilter, onlyChanged))
}

export function sortProjects(
  projects: readonly ProjectSummary[],
  mode: SortMode,
): ProjectSummary[] {
  const copy = [...projects]
  copy.sort((a, b) => {
    if (mode === 'size') return b.totalBytes - a.totalBytes || compareNaturalName(a.name, b.name)
    if (mode === 'mtime') {
      return b.lastScannedAt - a.lastScannedAt || compareNaturalName(a.name, b.name)
    }
    return compareNaturalName(a.name, b.name)
  })
  return copy
}

function matchesProjectFile(
  file: ProjectFileEntry,
  folderName: string,
  query: string,
  categoryFilter: CategoryFilter,
  tags: readonly string[] = [],
  tagFilter: string | null = null,
): boolean {
  if (categoryFilter !== 'all' && file.category !== categoryFilter) return false
  if (tagFilter && !tags.includes(tagFilter)) return false
  const trimmed = query.trim()
  if (!trimmed) return true
  const ast = safeParseQuery(trimmed)
  if (ast) {
    return matchQuery(ast, {
      filename: file.name,
      folder_path: `${folderName}/${file.relPath}`,
      metadata_text: `${file.ext} ${file.category} ${tags.join(' ')}`,
    })
  }
  const needle = trimmed.toLowerCase()
  return (
    file.name.toLowerCase().includes(needle) || folderName.toLowerCase().includes(needle) ||
    tags.some(tag => tag.toLowerCase().includes(needle))
  )
}

function withFiles(
  group: Pick<ProjectFolderGroup, 'relPath' | 'name' | 'depth'>,
  files: readonly ProjectFileEntry[],
): ProjectFolderGroup {
  return {
    ...group,
    fileCount: files.length,
    totalBytes: files.reduce((acc, file) => acc + file.size, 0),
    files: [...files],
  }
}

export interface BuildProjectFileGroupsOptions {
  readonly groupBy: FileGroupBy
  readonly query: string
  readonly categoryFilter: CategoryFilter
  readonly sortKey: FileSortKey
  readonly sortDir: SortDir
  readonly fileTags?: Readonly<Record<string, readonly string[]>>
  readonly tagFilter?: string | null
  readonly now?: Date
}

/**
 * Turns the manifest's folder groups into the grouped collection every view
 * mode consumes: `folder` keeps the real directory structure, the rest flatten
 * and bucket through the shared grouping helpers.
 */
export function buildProjectFileGroups(
  groups: readonly ProjectFolderGroup[],
  options: BuildProjectFileGroupsOptions,
): ProjectFolderGroup[] {
  const query = options.query.trim().toLowerCase()
  const { categoryFilter, sortKey, sortDir } = options

  if (options.groupBy === 'folder') {
    const result: ProjectFolderGroup[] = []
    for (const group of groups) {
      const files = group.files.filter(file =>
        matchesProjectFile(file, group.name, query, categoryFilter, options.fileTags?.[file.relPath], options.tagFilter),
      )
      if (files.length === 0) continue
      result.push(withFiles(group, sortProjectFiles(files, sortKey, sortDir)))
    }
    return result
  }

  const flat: ProjectFileEntry[] = []
  for (const group of groups) {
    for (const file of group.files) {
      if (matchesProjectFile(file, group.name, query, categoryFilter, options.fileTags?.[file.relPath], options.tagFilter)) flat.push(file)
    }
  }
  if (flat.length === 0) return []

  if (options.groupBy === 'none') {
    return [
      withFiles(
        { relPath: 'all', name: '', depth: 0 },
        sortProjectFiles(flat, sortKey, sortDir),
      ),
    ]
  }

  const buckets =
    options.groupBy === 'time'
      ? groupItemsByTime(flat, file => file.mtimeMs, options.now ?? new Date())
      : options.groupBy === 'type'
        ? groupItemsByCategory(flat, file => file.category)
        : groupItemsByNameInitial(flat, file => file.name)

  return buckets.map(bucket =>
    withFiles(
      { relPath: bucket.key, name: bucket.title, depth: 0 },
      sortProjectFiles(bucket.items, sortKey, sortDir),
    ),
  )
}
