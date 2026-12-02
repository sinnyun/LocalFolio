import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { FolioError } from '@folio/base-contract'
import { copyEntry, removeEntry } from './copy.js'
import { normalizeBrowsePath } from './classify.js'
import { allocateUniqueName, samePath } from './names.js'

export type TransferMode = 'copy' | 'move'
export type ConflictPolicy = 'overwrite' | 'skip' | 'rename'

export interface TransferSourceMetrics {
  readonly path: string
  readonly name: string
  readonly isDir: boolean
  readonly bytes: number
  readonly files: number
  readonly folders: number
  readonly measuredComplete: boolean
}

export interface TransferCollision {
  readonly sourcePath: string
  readonly targetPath: string
  readonly isDir: boolean
}

export interface TransferPlan {
  readonly mode: TransferMode
  readonly destDir: string
  readonly sources: readonly string[]
  readonly items: readonly TransferSourceMetrics[]
  readonly collisions: readonly TransferCollision[]
  readonly blocked: ReadonlyArray<{ readonly path: string; readonly reason: string }>
  readonly totalBytes: number
  readonly totalFiles: number
  readonly totalFolders: number
  readonly complete: boolean
}

const MEASURE_MAX_ENTRIES = 20_000
const MEASURE_MAX_MS = 2500

async function measureSource(
  sourcePath: string,
  stat: fs.Stats,
  checkpoint?: () => Promise<void>,
): Promise<{
  bytes: number
  files: number
  folders: number
  complete: boolean
}> {
  if (stat.isSymbolicLink() || stat.isFile()) {
    return { bytes: stat.size, files: 1, folders: 0, complete: true }
  }
  if (!stat.isDirectory()) {
    return { bytes: 0, files: 0, folders: 0, complete: true }
  }
  const startedAt = Date.now()
  const stack: string[] = [sourcePath]
  let bytes = 0
  let files = 0
  let folders = 0
  let scanned = 0
  let complete = true
  while (stack.length > 0) {
    await checkpoint?.()
    if (Date.now() - startedAt > MEASURE_MAX_MS || scanned > MEASURE_MAX_ENTRIES) {
      complete = false
      break
    }
    const current = stack.pop()!
    let dirents: fs.Dirent[]
    try {
      dirents = await fsp.readdir(current, { withFileTypes: true })
    } catch {
      complete = false
      continue
    }
    for (const dirent of dirents) {
      scanned += 1
      if (scanned % 32 === 0) await checkpoint?.()
      if (scanned > MEASURE_MAX_ENTRIES) {
        complete = false
        break
      }
      const fullPath = path.join(current, dirent.name)
      if (dirent.isSymbolicLink()) {
        const linkStat = await fsp.lstat(fullPath).catch(() => null)
        bytes += linkStat?.size ?? 0
        files += 1
        continue
      }
      if (dirent.isDirectory()) {
        folders += 1
        stack.push(fullPath)
        continue
      }
      const fileStat = await fsp.lstat(fullPath).catch(() => null)
      if (fileStat?.isFile()) {
        files += 1
        bytes += fileStat.size
      }
    }
  }
  return { bytes, files, folders, complete }
}

function assertTargetOutsideSource(sourcePath: string, destDir: string): void {
  const source = path.resolve(sourcePath)
  const dest = path.resolve(destDir)
  const relative = path.relative(source, dest)
  if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
    throw new FolioError('invalid_target', '不能把文件夹复制或移动到它自身或它的子目录里', 400)
  }
}

