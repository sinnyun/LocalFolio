import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { FolioError } from '@folio/base-contract'
import { buildFileEntry } from './fs-ops.js'
import { isHiddenName, normalizeBrowsePath } from './classify.js'
import type { FileEntry } from './types.js'

let cachedRipgrepPath: string | null | undefined
const nameCollator = new Intl.Collator(undefined, { numeric: true })
const resultCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

async function resolveDshRipgrepPath(): Promise<string | null> {
  if (cachedRipgrepPath !== undefined) return cachedRipgrepPath
  try {
    const req = createRequire(import.meta.url)
    const mod = req('@deepseek-ai/dsh-util-ripgrep') as {
      resolveRgPath?: () => Promise<string>
    }
    if (typeof mod?.resolveRgPath === 'function') {
      const resolved = await mod.resolveRgPath()
      cachedRipgrepPath = resolved || null
      return cachedRipgrepPath
    }
  } catch {
    // Running standalone outside DSH host: fall back to Node directory traversal.
  }
  cachedRipgrepPath = null
  return null
}

async function trySearchWithRipgrep(params: {
  readonly rgPath: string
  readonly rootPath: string
  readonly matcher: Matcher
  readonly showHidden: boolean
  readonly maxDepth: number
  readonly maxResults: number
  readonly maxScanned: number
  readonly maxMs: number
  readonly signal?: AbortSignal
}): Promise<{ readonly entries: FileEntry[]; readonly scanned: number; readonly truncated: boolean; readonly reason: SearchFilesResult['reason'] } | null> {
  const args = ['--files', '--no-config', '--no-ignore', '--max-depth', String(params.maxDepth)]
  if (params.showHidden) args.push('--hidden')
  args.push('--glob', '!**/$RECYCLE.BIN/**', '--glob', '!**/System Volume Information/**')
  args.push(params.rootPath)

  params.signal?.throwIfAborted()
  let stopReason: SearchFilesResult['reason'] = null
  const lines = await new Promise<string[] | null>(resolve => {
    const child = spawn(params.rgPath, args, {
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      signal: params.signal,
    })
    let stdout = ''
    let lineCount = 0
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      stopReason = 'time'
      child.kill()
      resolve(stdout.split(/\r?\n/).slice(0, -1).filter(Boolean))
    }, params.maxMs)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (settled) return
      stdout += chunk
      lineCount += chunk.split('\n').length - 1
      if (lineCount <= params.maxScanned) return
      settled = true
      stopReason = 'scanned'
      clearTimeout(timer)
      child.kill()
      resolve(stdout.split(/\r?\n/).slice(0, params.maxScanned).filter(Boolean))
    })
    child.on('error', () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(null)
    })
    child.on('close', code => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code !== 0 && code !== 1 && !stdout) {
        resolve(null)
        return
      }
      resolve(stdout.split(/\r?\n/).filter(Boolean))
    })
  })

  params.signal?.throwIfAborted()
  if (!lines) return null
  const entries: FileEntry[] = []
  const seenDirs = new Set<string>()
  let truncated = false
  let reason: SearchFilesResult['reason'] = null

  for (const fullRaw of lines) {
    params.signal?.throwIfAborted()
    const fullPath = normalizeBrowsePath(fullRaw)
    const rel = path.relative(params.rootPath, fullPath)
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      const parts = rel.split(/[\\/]+/)
      let acc = params.rootPath
      for (let i = 0; i < parts.length - 1; i += 1) {
        const dirName = parts[i]!
        acc = normalizeBrowsePath(path.join(acc, dirName))
        const dirKey = acc.toLowerCase()
        if (seenDirs.has(dirKey)) continue
        seenDirs.add(dirKey)
        if (!params.showHidden && isHiddenName(dirName)) break
        if (matchesName(dirName, params.matcher)) {
          const dirEntry = await buildFileEntry(acc, dirName)
          if (dirEntry) {
            entries.push(dirEntry)
            if (entries.length >= params.maxResults) {
              truncated = true
              reason = 'results'
              break
            }
          }
        }
      }
      if (truncated) break
    }
    const name = path.basename(fullPath)
    if (!params.showHidden && isHiddenName(name)) continue
    if (!matchesName(name, params.matcher)) continue
    const entry = await buildFileEntry(fullPath, name)
    if (entry) {
      entries.push(entry)
      if (entries.length >= params.maxResults) {
        truncated = true
        reason = 'results'
        break
      }
    }
  }
  return { entries, scanned: lines.length, truncated: truncated || Boolean(stopReason), reason: reason ?? stopReason }
}

export interface SearchFilesOptions {
  readonly rootPath: string
  readonly query: string
  readonly showHidden?: boolean
  readonly maxDepth?: number
  readonly maxResults?: number
  readonly maxScanned?: number
  readonly maxMs?: number
  readonly signal?: AbortSignal
}

export interface SearchFilesResult {
  readonly rootPath: string
  readonly query: string
  readonly entries: readonly FileEntry[]
  readonly scanned: number
  readonly truncated: boolean
  readonly reason: 'results' | 'scanned' | 'time' | 'depth' | null
}

interface Matcher {
  readonly includes: readonly RegExp[]
  readonly excludes: readonly RegExp[]
}

