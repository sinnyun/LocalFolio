import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { FolioError } from '@folio/base-contract'
import { buildFileEntry } from './fs-ops.js'
import { isHiddenName, normalizeBrowsePath } from './classify.js'
import type { FileEntry } from './types.js'

export interface SearchFilesOptions {
  readonly rootPath: string
  readonly query: string
  readonly showHidden?: boolean
  readonly maxDepth?: number
  readonly maxResults?: number
  readonly maxScanned?: number
  readonly maxMs?: number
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

  const matcher = compileNameMatcher(query)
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

  while (queue.length > 0) {
    if (Date.now() - startedAt > maxMs) {
      truncated = true
      reason = 'time'
      break
    }
    const current = queue.shift()!
    let dirents: fs.Dirent[]
    try {
      dirents = await fsp.readdir(current.dirPath, { withFileTypes: true })
    } catch {
      continue
    }
    dirents.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))

    for (const dirent of dirents) {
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

    if (reason === 'scanned' || reason === 'results') break
  }

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    return a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' })
  })

  return finish()
}