/** 复制/移动前先算出目标、冲突与总量，界面据此决定是否需要弹出冲突处理。 */
export async function planTransfer(input: {
  readonly sources: readonly string[]
  readonly destDir: string
  readonly mode: TransferMode
  readonly measureDirectories?: boolean
  readonly fastSameDeviceMove?: boolean
  readonly onMeasured?: (done: number, total: number) => void
  readonly checkpoint?: () => Promise<void>
}): Promise<TransferPlan> {
  const destDir = normalizeBrowsePath(input.destDir)
  const destStat = await fsp.stat(destDir).catch(() => null)
  if (!destStat?.isDirectory()) {
    throw new FolioError('not_a_directory', `目标不是文件夹: ${destDir}`, 400)
  }

  const items: TransferSourceMetrics[] = []
  const collisions: TransferCollision[] = []
  const blocked: Array<{ path: string; reason: string }> = []
  let totalBytes = 0
  let totalFiles = 0
  let totalFolders = 0
  let complete = true

  for (const raw of input.sources) {
    await input.checkpoint?.()
    const sourcePath = normalizeBrowsePath(raw)
    const stat = await fsp.lstat(sourcePath).catch(() => null)
    if (!stat) {
      blocked.push({ path: sourcePath, reason: '源路径不存在' })
      continue
    }
    const isDir = stat.isDirectory()
    if (isDir) {
      try {
        assertTargetOutsideSource(sourcePath, destDir)
      } catch (error) {
        blocked.push({
          path: sourcePath,
          reason: error instanceof Error ? error.message : String(error),
        })
        continue
      }
    }
    const name = path.basename(sourcePath)
    const targetPath = path.join(destDir, name)
    const sameTarget = samePath(targetPath, sourcePath)
    if (sameTarget && input.mode === 'move') {
      blocked.push({ path: sourcePath, reason: '源路径与目标位置相同' })
      continue
    }
    if (sameTarget || (await fsp.lstat(targetPath).catch(() => null))) {
      collisions.push({ sourcePath, targetPath, isDir })
    }
    const skipDirectorySize = input.measureDirectories === false ||
      (input.fastSameDeviceMove && input.mode === 'move' && stat.dev === destStat.dev)
    const measured = isDir && skipDirectorySize
      ? { bytes: 0, files: 0, folders: 0, complete: false }
      : await measureSource(sourcePath, stat, input.checkpoint)
    if (!measured.complete) complete = false
    totalBytes += measured.bytes
    totalFiles += measured.files
    totalFolders += measured.folders
    items.push({
      path: sourcePath,
      name,
      isDir,
      bytes: measured.bytes,
      files: measured.files,
      folders: measured.folders,
      measuredComplete: measured.complete,
    })
    input.onMeasured?.(items.length + blocked.length, input.sources.length)
  }

  return {
    mode: input.mode,
    destDir,
    sources: input.sources.map(raw => normalizeBrowsePath(raw)),
    items,
    collisions,
    blocked,
    totalBytes,
    totalFiles,
    totalFolders,
    complete,
  }
}

export interface TransferItemResult {
  readonly sourcePath: string
  readonly targetPath: string
  readonly status: 'succeeded' | 'skipped' | 'failed'
  readonly bytes: number
  readonly files: number
  readonly folders: number
  readonly warnings: number
  readonly error: string | null
}

export interface TransferProgress {
  readonly bytes: number
  readonly totalBytes: number | null
  readonly currentFile: string
  readonly itemsDone: number
  readonly itemsTotal: number
}

export interface ExecuteTransferOptions {
  readonly sources: readonly string[]
  readonly destDir: string
  readonly mode: TransferMode
  readonly conflict: ConflictPolicy
  readonly signal?: AbortSignal
  readonly checkpoint?: () => Promise<void>
  readonly onProgress?: (progress: TransferProgress) => void
  readonly onItemStart?: (sourcePath: string) => void
  readonly onItemFinished?: (result: TransferItemResult) => void
  readonly onInvalidate?: (dirPath: string) => void
  readonly totalBytesHint?: number | null
}

export interface TransferResult {
  readonly items: readonly TransferItemResult[]
  readonly bytes: number
  readonly files: number
  readonly folders: number
  readonly warnings: number
}