/** 查询词按空格拆分，`-词` 表示排除；含 `*` / `?` 时按通配符匹配，否则按子串匹配。 */
export function compileNameMatcher(query: string): Matcher {
  const includes: RegExp[] = []
  const excludes: RegExp[] = []
  for (const token of query.trim().split(/\s+/).filter(Boolean)) {
    const negative = token.startsWith('-') && token.length > 1
    const body = negative ? token.slice(1) : token
    const source = /[*?]/.test(body)
      ? `^${body
          .replace(/[.+^${}()|[\]\\]/g, '\\$&')
          .replaceAll('*', '.*')
          .replaceAll('?', '.')}$`
      : body.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    const regex = new RegExp(source, 'i')
    if (negative) excludes.push(regex)
    else includes.push(regex)
  }
  return { includes, excludes }
}

export function matchesName(name: string, matcher: Matcher): boolean {
  if (matcher.excludes.some(regex => regex.test(name))) return false
  if (matcher.includes.length === 0) return true
  return matcher.includes.every(regex => regex.test(name))
}

const ALWAYS_SKIPPED_DIRS = new Set(['$recycle.bin', 'system volume information'])

function shouldSkipDirectory(name: string, showHidden: boolean): boolean {
  const key = name.toLowerCase()
  if (ALWAYS_SKIPPED_DIRS.has(key)) return true
  return !showHidden && isHiddenName(name)
}

export async function searchFiles(options: SearchFilesOptions): Promise<SearchFilesResult> {
  const rootPath = normalizeBrowsePath(options.rootPath)
  const query = options.query.trim()
  if (!query) {
    throw new FolioError('invalid_query', '搜索关键词不能为空', 400)
  }
  const maxDepth = Math.min(Math.max(options.maxDepth ?? 12, 1), 32)
  const maxResults = Math.min(Math.max(options.maxResults ?? 400, 1), 2000)
  const maxScanned = Math.min(Math.max(options.maxScanned ?? 40_000, 100), 200_000)
  const maxMs = Math.min(Math.max(options.maxMs ?? 3500, 200), 15_000)
  const showHidden = Boolean(options.showHidden)

  const stat = await fsp.stat(rootPath).catch(() => null)
  if (!stat?.isDirectory()) {
    throw new FolioError('not_a_directory', `搜索起点不是文件夹: ${rootPath}`, 400)
  }

  options.signal?.throwIfAborted()
  const matcher = compileNameMatcher(query)
  const rgPath = await resolveDshRipgrepPath()
  if (rgPath) {
    const rgResult = await trySearchWithRipgrep({
      rgPath,
      rootPath,
      matcher,
      showHidden,
      maxDepth,
      maxResults,
      maxScanned,
      maxMs,
      signal: options.signal,
    })
    if (rgResult && (rgResult.entries.length > 0 || rgResult.truncated)) {
      rgResult.entries.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
        return resultCollator.compare(a.path, b.path)
      })
      return {
        rootPath,
        query,
        entries: rgResult.entries,
        scanned: rgResult.scanned,
        truncated: rgResult.truncated,
        reason: rgResult.reason,
      }
    }
  }

  const startedAt = Date.now()
  const entries: FileEntry[] = []
  const queue: Array<{ dirPath: string; depth: number }> = [{ dirPath: rootPath, depth: 0 }]
  let scanned = 0
  let truncated = false
  let reason: SearchFilesResult['reason'] = null

  const finish = (): SearchFilesResult => ({
    rootPath,
    query,
    entries,
    scanned,
    truncated,
    reason,
  })

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    options.signal?.throwIfAborted()
    if (Date.now() - startedAt > maxMs) {
      truncated = true
      reason = 'time'
      break
    }
    const current = queue[cursor]!
    let dirents: fs.Dirent[]
    try {
      dirents = await fsp.readdir(current.dirPath, { withFileTypes: true })
    } catch {
      continue
    }
    dirents.sort((a, b) => nameCollator.compare(a.name, b.name))

    for (const dirent of dirents) {
      options.signal?.throwIfAborted()
      if (Date.now() - startedAt > maxMs) {
        truncated = true
        reason = 'time'
        break
      }
      scanned += 1
      if (scanned > maxScanned) {
        truncated = true
        reason = 'scanned'
        break
      }
      const isDir = dirent.isDirectory()
      if (isDir && shouldSkipDirectory(dirent.name, showHidden)) continue
      if (!showHidden && isHiddenName(dirent.name) && !isDir) continue

      const fullPath = normalizeBrowsePath(path.join(current.dirPath, dirent.name))
      if (matchesName(dirent.name, matcher)) {
        const entry = await buildFileEntry(fullPath, dirent.name, dirent)
        if (entry) {
          entries.push(entry)
          if (entries.length >= maxResults) {
            truncated = true
            reason = 'results'
            break
          }
        }
      }

      if (!isDir) continue
      if (current.depth + 1 > maxDepth) {
        truncated = true
        reason ??= 'depth'
        continue
      }
      queue.push({ dirPath: fullPath, depth: current.depth + 1 })
    }

    if (reason === 'scanned' || reason === 'results' || reason === 'time') break
  }

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    return resultCollator.compare(a.path, b.path)
  })

  return finish()
}
