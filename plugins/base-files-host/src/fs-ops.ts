import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { FolioError } from '@folio/base-contract'
import {
  buildBreadcrumbs,
  classifyFile,
  getParentPath,
  isHiddenName,
  isStreamableMediaExt,
  isTextPreviewable,
  normalizeBrowsePath,
  readImageDimensions,
} from './classify.js'
import {
  loadProjectListing,
  mergeProjectDirectoryEntries,
  type FilesProjectProvider,
} from './project-browse.js'
import type {
  DirChildGroup,
  FileEntry,
  FileInspectResult,
  ListDirectoryResult,
  TreeNodeInfo,
} from './types.js'

const MAX_DIR_ENTRIES = 5000
const MAX_SUBDIR_GROUPS = 40
const MAX_SUBDIR_CHILDREN = 100
const STAT_BATCH_SIZE = 32
const directoryNameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const TEXT_PREVIEW_BYTES = 8192
const INSPECT_DIR_SCAN_CAP = 10_000

export function mapFsError(error: unknown, targetPath: string): FolioError {
  if (error instanceof FolioError) return error
  const code = (error as { code?: string } | null)?.code
  if (code === 'ENOENT') {
    return new FolioError('not_found', `路径不存在: ${targetPath}`, 404)
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return new FolioError('permission_denied', `没有访问权限: ${targetPath}`, 403)
  }
  if (code === 'ENOTDIR') {
    return new FolioError('not_a_directory', `目标不是文件夹: ${targetPath}`, 400)
  }
  const msg = error instanceof Error ? error.message : String(error)
  return new FolioError('fs_error', `文件系统访问失败: ${msg}`, 500)
}

export async function buildFileEntry(
  fullPath: string,
  name: string,
  dirent?: fs.Dirent,
): Promise<FileEntry | null> {
  try {
    const lstat = await fsp.lstat(fullPath)
    const isSymlink = lstat.isSymbolicLink()
    let isDir = lstat.isDirectory()
    let size = lstat.size
    let mtimeMs = lstat.mtimeMs
    let ctimeMs = lstat.birthtimeMs || lstat.ctimeMs

    if (isSymlink) {
      try {
        const targetStat = await fsp.stat(fullPath)
        isDir = targetStat.isDirectory()
        size = targetStat.size
        mtimeMs = targetStat.mtimeMs
        ctimeMs = targetStat.birthtimeMs || targetStat.ctimeMs
      } catch {
        // Broken symlink: keep lstat info
      }
    } else if (dirent?.isDirectory()) {
      isDir = true
    }

    const meta = classifyFile(name, isDir)
    return {
      name,
      path: normalizeBrowsePath(fullPath),
      ext: meta.ext,
      isDir,
      isSymlink,
      isHidden: isHiddenName(name),
      size: isDir ? 0 : size,
      mtimeMs,
      ctimeMs,
      category: meta.category,
      mime: meta.mime,
      thumbSupported: meta.thumbSupported,
    }
  } catch {
    return null
  }
}

async function statDirentsInBatches(
  dirPath: string,
  dirents: readonly fs.Dirent[],
  showHidden: boolean,
  signal?: AbortSignal,
): Promise<FileEntry[]> {
  const filtered = dirents.filter(d => showHidden || !isHiddenName(d.name))
  const results: FileEntry[] = []
  for (let i = 0; i < filtered.length; i += STAT_BATCH_SIZE) {
    signal?.throwIfAborted()
    const batch = filtered.slice(i, i + STAT_BATCH_SIZE)
    const entries = await Promise.all(
      batch.map(d => buildFileEntry(path.join(dirPath, d.name), d.name, d)),
    )
    for (const entry of entries) {
      if (entry) results.push(entry)
    }
  }
  return results
}

async function hasSubdirectories(dirPath: string, showHidden: boolean): Promise<boolean> {
  let dir: fs.Dir | null = null
  try {
    dir = await fsp.opendir(dirPath)
    for await (const entry of dir) {
      if (!showHidden && isHiddenName(entry.name)) continue
      if (entry.isDirectory()) return true
    }
    return false
  } catch {
    return false
  } finally {
    await dir?.close().catch(() => {})
  }
}