export async function executeTransfer(options: ExecuteTransferOptions): Promise<TransferResult> {
  const results: TransferItemResult[] = []
  let totalBytes = 0
  let totalFiles = 0
  let totalFolders = 0
  let totalWarnings = 0
  let bytesDone = 0

  const report = (currentFile: string): void => {
    options.onProgress?.({
      bytes: bytesDone,
      totalBytes: options.totalBytesHint ?? null,
      currentFile,
      itemsDone: results.length,
      itemsTotal: options.sources.length,
    })
  }

  for (const raw of options.sources) {
    options.signal?.throwIfAborted()
    await options.checkpoint?.()
    const sourcePath = normalizeBrowsePath(raw)
    const name = path.basename(sourcePath)
    let targetPath = path.join(options.destDir, name)
    let bytes = 0
    let files = 0
    let folders = 0
    let warnings = 0

    try {
      const stat = await fsp.lstat(sourcePath)
      options.onItemStart?.(sourcePath)
      if (stat.isDirectory()) {
        assertTargetOutsideSource(sourcePath, options.destDir)
      }
      const sameTarget = samePath(sourcePath, targetPath)
      if (sameTarget && options.mode === 'move') {
        results.push({
          sourcePath,
          targetPath,
          status: 'skipped',
          bytes: 0,
          files: 0,
          folders: 0,
          warnings: 0,
          error: '源路径与目标位置相同',
        })
        continue
      }

      const existing = sameTarget ? stat : await fsp.lstat(targetPath).catch(() => null)
      if (existing) {
        if (options.conflict === 'skip') {
          results.push({
            sourcePath,
            targetPath,
            status: 'skipped',
            bytes: 0,
            files: 0,
            folders: 0,
            warnings: 0,
            error: '目标已存在，按「跳过」处理',
          })
          continue
        }
        if (options.conflict === 'rename') {
          const desired = await allocateUniqueName(options.destDir, name)
          targetPath = path.join(options.destDir, desired)
        } else if (sameTarget) {
          results.push({
            sourcePath,
            targetPath,
            status: 'failed',
            bytes: 0,
            files: 0,
            folders: 0,
            warnings: 0,
            error: '不能用源文件覆盖它自身',
          })
          continue
        } else {
          await removeEntry(targetPath)
        }
      }

      report(sourcePath)
      if (options.mode === 'move') {
        try {
          await fsp.rename(sourcePath, targetPath)
          bytes = stat.isFile() || stat.isSymbolicLink() ? stat.size : 0
          files = stat.isFile() || stat.isSymbolicLink() ? 1 : 0
          folders = stat.isDirectory() ? 1 : 0
        } catch (error) {
          const code = (error as { code?: string } | null)?.code
          if (code !== 'EXDEV') throw error
          // 跨卷移动：先完整复制，再移除源。
          const stats = await copyEntry(sourcePath, targetPath, {
            signal: options.signal,
            checkpoint: options.checkpoint,
            onBytes: chunk => {
              bytesDone += chunk
              report(sourcePath)
            },
          })
          bytes += stats.bytes
          files += stats.files
          folders += stats.folders
          warnings += stats.warnings
          await removeEntry(sourcePath)
        }
      } else {
        const stats = await copyEntry(sourcePath, targetPath, {
          signal: options.signal,
          checkpoint: options.checkpoint,
          onBytes: chunk => {
            bytesDone += chunk
            report(sourcePath)
          },
        })
        bytes += stats.bytes
        files += stats.files
        folders += stats.folders
        warnings += stats.warnings
      }

      totalBytes += bytes
      totalFiles += files
      totalFolders += folders
      totalWarnings += warnings
      const result: TransferItemResult = {
        sourcePath,
        targetPath,
        status: 'succeeded',
        bytes,
        files,
        folders,
        warnings,
        error: null,
      }
      results.push(result)
      options.onItemFinished?.(result)
      options.onInvalidate?.(path.dirname(targetPath))
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw error
      const result: TransferItemResult = {
        sourcePath,
        targetPath,
        status: 'failed',
        bytes,
        files,
        folders,
        warnings,
        error: error instanceof Error ? error.message : String(error),
      }
      results.push(result)
      options.onItemFinished?.(result)
    }
  }

  report('')
  return {
    items: results,
    bytes: totalBytes,
    files: totalFiles,
    folders: totalFolders,
    warnings: totalWarnings,
  }
}
