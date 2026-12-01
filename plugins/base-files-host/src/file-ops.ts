import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { FolioError, type FolioNativeService } from '@folio/base-contract'
import { normalizeBrowsePath } from './classify.js'
import { copyEntry, removeEntry } from './copy.js'
import { buildFileEntry } from './fs-ops.js'
import {
  allocateUniqueName,
  assertEntryName,
  buildBatchName,
  buildCopyName,
  samePath,
  splitFileName,
} from './names.js'
import type { FileEntry } from './types.js'

export interface BatchRenameInput {
  readonly paths: readonly string[]
  readonly pattern: string
  readonly startIndex?: number
}

export interface RenameResult {
  readonly renamed: ReadonlyArray<{ readonly oldPath: string; readonly newPath: string }>
}

export interface FolderStats {
  readonly bytes: number
  readonly files: number
  readonly folders: number
  readonly truncated: boolean
}

export interface FileProperties {
  readonly entry: FileEntry
  readonly resolvedPath: string
  readonly readonly: boolean
  readonly folderStats: FolderStats | null
}

function protectedRoots(): string[] {
  const roots: string[] = [os.homedir()]
  const env = process.env
  const homeParent = path.dirname(os.homedir())
  if (path.basename(homeParent).toLowerCase() === 'users') roots.push(homeParent)
  for (const key of ['SystemRoot', 'windir', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData']) {
    const value = env[key]
    if (value) roots.push(value)
  }
  return roots.map(item => path.resolve(item))
}

/**
 * 拒绝碰触盘根与系统目录。界面上的删除/重命名/移动都会先过这一关，
 * 避免一次误操作把整个用户目录或系统目录交给回收站。
 */
export function assertMutablePath(targetPath: string, action: string): string {
  const normalized = normalizeBrowsePath(targetPath)
  if (!normalized) {
    throw new FolioError('invalid_path', '路径不能为空', 400)
  }
  const parsed = path.parse(normalized)
  if (parsed.dir === normalized || normalized === parsed.root) {
    throw new FolioError('protected_path', `不能${action}磁盘根目录：${normalized}`, 403)
  }
  for (const root of protectedRoots()) {
    if (samePath(root, normalized)) {
      throw new FolioError('protected_path', `不能${action}系统或用户根目录：${normalized}`, 403)
    }
  }
  return normalized
}

async function assertDirectory(dirPath: string): Promise<string> {
  const normalized = normalizeBrowsePath(dirPath)
  const stat = await fsp.stat(normalized).catch(() => null)
  if (!stat?.isDirectory()) {
    throw new FolioError('not_a_directory', `目标不是文件夹: ${normalized}`, 400)
  }
  return normalized
}

export async function createFolder(dirPath: string, rawName: string): Promise<FileEntry> {
  const parent = await assertDirectory(dirPath)
  const name = assertEntryName(rawName)
  const targetPath = path.join(parent, name)
  try {
    await fsp.mkdir(targetPath)
  } catch (error) {
    const code = (error as { code?: string } | null)?.code
    if (code === 'EEXIST') {
      throw new FolioError('name_exists', `同名文件或文件夹已存在: ${name}`, 409)
    }
    throw error
  }
  const entry = await buildFileEntry(targetPath, name)
  if (!entry) throw new FolioError('fs_error', `无法读取新建文件夹: ${targetPath}`, 500)
  return entry
}

export async function createFile(
  dirPath: string,
  rawName: string,
  content = '',
): Promise<FileEntry> {
  const parent = await assertDirectory(dirPath)
  const name = assertEntryName(rawName)
  const targetPath = path.join(parent, name)
  let handle: fsp.FileHandle | null = null
  try {
    handle = await fsp.open(targetPath, 'wx')
    if (content) await handle.writeFile(content, 'utf8')
  } catch (error) {
    const code = (error as { code?: string } | null)?.code
    if (code === 'EEXIST') {
      throw new FolioError('name_exists', `同名文件或文件夹已存在: ${name}`, 409)
    }
    throw error
  } finally {
    await handle?.close().catch(() => {})
  }
  const entry = await buildFileEntry(targetPath, name)
  if (!entry) throw new FolioError('fs_error', `无法读取新建文件: ${targetPath}`, 500)
  return entry
}

export async function renameEntry(
  targetPath: string,
  rawNewName: string,
): Promise<{ entry: FileEntry; oldPath: string }> {
  const sourcePath = assertMutablePath(targetPath, '重命名')
  const newName = assertEntryName(rawNewName)
  const parentPath = path.dirname(sourcePath)
  const nextPath = path.join(parentPath, newName)

  if (samePath(sourcePath, nextPath) && path.basename(sourcePath) === newName) {
    const entry = await buildFileEntry(sourcePath, newName)
    if (!entry) throw new FolioError('not_found', `路径不存在: ${sourcePath}`, 404)
    return { entry, oldPath: sourcePath }
  }

  const existing = await fsp.lstat(nextPath).catch(() => null)
  if (existing) {
    throw new FolioError('name_exists', `同名文件或文件夹已存在: ${newName}`, 409)
  }

  try {
    if (samePath(sourcePath, nextPath)) {
      // Windows 仅大小写变化的重命名需要经过一个临时名。
      const tempPath = path.join(parentPath, `.lfrename-${Date.now().toString(36)}`)
      await fsp.rename(sourcePath, tempPath)
      await fsp.rename(tempPath, nextPath)
    } else {
      await fsp.rename(sourcePath, nextPath)
    }
  } catch (error) {
    const code = (error as { code?: string } | null)?.code
    if (code === 'ENOENT') {
      throw new FolioError('not_found', `路径不存在: ${sourcePath}`, 404)
    }
    throw error
  }

  const entry = await buildFileEntry(nextPath, newName)
  if (!entry) throw new FolioError('fs_error', `无法读取重命名后的路径: ${nextPath}`, 500)
  return { entry, oldPath: sourcePath }
}

export async function duplicateEntries(
  rawPaths: readonly string[],
): Promise<{ created: readonly FileEntry[]; failed: ReadonlyArray<{ path: string; error: string }> }> {
  const created: FileEntry[] = []
  const failed: Array<{ path: string; error: string }> = []
  for (const raw of rawPaths) {
    try {
      const sourcePath = normalizeBrowsePath(raw)
      const parentPath = path.dirname(sourcePath)
      const baseName = path.basename(sourcePath)
      let candidate = buildCopyName(baseName, 1)
      candidate = await allocateUniqueName(parentPath, candidate)
      const targetPath = path.join(parentPath, candidate)
      await copyEntry(sourcePath, targetPath)
      const entry = await buildFileEntry(targetPath, candidate)
      if (entry) created.push(entry)
    } catch (error) {
      failed.push({
        path: raw,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return { created, failed }
}

export interface RecycleResult {
  readonly requested: number
  readonly recycled: number
  readonly failed: readonly string[]
}

export async function recycleEntries(
  rawPaths: readonly string[],
  native: FolioNativeService | undefined,
): Promise<RecycleResult> {
  const targets = rawPaths.map(raw => assertMutablePath(raw, '删除'))
  const existing: string[] = []
  for (const target of targets) {
    if (await fsp.lstat(target).catch(() => null)) existing.push(target)
  }
  if (existing.length === 0) {
    return { requested: rawPaths.length, recycled: 0, failed: [...targets] }
  }

  if (native?.recyclePaths) {
    const result = await native.recyclePaths(existing)
    const recycled = Math.min(result.recycled, existing.length)
    const failed = recycled >= existing.length ? [] : existing.slice(recycled)
    return { requested: rawPaths.length, recycled, failed }
  }

  let recycled = 0
  const failed: string[] = []
  for (const target of existing) {
    try {
      await removeEntry(target)
      recycled += 1
    } catch {
      failed.push(target)
    }
  }
  return { requested: rawPaths.length, recycled, failed }
}

export async function deleteEntriesPermanently(
  rawPaths: readonly string[],
): Promise<{ deleted: number; failed: readonly string[] }> {
  const targets = rawPaths.map(raw => assertMutablePath(raw, '永久删除'))
  let deleted = 0
  const failed: string[] = []
  for (const target of targets) {
    try {
      await removeEntry(target)
      deleted += 1
    } catch {
      failed.push(target)
    }
  }
  return { deleted, failed }
}

export async function setHiddenState(
  rawPaths: readonly string[],
  hidden: boolean,
  native: FolioNativeService | undefined,
): Promise<{ updated: number; failed: readonly string[] }> {
  if (!native?.setHiddenAttribute) {
    throw new FolioError('native_unavailable', '当前平台不支持修改隐藏属性', 503)
  }
  let updated = 0
  const failed: string[] = []
  for (const raw of rawPaths) {
    const target = normalizeBrowsePath(raw)
    try {
      const ok = await native.setHiddenAttribute(target, hidden)
      if (ok) updated += 1
      else failed.push(target)
    } catch {
      failed.push(target)
    }
  }
  return { updated, failed }
}

export async function batchRenameEntries(input: BatchRenameInput): Promise<RenameResult> {
  const sources = input.paths.map(raw => assertMutablePath(raw, '重命名'))
  const pattern = input.pattern.trim()
  if (!pattern) {
    throw new FolioError('invalid_pattern', '重命名模板不能为空', 400)
  }
  const startIndex = Math.max(1, input.startIndex ?? 1)
  const now = new Date()
  const targets: Array<{ source: string; target: string; name: string }> = []
  const seen = new Set<string>()

  for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index]!
    const baseName = path.basename(source)
    const parts = splitFileName(baseName)
    const parent = path.basename(path.dirname(source))
    const name = assertEntryName(
      buildBatchName(pattern, {
        name: parts.stem,
        ext: parts.ext,
        index: startIndex + index,
        parent,
        date: now,
      }),
    )
    const key = name.toLowerCase()
    if (seen.has(key)) {
      throw new FolioError('name_conflict', `模板生成了重复名称: ${name}`, 409)
    }
    seen.add(key)
    targets.push({ source, target: path.join(path.dirname(source), name), name })
  }

  const sourceKeys = new Set(sources.map(item => path.resolve(item).toLowerCase()))
  for (const item of targets) {
    if (samePath(item.source, item.target) && path.basename(item.source) === item.name) continue
    if (sourceKeys.has(path.resolve(item.target).toLowerCase())) continue
    if (await fsp.lstat(item.target).catch(() => null)) {
      throw new FolioError('name_conflict', `目标名称已存在: ${item.name}`, 409)
    }
  }

  // 两阶段重命名：先全部改成临时名，避免 A→B、B→A 这类交换互相覆盖。
  const staged: Array<{ temp: string; target: string; source: string }> = []
  const renamed: Array<{ oldPath: string; newPath: string }> = []
  try {
    for (const item of targets) {
      if (samePath(item.source, item.target) && path.basename(item.source) === item.name) {
        renamed.push({ oldPath: item.source, newPath: item.source })
        continue
      }
      const temp = path.join(
        path.dirname(item.source),
        `.lfrename-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
      )
      await fsp.rename(item.source, temp)
      staged.push({ temp, target: item.target, source: item.source })
    }
    for (const item of staged) {
      await fsp.rename(item.temp, item.target)
      renamed.push({ oldPath: item.source, newPath: item.target })
    }
  } catch (error) {
    // 尽量把已经改名/暂存的项还原，失败项保持临时名并在错误里说明。
    for (const item of staged.reverse()) {
      const current = await fsp.lstat(item.target).catch(() => null)
      try {
        await fsp.rename(current ? item.target : item.temp, item.source)
      } catch {
        // ignore rollback failure
      }
    }
    throw new FolioError(
      'batch_rename_failed',
      `批量重命名未完成：${error instanceof Error ? error.message : String(error)}`,
      500,
    )
  }

  return { renamed }
}

export async function computeFolderStats(
  dirPath: string,
  options: { readonly maxEntries?: number; readonly maxMs?: number } = {},
): Promise<FolderStats> {
  const root = await assertDirectory(dirPath)
  const maxEntries = options.maxEntries ?? 100_000
  const maxMs = options.maxMs ?? 4000
  const startedAt = Date.now()
  const stack: string[] = [root]
  let bytes = 0
  let files = 0
  let folders = 0
  let scanned = 0
  let truncated = false

  while (stack.length > 0) {
    if (Date.now() - startedAt > maxMs) {
      truncated = true
      break
    }
    const current = stack.pop()!
    let dirents: fs.Dirent[]
    try {
      dirents = await fsp.readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const dirent of dirents) {
      scanned += 1
      if (scanned > maxEntries) {
        truncated = true
        break
      }
      const fullPath = path.join(current, dirent.name)
      if (dirent.isDirectory()) {
        folders += 1
        stack.push(fullPath)
        continue
      }
      if (dirent.isSymbolicLink()) continue
      const stat = await fsp.lstat(fullPath).catch(() => null)
      if (stat?.isFile()) {
        files += 1
        bytes += stat.size
      }
    }
    if (scanned > maxEntries) break
  }

  return { bytes, files, folders, truncated }
}

export async function getFileProperties(
  targetPath: string,
  options: { readonly includeFolderStats?: boolean } = {},
): Promise<FileProperties> {
  const normalized = normalizeBrowsePath(targetPath)
  const entry = await buildFileEntry(normalized, path.basename(normalized))
  if (!entry) {
    throw new FolioError('not_found', `路径不存在: ${normalized}`, 404)
  }
  let resolvedPath = normalized
  try {
    resolvedPath = normalizeBrowsePath(await fsp.realpath(normalized))
  } catch {
    // keep normalized path
  }
  let readonly = false
  try {
    await fsp.access(normalized, fs.constants.W_OK)
  } catch {
    readonly = true
  }
  const folderStats =
    entry.isDir && options.includeFolderStats ? await computeFolderStats(normalized) : null
  return { entry, resolvedPath, readonly, folderStats }
}

export async function hashFile(
  targetPath: string,
  algorithm: 'sha256' | 'md5' = 'sha256',
): Promise<{ algorithm: string; hash: string; bytes: number }> {
  const normalized = normalizeBrowsePath(targetPath)
  const stat = await fsp.stat(normalized).catch(() => null)
  if (!stat?.isFile()) {
    throw new FolioError('not_a_file', `目标不是文件: ${normalized}`, 400)
  }
  const maxBytes = 4 * 1024 * 1024 * 1024
  if (stat.size > maxBytes) {
    throw new FolioError('file_too_large', '文件超过 4 GB，未计算校验值', 413)
  }
  const hash = createHash(algorithm)
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(normalized)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve())
  })
  return { algorithm, hash: hash.digest('hex'), bytes: stat.size }
}

export async function openWithDefaultApp(
  targetPath: string,
  native: FolioNativeService | undefined,
): Promise<{ openedPath: string }> {
  if (!native?.openPath) {
    throw new FolioError('native_unavailable', '基础桌面原生服务未就绪', 503)
  }
  const normalized = normalizeBrowsePath(targetPath)
  const result = await native.openPath(normalized)
  return { openedPath: result.openedPath }
}

/** 在目标目录打开一个新的系统终端窗口（Windows 为 PowerShell）。 */
export async function openTerminalAt(dirPath: string): Promise<{ cwd: string }> {
  const cwd = await assertDirectory(dirPath)
  const detached = { detached: true, stdio: 'ignore' as const, windowsHide: false }
  if (process.platform === 'win32') {
    const quoted = cwd.replaceAll("'", "''")
    const child = spawn(
      'powershell.exe',
      ['-NoLogo', '-NoExit', '-Command', `Set-Location -LiteralPath '${quoted}'`],
      detached,
    )
    child.unref()
    return { cwd }
  }
  if (process.platform === 'darwin') {
    const child = spawn('open', ['-a', 'Terminal', cwd], detached)
    child.unref()
    return { cwd }
  }
  const terminal = process.env.TERMINAL || 'x-terminal-emulator'
  const child = spawn(terminal, [], { ...detached, cwd })
  child.unref()
  return { cwd }
}