export interface ListDirectoryOptions {
  readonly path?: string
  readonly showHidden?: boolean
  readonly includeSubdirChildren?: boolean
  readonly entryLimit?: number
  readonly nameSortDir?: 'asc' | 'desc'
  readonly signal?: AbortSignal
  /** 提供后，落在项目库项目里的目录会合并清单条目（归档内的文件也能列出来）。 */
  readonly projects?: FilesProjectProvider
}

export async function listDirectory(options: ListDirectoryOptions): Promise<ListDirectoryResult> {
  const rawPath = options.path?.trim() || os.homedir()
  const dirPath = normalizeBrowsePath(rawPath)
  const showHidden = Boolean(options.showHidden)
  const provider = options.projects

  const match = provider ? await provider.findProjectForPath(dirPath) : null
  options.signal?.throwIfAborted()
  const projectListing = await loadProjectListing(provider, match)
  options.signal?.throwIfAborted()

  let st: fs.Stats | null = null
  try {
    st = await fsp.stat(dirPath)
  } catch (error) {
    // 归档目录本身可能只剩在清单里：有清单条目就当作虚拟目录继续列。
    if (!projectListing || projectListing.entries.length === 0) {
      throw mapFsError(error, dirPath)
    }
  }
  if (st && !st.isDirectory()) {
    throw new FolioError('not_a_directory', `目标不是文件夹: ${dirPath}`, 400)
  }

  let dirents: fs.Dirent[] = []
  if (st) {
    try {
      dirents = await fsp.readdir(dirPath, { withFileTypes: true })
    } catch (error) {
      if (!projectListing) throw mapFsError(error, dirPath)
    }
  }

  const visibleDirents = showHidden ? dirents : dirents.filter(d => !isHiddenName(d.name))
  const maxEntries = match ? MAX_DIR_ENTRIES : options.entryLimit ?? MAX_DIR_ENTRIES
  const limited = visibleDirents.length > maxEntries
  const partial = limited && maxEntries < MAX_DIR_ENTRIES
  const truncated = visibleDirents.length > MAX_DIR_ENTRIES
  const nameSortDir = options.nameSortDir
  if (limited && nameSortDir) {
    const direction = nameSortDir === 'asc' ? 1 : -1
    visibleDirents.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) ||
      direction * directoryNameCollator.compare(a.name, b.name))
  }
  const sliced = limited ? visibleDirents.slice(0, maxEntries) : visibleDirents
  const realEntries = await statDirentsInBatches(dirPath, sliced, true, options.signal)
  options.signal?.throwIfAborted()
  const entries = mergeProjectDirectoryEntries({
    dirPath,
    realEntries,
    match,
    listing: projectListing,
    showHidden,
  })

  const childGroups: DirChildGroup[] = []
  if (options.includeSubdirChildren) {
    const subdirs = entries
      .filter(entry => entry.isDir)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
      .slice(0, MAX_SUBDIR_GROUPS)

    for (const subdir of subdirs) {
      options.signal?.throwIfAborted()
      const subListing =
        provider && subdir.projectId && subdir.projectRelPath
          ? await provider.listProjectDirectory(subdir.projectId, subdir.projectRelPath).catch(() => null)
          : null

      if (subdir.archiveOnly) {
        if (!subListing) continue
        const subEntries = mergeProjectDirectoryEntries({
          dirPath: subdir.path,
          realEntries: [],
          match: match ? { ...match, relPath: subdir.projectRelPath ?? match.relPath } : null,
          listing: subListing,
          showHidden,
        })
        childGroups.push({
          folderName: subdir.name,
          folderPath: subdir.path,
          entries: subEntries,
          totalChildren: subEntries.length,
          truncated: false,
        })
        continue
      }

      try {
        const subDirents = await fsp.readdir(subdir.path, { withFileTypes: true })
        const visibleSub = showHidden
          ? subDirents
          : subDirents.filter(d => !isHiddenName(d.name))
        const subTruncated = visibleSub.length > MAX_SUBDIR_CHILDREN
        const subSliced = subTruncated ? visibleSub.slice(0, MAX_SUBDIR_CHILDREN) : visibleSub
        const realSubEntries = await statDirentsInBatches(subdir.path, subSliced, true, options.signal)
        const subEntries = mergeProjectDirectoryEntries({
          dirPath: subdir.path,
          realEntries: realSubEntries,
          match: match ? { ...match, relPath: subdir.projectRelPath ?? match.relPath } : null,
          listing: subListing,
          showHidden,
        })
        childGroups.push({
          folderName: subdir.name,
          folderPath: subdir.path,
          entries: subEntries,
          totalChildren: Math.max(visibleSub.length, subEntries.length),
          truncated: subTruncated,
        })
      } catch {
        options.signal?.throwIfAborted()
        // Skip unreadable subdirectory
      }
    }
  }

  options.signal?.throwIfAborted()
  const project = projectListing?.project ?? match?.project ?? null

  return {
    path: dirPath,
    parentPath: getParentPath(dirPath),
    breadcrumbs: buildBreadcrumbs(dirPath),
    entries,
    childGroups,
    totalEntries: limited
      ? Math.max(entries.length, visibleDirents.length + entries.filter(entry => entry.archiveOnly).length)
      : entries.length,
    ...(partial ? { partial } : {}),
    truncated,
    archiveOnly: st === null,
    project: project
      ? {
          id: project.id,
          name: project.name,
          archived: project.archived,
          archiveFileName: project.archiveFileName,
        }
      : null,
  }
}

