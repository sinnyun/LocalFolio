import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  FolioError,
  isProjectArchiveArtifactName,
  isProjectArchiveVolumeFileName,
  observeTask,
  type FolioNativeService,
  type FolioTasksService,
  type TemporaryProjectThumbSource,
} from '@folio/base-contract'
import type { ArchiveToolManager } from './archive-tool.js'
import type { ArchiveSourceDisposal } from './types.js'
import { META_DIR_NAME, createZpaqfranzRunner, type ArchiveCliRunner } from './zpaq-runner.js'

export {
  buildDefaultArchiveFileName,
  compressionMethodToArg,
  createZpaqfranzRunner,
  formatChunkSizeArg,
  resolveArchiveReadFileName,
  resolveArchiveReadPath,
  sanitizeArchiveSegment,
} from './zpaq-runner.js'
export type { ArchiveCliRunner, MountedArchiveHandle } from './zpaq-runner.js'

export interface ArchiveArtifactFile {
  readonly name: string
  readonly absPath: string
  readonly size: number
}

export interface ArchiveArtifactSet {
  readonly allFiles: readonly ArchiveArtifactFile[]
  readonly volumeFiles: readonly ArchiveArtifactFile[]
  readonly transientFiles: readonly ArchiveArtifactFile[]
  readonly totalBytes: number
  readonly primaryRevealPath: string | null
}

function normalizePath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.includes('\0')) return ''
  const resolved = path.resolve(trimmed)
  if (/^[a-z]:\\/.test(resolved)) {
    return `${resolved[0]!.toUpperCase()}${resolved.slice(1)}`
  }
  return resolved
}

export async function listArchiveArtifacts(
  projectPath: string,
  archiveFileName: string,
): Promise<ArchiveArtifactSet> {
  const entries = await fsp.readdir(projectPath, { withFileTypes: true }).catch(() => [])
  const allFiles: ArchiveArtifactFile[] = []
  const volumeFiles: ArchiveArtifactFile[] = []
  const transientFiles: ArchiveArtifactFile[] = []

  for (const entry of entries) {
    if (!entry.isFile()) continue
    if (!isProjectArchiveArtifactName(entry.name, archiveFileName)) continue
    const absPath = normalizePath(path.join(projectPath, entry.name))
    const st = await fsp.stat(absPath).catch(() => null)
    if (!st?.isFile()) continue
    const item: ArchiveArtifactFile = { name: entry.name, absPath, size: st.size }
    const lower = entry.name.toLowerCase()
    if (lower.endsWith('.tmp') || lower.endsWith('.spaz')) {
      transientFiles.push(item)
      continue
    }
    allFiles.push(item)
    if (isProjectArchiveVolumeFileName(entry.name, archiveFileName)) {
      volumeFiles.push(item)
    }
  }

  const byName = (a: ArchiveArtifactFile, b: ArchiveArtifactFile) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  allFiles.sort(byName)
  volumeFiles.sort(byName)
  transientFiles.sort(byName)

  const totalBytes = allFiles.reduce((acc, f) => acc + f.size, 0)
  const primaryRevealPath = volumeFiles[0]?.absPath ?? allFiles[0]?.absPath ?? null
  return {
    allFiles,
    volumeFiles,
    transientFiles,
    totalBytes,
    primaryRevealPath,
  }
}

