import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  isProjectArchiveArtifactName,
  type ProjectDirectoryEntryInfo,
  type ProjectDirectoryListing,
  type ProjectFileResolvePurpose,
  type ProjectFileResolveResult,
  type ProjectPathMatch,
} from '@folio/base-contract'
import { classifyFile, isHiddenName, normalizeBrowsePath } from './classify.js'
import type { FileEntry, ProjectFolderContext } from './types.js'

/**
 * 文件浏览器对项目库后端的最小依赖面。
 * 由 `workspace-files-host` 在运行期从 `ctx.get('folioProjectsHost')` 取；
 * 没有装项目库时整个联动静默降级为纯文件系统浏览。
 */
export interface FilesProjectProvider {
  findProjectForPath(targetPath: string): Promise<ProjectPathMatch | null>
  listProjectDirectory(projectId: string, relDir: string): Promise<ProjectDirectoryListing | null>
  resolveProjectFile(
    projectId: string,
    relPath: string,
    purpose?: ProjectFileResolvePurpose,
    options?: { readonly signal?: AbortSignal },
  ): Promise<ProjectFileResolveResult | null>
}

export function toProjectFolderContext(
  project: ProjectPathMatch['project'] | ProjectDirectoryListing['project'],
): ProjectFolderContext {
  return {
    id: project.id,
    name: project.name,
    archived: project.archived,
    archiveFileName: project.archiveFileName,
  }
}

export function isHiddenProjectEntry(entry: ProjectDirectoryEntryInfo): boolean {
  return isHiddenName(entry.name)
}

function isArchiveArtifact(name: string, archiveFileName: string | null): boolean {
  if (!archiveFileName) return false
  return isProjectArchiveArtifactName(name, archiveFileName)
}

export interface ProjectDirectoryMergeInput {
  readonly dirPath: string
  readonly realEntries: readonly FileEntry[]
  readonly match: ProjectPathMatch | null
  readonly listing: ProjectDirectoryListing | null
  readonly showHidden: boolean
}

/**
 * 把磁盘目录与项目清单合成一份条目表。
 *
 * 规则：
 * - 磁盘上真实存在的条目永远优先，只补上项目标记；
 * - 只有清单里 `archiveOnly` 的条目才会被虚拟出来（磁盘上没有、归档包里有）；
 * - 归档项目根目录下的 zpaq 卷、备份清单等实现产物不在浏览器里展示，与项目库一致。
 */
export function mergeProjectDirectoryEntries(input: ProjectDirectoryMergeInput): FileEntry[] {
  const { dirPath, realEntries, match, listing, showHidden } = input
  const project = listing?.project ?? match?.project ?? null
  const byName = new Map<string, FileEntry>()

  for (const entry of realEntries) {
    if (project?.archived && isArchiveArtifact(entry.name, project.archiveFileName)) continue
    byName.set(entry.name.toLowerCase(), entry)
  }

  if (!listing) {
    return Array.from(byName.values())
  }

  for (const item of listing.entries) {
    const key = item.name.toLowerCase()
    const existing = byName.get(key)
    const projectRelPath = item.relPath
    if (existing) {
      byName.set(key, {
        ...existing,
        projectId: listing.project.id,
        projectRelPath,
        ...(item.thumbKey ? { projectThumbKey: item.thumbKey } : {}),
        archiveOnly: false,
      })
      continue
    }
    if (!item.archiveOnly) continue
    if (!showHidden && isHiddenProjectEntry(item)) continue
    byName.set(key, buildVirtualEntry(dirPath, item, listing.project.id))
  }

  return Array.from(byName.values())
}

function buildVirtualEntry(
  dirPath: string,
  item: ProjectDirectoryEntryInfo,
  projectId: string,
): FileEntry {
  const fullPath = normalizeBrowsePath(path.join(dirPath, item.name))
  if (item.isDir) {
    return {
      name: item.name,
      path: fullPath,
      ext: '',
      isDir: true,
      isSymlink: false,
      isHidden: isHiddenName(item.name),
      size: 0,
      mtimeMs: item.mtimeMs || 0,
      ctimeMs: item.mtimeMs || 0,
      category: 'folder',
      mime: 'inode/directory',
      thumbSupported: true,
      projectId,
      projectRelPath: item.relPath,
      ...(item.thumbKey ? { projectThumbKey: item.thumbKey } : {}),
      archiveOnly: true,
    }
  }

  const meta = classifyFile(item.name, false)
  return {
    name: item.name,
    path: fullPath,
    ext: meta.ext,
    isDir: false,
    isSymlink: false,
    isHidden: isHiddenName(item.name),
    size: item.size,
    mtimeMs: item.mtimeMs,
    ctimeMs: item.mtimeMs,
    category: meta.category,
    mime: meta.mime,
    thumbSupported: meta.thumbSupported,
    projectId,
    projectRelPath: item.relPath,
    ...(item.thumbKey ? { projectThumbKey: item.thumbKey } : {}),
    archiveOnly: true,
  }
}

/** 只对归档项目取清单：未归档项目的磁盘就是全部真相，不必多读一次 manifest。 */
export async function loadProjectListing(
  provider: FilesProjectProvider | undefined,
  match: ProjectPathMatch | null,
): Promise<ProjectDirectoryListing | null> {
  if (!provider || !match || !match.project.archived) return null
  return provider.listProjectDirectory(match.project.id, match.relPath)
}

/** 目标路径是否存在；不存在是归档虚拟条目的正常状态，返回 null。 */
export async function statExistingFile(targetPath: string): Promise<boolean> {
  const st = await fsp.stat(targetPath).catch(() => null)
  return Boolean(st?.isFile())
}