export async function listTreeChildren(options: {
  readonly path: string
  readonly showHidden?: boolean
}): Promise<TreeNodeInfo[]> {
  const dirPath = normalizeBrowsePath(options.path)
  const showHidden = Boolean(options.showHidden)

  let dirents: fs.Dirent[]
  try {
    dirents = await fsp.readdir(dirPath, { withFileTypes: true })
  } catch (error) {
    throw mapFsError(error, dirPath)
  }

  const dirCandidates: Array<{ name: string; fullPath: string }> = []
  for (const d of dirents) {
    if (!showHidden && isHiddenName(d.name)) continue
    const fullPath = normalizeBrowsePath(path.join(dirPath, d.name))
    if (d.isDirectory()) {
      dirCandidates.push({ name: d.name, fullPath })
    } else if (d.isSymbolicLink()) {
      try {
        const target = await fsp.stat(fullPath)
        if (target.isDirectory()) dirCandidates.push({ name: d.name, fullPath })
      } catch {
        // ignore broken link
      }
    }
  }

  dirCandidates.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  )

  const nodes: TreeNodeInfo[] = []
  for (let i = 0; i < dirCandidates.length; i += STAT_BATCH_SIZE) {
    const batch = dirCandidates.slice(i, i + STAT_BATCH_SIZE)
    const resolved = await Promise.all(
      batch.map(async item => ({
        name: item.name,
        path: item.fullPath,
        hasSubdirs: await hasSubdirectories(item.fullPath, showHidden),
      })),
    )
    nodes.push(...resolved)
  }

  return nodes
}

export async function statEntries(
  rawPaths: readonly string[],
): Promise<Record<string, FileEntry | null>> {
  const seen = new Set<string>()
  const uniquePaths: string[] = []
  for (const raw of rawPaths) {
    const norm = normalizeBrowsePath(raw)
    if (!norm) continue
    const key = norm.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    uniquePaths.push(norm)
  }

  const out: Record<string, FileEntry | null> = {}
  for (let i = 0; i < uniquePaths.length; i += STAT_BATCH_SIZE) {
    const batch = uniquePaths.slice(i, i + STAT_BATCH_SIZE)
    const entries = await Promise.all(
      batch.map(async targetPath => {
        const name = path.basename(targetPath) || targetPath
        const entry = await buildFileEntry(targetPath, name)
        return [targetPath, entry] as const
      }),
    )
    for (const [targetPath, entry] of entries) {
      out[targetPath] = entry
    }
  }
  return out
}