function isPathInside(rootDir: string, candidatePath: string): boolean {
  const normRoot = normalizePath(rootDir)
  const normCand = normalizePath(candidatePath)
  if (!normRoot || !normCand) return false
  const rel =
    process.platform === 'win32'
      ? path.relative(normRoot.toLowerCase(), normCand.toLowerCase())
      : path.relative(normRoot, normCand)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

export interface ProjectArchiveService {
  extractTemporaryThumbSource(options: {
    readonly projectPath: string
    readonly archiveFileName: string
    readonly relPath: string
    readonly signal?: AbortSignal
  }): Promise<TemporaryProjectThumbSource>
  readonly runner: ArchiveCliRunner
  listArchiveArtifacts(projectPath: string, archiveFileName: string): Promise<ArchiveArtifactSet>
  collectTopLevelPackEntries(projectPath: string, archiveFileName: string): Promise<string[]>
  disposeSourceEntries(
    projectPath: string,
    entries: readonly string[],
    mode: ArchiveSourceDisposal,
  ): Promise<number>
  removeFilesAndPruneDirs(
    projectPath: string,
    relPaths: readonly string[],
    mode: ArchiveSourceDisposal,
  ): Promise<number>
  ensureExtractedFile(options: {
    readonly projectPath: string
    readonly projectId: string
    readonly projectName?: string
    readonly archiveFileName: string
    readonly relPath: string
    readonly thumbKey: string
    readonly signal?: AbortSignal
  }): Promise<string>
  extractFileInPlace(options: {
    readonly projectPath: string
    readonly archiveFileName: string
    readonly relPath: string
    readonly signal?: AbortSignal
  }): Promise<{
    readonly extractedPath: string
    readonly alreadyOnDisk: boolean
    readonly fingerprint: string
  }>
  extractFileToDestination(options: {
    readonly projectPath: string
    readonly archiveFileName: string
    readonly relPath: string
    readonly destDir: string
    readonly signal?: AbortSignal
  }): Promise<string>
  exportArchiveToDestination(options: {
    readonly projectPath: string
    readonly archiveFileName: string
    readonly destDir: string
    readonly metaDirectory?: string | null
  }): Promise<{
    readonly exportedPath: string
    readonly exportedFiles: readonly string[]
    readonly exportedMetaDirectory?: string
  }>
}

export function createProjectArchiveService(options: {
  readonly toolManager: ArchiveToolManager
  readonly native: FolioNativeService
  readonly runner?: ArchiveCliRunner
  readonly tasks?: FolioTasksService
}): ProjectArchiveService {
  const { toolManager, native } = options
  const runner = options.runner ?? createZpaqfranzRunner()
  const inflightExtracts = new Map<string, Promise<string>>()

  const ensureArchivePresent = async (
    projectPath: string,
    archiveFileName: string,
  ): Promise<ArchiveArtifactSet> => {
    const artifacts = await listArchiveArtifacts(projectPath, archiveFileName)
    if (artifacts.volumeFiles.length === 0) {
      throw new FolioError('archive_missing', `归档包不存在: ${archiveFileName}`, 404)
    }
    return artifacts
  }

  const extractTemporaryThumbSource: ProjectArchiveService['extractTemporaryThumbSource'] = async opts => {
    opts.signal?.throwIfAborted()
    if (!isPathInside(opts.projectPath, path.resolve(opts.projectPath, opts.relPath))) {
      throw new FolioError('forbidden_path', '非法归档文件路径', 403)
    }
    const binaryPath = await toolManager.requireActiveBinary()
    await ensureArchivePresent(opts.projectPath, opts.archiveFileName)
    const root = path.join(path.dirname(toolManager.extractCacheDir), 'thumb-sources')
    await fsp.mkdir(root, { recursive: true })
    const resolvedRoot = await fsp.realpath(root)
    const dir = await fsp.mkdtemp(path.join(resolvedRoot, 'item-'))
    const release = async (): Promise<void> => {
      const resolvedDir = await fsp.realpath(dir).catch(err => {
        if (err.code === 'ENOENT') return null
        throw err
      })
      if (resolvedDir === dir && path.dirname(resolvedDir) === resolvedRoot) {
        await fsp.rm(resolvedDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
      }
    }
    const localPath = path.join(dir, path.basename(opts.relPath))
    try {
      await runner.extractFile({
        binaryPath,
        archiveAbsPath: normalizePath(path.join(opts.projectPath, opts.archiveFileName)),
        relPath: opts.relPath,
        destFilePath: localPath,
        signal: opts.signal,
      })
      return { localPath, release }
    } catch (err) {
      await release()
      throw err
    }
  }

  const collectTopLevelPackEntries = async (
    projectPath: string,
    archiveFileName: string,
  ): Promise<string[]> => {
    const dirEntries = await fsp.readdir(projectPath, { withFileTypes: true })
    const entries: string[] = []
    for (const entry of dirEntries) {
      if (entry.isSymbolicLink()) continue
      const lower = entry.name.toLowerCase()
      if (lower === META_DIR_NAME.toLowerCase()) continue
      if (isProjectArchiveArtifactName(entry.name, archiveFileName)) continue
      if (
        lower === 'thumbs.db' ||
        lower === 'desktop.ini' ||
        lower === '.ds_store' ||
        lower.startsWith('~$') ||
        lower.endsWith('.tmp') ||
        lower.endsWith('.spaz')
      ) {
        continue
      }
      entries.push(entry.name)
    }
    return entries
  }

  const disposeSourceEntries = async (
    projectPath: string,
    entries: readonly string[],
    mode: ArchiveSourceDisposal,
  ): Promise<number> => {
    if (mode === 'keep' || entries.length === 0) return 0
    const absPaths = entries
      .map(name => normalizePath(path.join(projectPath, name)))
      .filter(abs => isPathInside(projectPath, abs))
    if (absPaths.length === 0) return 0

    if (mode === 'recycle' && native.recyclePaths) {
      try {
        const res = await native.recyclePaths(absPaths)
        return res.recycled
      } catch {
        // Keep sources if the OS recycle bridge fails; the verified archive remains valid.
        return 0
      }
    }

    let removed = 0
    for (const abs of absPaths) {
      try {
        await fsp.rm(abs, { recursive: true, force: true })
        removed += 1
      } catch {
        // One undeletable source must not prevent disposal of its siblings.
      }
    }
    return removed
  }

  const ensureExtractedFile: ProjectArchiveService['ensureExtractedFile'] = async opts => {
    const safeName = path.basename(opts.relPath)
    const keySlice = opts.thumbKey.slice(0, 12) || 'file'
    const cacheTarget = path.join(toolManager.extractCacheDir, opts.projectId, keySlice, safeName)

    try {
      const st = await fsp.stat(cacheTarget)
      if (st.isFile() && st.size > 0) {
        const now = new Date()
        await fsp.utimes(cacheTarget, now, now).catch(() => {})
        return cacheTarget
      }
    } catch {
      // Cache miss
    }

    const inflightKey = `${opts.projectId}|${keySlice}|${opts.relPath}`
    const existing = inflightExtracts.get(inflightKey)
    if (existing) return existing

    const promise = observeTask(options.tasks, {
      scope: 'projects',
      key: `extract:${opts.projectId}`,
      title: `归档文件提取：${opts.projectName ?? opts.projectId}`,
      item: opts.relPath,
      meta: { projectId: opts.projectId, projectName: opts.projectName },
      signal: opts.signal,
    }, async () => {
      const binaryPath = await toolManager.requireActiveBinary()
      await ensureArchivePresent(opts.projectPath, opts.archiveFileName)
      const archiveAbsPath = normalizePath(path.join(opts.projectPath, opts.archiveFileName))

      const dir = path.dirname(cacheTarget)
      await fsp.mkdir(dir, { recursive: true })
      const tmpDest = `${cacheTarget}.${crypto.randomUUID().slice(0, 8)}.tmp`
      try {
        await runner.extractFile({
          binaryPath,
          archiveAbsPath,
          relPath: opts.relPath,
          destFilePath: tmpDest,
          signal: opts.signal,
        })
        await fsp.rename(tmpDest, cacheTarget)
      } catch (err) {
        await fsp.unlink(tmpDest).catch(() => {})
        throw err
      }

      void toolManager.pruneExtractCache(cacheTarget).catch(() => {})
      return cacheTarget
    }).finally(() => {
      inflightExtracts.delete(inflightKey)
    })

    inflightExtracts.set(inflightKey, promise)
    return promise
  }

  const extractFileToDestination: ProjectArchiveService['extractFileToDestination'] = async opts => {
    const safeBase = path.basename(opts.relPath)
    const destPath = normalizePath(path.join(opts.destDir, safeBase))
    if (!destPath) {
      throw new FolioError('invalid_path', '目标保存路径无效', 400)
    }

    const liveAbs = normalizePath(path.join(opts.projectPath, opts.relPath))
    const liveStat = await fsp.stat(liveAbs).catch(() => null)
    if (liveStat?.isFile()) {
      await fsp.mkdir(opts.destDir, { recursive: true })
      if (liveAbs.toLowerCase() !== destPath.toLowerCase()) {
        await fsp.copyFile(liveAbs, destPath)
      }
      return destPath
    }

    const binaryPath = await toolManager.requireActiveBinary()
    await ensureArchivePresent(opts.projectPath, opts.archiveFileName)
    const archiveAbsPath = normalizePath(path.join(opts.projectPath, opts.archiveFileName))

    await runner.extractFile({
      binaryPath,
      archiveAbsPath,
      relPath: opts.relPath,
      destFilePath: destPath,
      signal: opts.signal,
    })
    return destPath
  }

  const exportArchiveToDestination: ProjectArchiveService['exportArchiveToDestination'] = async opts => {
    const artifacts = await ensureArchivePresent(opts.projectPath, opts.archiveFileName)
    const normalizedDestDir = normalizePath(opts.destDir)
    if (!normalizedDestDir) {
      throw new FolioError('invalid_path', '导出目录路径无效', 400)
    }

    await fsp.mkdir(normalizedDestDir, { recursive: true })
    if (opts.metaDirectory) {
      // A library discovers a portable project as one directory containing its
      // archive artifacts and metadata. Separate directories avoid collisions between exports.
      const stem = path.basename(opts.projectPath) || 'LocalFolio'
      const bundle = await fsp.mkdtemp(path.join(normalizedDestDir, `${stem}-`))
      const exportedMetaDirectory = path.join(bundle, '.folio-meta')
      try {
        await fsp.cp(opts.metaDirectory, exportedMetaDirectory, {
          recursive: true,
          filter: async source => {
            const entry = await fsp.lstat(source)
            return entry.isDirectory() || entry.isFile()
          },
        })
        const result = await exportArchiveToDestination({ ...opts, destDir: bundle, metaDirectory: null })
        return { ...result, exportedMetaDirectory }
      } catch (error) {
        await fsp.rm(bundle, { recursive: true, force: true }).catch(() => {})
        throw error
      }
    }
    const exportedFiles: string[] = []

    for (const file of artifacts.allFiles) {
      const destPath = normalizePath(path.join(normalizedDestDir, path.basename(file.name)))
      if (file.absPath.toLowerCase() === destPath.toLowerCase()) {
        exportedFiles.push(destPath)
        continue
      }
      const tmpDest = `${destPath}.${crypto.randomUUID().slice(0, 8)}.tmp`
      try {
        await fsp.copyFile(file.absPath, tmpDest)
        await fsp.rename(tmpDest, destPath)
        exportedFiles.push(destPath)
      } catch (err) {
        await fsp.unlink(tmpDest).catch(() => {})
        throw err
      }
    }

    const exportedPath = exportedFiles[0] ?? normalizePath(path.join(normalizedDestDir, path.basename(opts.archiveFileName)))
    return { exportedPath, exportedFiles }
  }

  const removeEmptyParentDirs = async (projectPath: string, startDir: string): Promise<void> => {
    const normRoot = normalizePath(projectPath).toLowerCase()
    const metaDirLower = normalizePath(path.join(projectPath, META_DIR_NAME)).toLowerCase()
    let current = normalizePath(startDir)

    while (current) {
      const currentLower = current.toLowerCase()
      if (currentLower === normRoot || currentLower === metaDirLower) break
      if (!isPathInside(projectPath, current)) break
      try {
        const remaining = await fsp.readdir(current)
        if (remaining.length > 0) break
        await fsp.rmdir(current)
        current = normalizePath(path.dirname(current))
      } catch {
        break
      }
    }
  }

  const removeFilesAndPruneDirs: ProjectArchiveService['removeFilesAndPruneDirs'] = async (
    projectPath,
    relPaths,
    mode,
  ) => {
    if (mode === 'keep' || relPaths.length === 0) return 0
    const absPaths: string[] = []
    for (const rel of relPaths) {
      const target = normalizePath(path.join(projectPath, ...rel.split('/')))
      if (!isPathInside(projectPath, target)) continue
      const st = await fsp.stat(target).catch(() => null)
      if (st?.isFile()) absPaths.push(target)
    }
    if (absPaths.length === 0) return 0

    let removed = 0
    if (mode === 'recycle' && native.recyclePaths) {
      try {
        const res = await native.recyclePaths(absPaths)
        removed = res.recycled
      } catch {
        // The archive is already verified and registered; a recycle failure must leave
        // the source files in place without turning the archive operation into a failure.
      }
    } else {
      for (const abs of absPaths) {
        try {
          await fsp.unlink(abs)
          removed += 1
        } catch {
          // Keep an undeleted source file; callers can inspect the remaining files.
        }
      }
    }

    const parentDirs = new Set(absPaths.map(p => path.dirname(p)))
    for (const dir of parentDirs) {
      await removeEmptyParentDirs(projectPath, dir)
    }
    return removed
  }

  const extractFileInPlace: ProjectArchiveService['extractFileInPlace'] = async opts => {
    const posixRel = opts.relPath.split(path.sep).join('/')
    const targetPath = normalizePath(path.join(opts.projectPath, ...posixRel.split('/')))
    if (!isPathInside(opts.projectPath, targetPath)) {
      throw new FolioError('forbidden_path', '拒绝越权路径访问', 403)
    }

    const existingStat = await fsp.stat(targetPath).catch(() => null)
    if (existingStat?.isFile()) {
      return {
        extractedPath: targetPath,
        alreadyOnDisk: true,
        fingerprint: `${existingStat.size}:${Math.trunc(existingStat.mtimeMs)}`,
      }
    }

    const binaryPath = await toolManager.requireActiveBinary()
    await ensureArchivePresent(opts.projectPath, opts.archiveFileName)
    const archiveAbsPath = normalizePath(path.join(opts.projectPath, opts.archiveFileName))

    const targetDir = path.dirname(targetPath)
    await fsp.mkdir(targetDir, { recursive: true })
    const tmpDest = `${targetPath}.${crypto.randomUUID().slice(0, 8)}.tmp`
    try {
      await runner.extractFile({
        binaryPath,
        archiveAbsPath,
        relPath: posixRel,
        destFilePath: tmpDest,
        signal: opts.signal,
      })
      await fsp.rename(tmpDest, targetPath)
    } catch (err) {
      await fsp.unlink(tmpDest).catch(() => {})
      throw err
    }

    const st = await fsp.stat(targetPath)
    return {
      extractedPath: targetPath,
      alreadyOnDisk: false,
      fingerprint: `${st.size}:${Math.trunc(st.mtimeMs)}`,
    }
  }

  return {
    runner,
    listArchiveArtifacts,
    collectTopLevelPackEntries,
    disposeSourceEntries,
    removeFilesAndPruneDirs,
    ensureExtractedFile,
    extractTemporaryThumbSource,
    extractFileInPlace,
    extractFileToDestination,
    exportArchiveToDestination,
  }
}
