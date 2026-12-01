import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export interface CopyHooks {
  readonly signal?: AbortSignal
  /** 每复制一块数据回调一次（用于任务进度）。 */
  readonly onBytes?: (bytes: number, currentPath: string) => void
  /** 每个目录项开始前的协作检查点；暂停任务时在这里等待。 */
  readonly checkpoint?: () => Promise<void>
  /** 无法完整复制、但不应让整项失败的情况（断链符号链接等）。 */
  readonly onWarning?: (message: string) => void
}

export interface CopyStats {
  bytes: number
  files: number
  folders: number
  warnings: number
}

const MAX_COPY_DEPTH = 64

function createStats(): CopyStats {
  return { bytes: 0, files: 0, folders: 0, warnings: 0 }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    const error = new Error('操作已取消')
    error.name = 'AbortError'
    throw error
  }
}

async function copyFileWithProgress(
  sourcePath: string,
  targetPath: string,
  hooks: CopyHooks,
  stats: CopyStats,
): Promise<void> {
  const tempPath = `${targetPath}.lfpart-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  throwIfAborted(hooks.signal)
  try {
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        stats.bytes += chunk.length
        hooks.onBytes?.(chunk.length, sourcePath)
        callback(null, chunk)
      },
    })
    await pipeline(
      fs.createReadStream(sourcePath),
      counter,
      fs.createWriteStream(tempPath, { flags: 'wx' }),
      hooks.signal ? { signal: hooks.signal } : {},
    )
    throwIfAborted(hooks.signal)
    await fsp.rename(tempPath, targetPath)
    const stat = await fsp.stat(sourcePath)
    await fsp.utimes(targetPath, stat.atime, stat.mtime).catch(() => {})
    stats.files += 1
  } catch (error) {
    await fsp.rm(tempPath, { force: true }).catch(() => {})
    throw error
  }
}

async function copySymlink(
  sourcePath: string,
  targetPath: string,
  hooks: CopyHooks,
  stats: CopyStats,
): Promise<void> {
  let linkTarget = ''
  try {
    linkTarget = await fsp.readlink(sourcePath)
    await fsp.symlink(linkTarget, targetPath)
    stats.files += 1
    return
  } catch {
    // Windows 上创建符号链接可能因权限失败：退化为复制链接指向的普通文件。
  }
  try {
    const targetStat = await fsp.stat(sourcePath)
    if (targetStat.isFile()) {
      await copyFileWithProgress(sourcePath, targetPath, hooks, stats)
      return
    }
  } catch {
    // fall through
  }
  stats.warnings += 1
  hooks.onWarning?.(`跳过无法复制的符号链接：${sourcePath}`)
}

async function copyDirectory(
  sourcePath: string,
  targetPath: string,
  hooks: CopyHooks,
  stats: CopyStats,
  depth: number,
): Promise<void> {
  if (depth > MAX_COPY_DEPTH) {
    throw new Error(`目录层级超过 ${MAX_COPY_DEPTH}，已停止复制：${sourcePath}`)
  }
  throwIfAborted(hooks.signal)
  await hooks.checkpoint?.()
  await fsp.mkdir(targetPath, { recursive: true })
  stats.folders += 1

  const dirents = await fsp.readdir(sourcePath, { withFileTypes: true })

  for (const dirent of dirents) {
    throwIfAborted(hooks.signal)
    await hooks.checkpoint?.()
    const childSource = path.join(sourcePath, dirent.name)
    const childTarget = path.join(targetPath, dirent.name)
    const isSymlink = dirent.isSymbolicLink()
    if (isSymlink) {
      await copySymlink(childSource, childTarget, hooks, stats)
      continue
    }
    if (dirent.isDirectory()) {
      await copyDirectory(childSource, childTarget, hooks, stats, depth + 1)
      continue
    }
    if (dirent.isFile()) {
      await copyFileWithProgress(childSource, childTarget, hooks, stats)
      continue
    }
    stats.warnings += 1
    hooks.onWarning?.(`跳过特殊文件：${childSource}`)
  }

  const stat = await fsp.stat(sourcePath)
  await fsp.utimes(targetPath, stat.atime, stat.mtime).catch(() => {})
}

/** 递归复制单条路径（文件、目录或符号链接），返回累计统计。 */
export async function copyEntry(
  sourcePath: string,
  targetPath: string,
  hooks: CopyHooks = {},
): Promise<CopyStats> {
  const stats = createStats()
  throwIfAborted(hooks.signal)
  await hooks.checkpoint?.()
  const stat = await fsp.lstat(sourcePath)
  if (stat.isSymbolicLink()) {
    await copySymlink(sourcePath, targetPath, hooks, stats)
  } else if (stat.isDirectory()) {
    await copyDirectory(sourcePath, targetPath, hooks, stats, 0)
  } else if (stat.isFile()) {
    await fsp.mkdir(path.dirname(targetPath), { recursive: true })
    await copyFileWithProgress(sourcePath, targetPath, hooks, stats)
  } else {
    throw new Error(`不支持复制该类型：${sourcePath}`)
  }
  return stats
}

/** 删除一条路径；Windows 只读文件先去掉只读位再重试一次。 */
export async function removeEntry(targetPath: string): Promise<void> {
  try {
    await fsp.rm(targetPath, { recursive: true, force: false, maxRetries: 2 })
  } catch (error) {
    const code = (error as { code?: string } | null)?.code
    if (code !== 'EPERM' && code !== 'EACCES') throw error
    await fsp.chmod(targetPath, 0o666).catch(() => {})
    await fsp.rm(targetPath, { recursive: true, force: false, maxRetries: 2 })
  }
}