export interface InspectFileOptions {
  /** 提供后，磁盘上没有实体的归档条目会临时提取出来再读尺寸 / 文本预览。 */
  readonly projects?: FilesProjectProvider
}

function posixDirname(relPath: string): string {
  const idx = relPath.lastIndexOf('/')
  return idx > 0 ? relPath.slice(0, idx) : ''
}

/**
 * 归档内条目的详情：先把条目提取到缓存，再按真实文件读尺寸与文本预览，
 * 但返回的 `entry.path` 仍然保持虚拟路径（界面上的身份不能变成缓存路径）。
 */
async function inspectProjectVirtualEntry(
  targetPath: string,
  provider: FilesProjectProvider,
): Promise<FileInspectResult | null> {
  const match = await provider.findProjectForPath(targetPath)
  if (!match || !match.relPath) return null

  const listing = await provider.listProjectDirectory(match.project.id, posixDirname(match.relPath))
  const meta = listing?.entries.find(item => item.relPath === match.relPath)
  if (!meta) return null

  const name = meta.name
  const isHidden = isHiddenName(name)

  if (meta.isDir) {
    const childListing = await provider.listProjectDirectory(match.project.id, match.relPath)
    const children = childListing?.entries.length ?? 0
    const folders = childListing?.entries.filter(item => item.isDir).length ?? 0
    return {
      entry: {
        name,
        path: targetPath,
        ext: '',
        isDir: true,
        isSymlink: false,
        isHidden,
        size: 0,
        mtimeMs: meta.mtimeMs,
        ctimeMs: meta.mtimeMs,
        category: 'folder',
        mime: 'inode/directory',
        thumbSupported: true,
        projectId: match.project.id,
        projectRelPath: match.relPath,
        archiveOnly: true,
      },
      resolvedPath: targetPath,
      parentPath: getParentPath(targetPath),
      readonly: true,
      childCount: children,
      folderChildCount: folders,
      fileChildCount: children - folders,
      imageDimensions: null,
      textPreview: null,
      textTruncated: false,
      mediaUrl: null,
      thumbUrl: null,
    }
  }

  const resolved = await provider.resolveProjectFile(match.project.id, match.relPath, 'media')
  if (!resolved) return null
  const localPath = normalizeBrowsePath(resolved.localPath)
  const classification = classifyFile(name, false)

  const st = await fsp.stat(localPath).catch(() => null)
  const size = st?.isFile() ? st.size : meta.size
  const mtimeMs = st?.isFile() ? st.mtimeMs : meta.mtimeMs

  let imageDimensions: { readonly width: number; readonly height: number } | null = null
  let textPreview: string | null = null
  let textTruncated = false

  if (classification.category === 'image') {
    imageDimensions = await readImageDimensions(localPath, classification.ext)
  }
  if (isTextPreviewable(classification.ext)) {
    let handle: fsp.FileHandle | null = null
    try {
      handle = await fsp.open(localPath, 'r')
      const buf = Buffer.allocUnsafe(TEXT_PREVIEW_BYTES)
      const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
      const slice = buf.subarray(0, bytesRead)
      if (!slice.includes(0)) {
        textPreview = slice.toString('utf8')
        textTruncated = size > TEXT_PREVIEW_BYTES
      }
    } catch {
      // Ignore unreadable text preview
    } finally {
      await handle?.close().catch(() => {})
    }
  }

  const params = new URLSearchParams({
    projectId: match.project.id,
    relPath: match.relPath,
    v: String(Math.trunc(mtimeMs)),
  })
  const mediaUrl = isStreamableMediaExt(classification.ext)
    ? `/lf/projects/media?${params.toString()}`
    : null
  const thumbParams = new URLSearchParams({
    projectId: match.project.id,
    relPath: match.relPath,
    ...(meta.thumbKey ? { tk: meta.thumbKey } : {}),
    v: String(Math.trunc(mtimeMs)),
  })
  const thumbUrl = classification.thumbSupported
    ? `/lf/projects/thumb?${thumbParams.toString()}`
    : null

  return {
    entry: {
      name,
      path: targetPath,
      ext: classification.ext,
      isDir: false,
      isSymlink: false,
      isHidden,
      size,
      mtimeMs,
      ctimeMs: mtimeMs,
      category: classification.category,
      mime: classification.mime,
      thumbSupported: classification.thumbSupported,
      projectId: match.project.id,
      projectRelPath: match.relPath,
      ...(meta.thumbKey ? { projectThumbKey: meta.thumbKey } : {}),
      archiveOnly: true,
    },
    resolvedPath: localPath,
    parentPath: getParentPath(targetPath),
    readonly: true,
    childCount: null,
    folderChildCount: null,
    fileChildCount: null,
    imageDimensions,
    textPreview,
    textTruncated,
    mediaUrl,
    thumbUrl,
  }
}

export async function inspectFile(
  targetRawPath: string,
  options: InspectFileOptions = {},
): Promise<FileInspectResult> {
  const targetPath = normalizeBrowsePath(targetRawPath)
  if (!targetPath) {
    throw new FolioError('invalid_path', '文件路径不能为空', 400)
  }

  let entry: FileEntry | null
  let statError: unknown = null
  try {
    await fsp.lstat(targetPath)
    entry = await buildFileEntry(targetPath, path.basename(targetPath) || targetPath)
  } catch (error) {
    statError = error
    entry = null
  }

  if (!entry) {
    if (options.projects) {
      const virtual = await inspectProjectVirtualEntry(targetPath, options.projects).catch(() => null)
      if (virtual) return virtual
    }
    throw mapFsError(statError, targetPath)
  }

  let resolvedPath = entry.path
  try {
    resolvedPath = normalizeBrowsePath(await fsp.realpath(targetPath))
  } catch {
    // Keep normalized path if realpath fails
  }

  let readonly = false
  try {
    await fsp.access(targetPath, fs.constants.W_OK)
  } catch {
    readonly = true
  }

  let childCount: number | null = null
  let folderChildCount: number | null = null
  let fileChildCount: number | null = null
  let imageDimensions: { readonly width: number; readonly height: number } | null = null
  let textPreview: string | null = null
  let textTruncated = false

  if (entry.isDir) {
    let dir: fs.Dir | null = null
    try {
      dir = await fsp.opendir(entry.path)
      let total = 0
      let folders = 0
      let files = 0
      for await (const item of dir) {
        total += 1
        if (item.isDirectory()) folders += 1
        else files += 1
        if (total >= INSPECT_DIR_SCAN_CAP) break
      }
      childCount = total
      folderChildCount = folders
      fileChildCount = files
    } catch {
      // Unreadable directory contents
    } finally {
      await dir?.close().catch(() => {})
    }
  } else {
    if (entry.category === 'image') {
      imageDimensions = await readImageDimensions(entry.path, entry.ext)
    }
    if (isTextPreviewable(entry.ext)) {
      let handle: fsp.FileHandle | null = null
      try {
        handle = await fsp.open(entry.path, 'r')
        const buf = Buffer.allocUnsafe(TEXT_PREVIEW_BYTES)
        const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
        const slice = buf.subarray(0, bytesRead)
        if (!slice.includes(0)) {
          textPreview = slice.toString('utf8')
          textTruncated = entry.size > TEXT_PREVIEW_BYTES
        }
      } catch {
        // Ignore unreadable text preview
      } finally {
        await handle?.close().catch(() => {})
      }
    }
  }

  const version = Math.trunc(entry.mtimeMs)
  const encodedPath = encodeURIComponent(entry.path)
  const mediaUrl =
    !entry.isDir && isStreamableMediaExt(entry.ext)
      ? `/lf/files/media?path=${encodedPath}&v=${version}`
      : null
  const thumbUrl = entry.thumbSupported
    ? `/lf/files/thumb?path=${encodedPath}&size=512&v=${version}`
    : null

  return {
    entry,
    resolvedPath,
    parentPath: getParentPath(entry.path),
    readonly,
    childCount,
    folderChildCount,
    fileChildCount,
    imageDimensions,
    textPreview,
    textTruncated,
    mediaUrl,
    thumbUrl,
  }
}
