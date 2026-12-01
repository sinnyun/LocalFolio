import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type { FsWatchDirectoryOptions, FsWatchHandle } from '@folio/base-contract'
import { normalizePath } from './classify.js'

const DEFAULT_DEBOUNCE_MS = 220
const DEFAULT_SELF_WRITE_SUPPRESS_MS = 1800
const DEFAULT_MAX_PENDING_NAMES = 150

function pathKey(rawPath: string): string {
  const normalized = normalizePath(rawPath)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

export function createSafeDirectoryWatcher(options: FsWatchDirectoryOptions): FsWatchHandle {
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
  const suppressMs = options.selfWriteSuppressMs ?? DEFAULT_SELF_WRITE_SUPPRESS_MS
  const maxPending = options.maxPendingNames ?? DEFAULT_MAX_PENDING_NAMES

  const watchers = new Map<string, { readonly dirPath: string; readonly watcher: fs.FSWatcher }>()
  const pendingNames = new Map<string, { dirPath: string; names: Set<string>; overflow: boolean }>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const selfWriteUntil = new Map<string, number>()
  let disposed = false

  const markSelfWrite = (filePath: string): void => {
    const key = pathKey(filePath)
    if (!key) return
    selfWriteUntil.set(key, Date.now() + suppressMs)
  }

  const isSelfWrite = (filePath: string): boolean => {
    const key = pathKey(filePath)
    const until = selfWriteUntil.get(key)
    if (!until) return false
    if (Date.now() <= until) return true
    selfWriteUntil.delete(key)
    return false
  }

  const flushDir = (key: string): void => {
    timers.delete(key)
    if (disposed) return
    const pending = pendingNames.get(key)
    if (!pending) return
    pendingNames.delete(key)
    if (pending.overflow || pending.names.size === 0) {
      options.onChanged({ dirPath: pending.dirPath, changedPaths: [] })
      return
    }
    const changedPaths = Array.from(pending.names)
      .map(name => normalizePath(path.join(pending.dirPath, name)))
      .filter(p => p && !isSelfWrite(p))
    if (changedPaths.length === 0) return
    options.onChanged({ dirPath: pending.dirPath, changedPaths })
  }

  const scheduleDir = (key: string, dirPath: string, changedName: string | null): void => {
    if (disposed) return
    if (changedName) {
      const candidate = normalizePath(path.join(dirPath, changedName))
      if (isSelfWrite(candidate)) return
    }
    let pending = pendingNames.get(key)
    if (!pending) {
      pending = { dirPath, names: new Set(), overflow: false }
      pendingNames.set(key, pending)
    }
    if (!changedName) {
      pending.overflow = true
    } else if (!pending.overflow) {
      pending.names.add(changedName)
      if (pending.names.size > maxPending) {
        pending.overflow = true
        pending.names.clear()
      }
    }
    const prevTimer = timers.get(key)
    if (prevTimer) clearTimeout(prevTimer)
    timers.set(
      key,
      setTimeout(() => flushDir(key), debounceMs),
    )
  }

  const setWatchedDirs = async (paths: readonly string[]): Promise<void> => {
    if (disposed) return
    const desired = new Map<string, string>()
    for (const raw of paths) {
      const normalized = normalizePath(raw)
      if (!normalized) continue
      desired.set(pathKey(normalized), normalized)
    }

    for (const [key, entry] of watchers.entries()) {
      if (!desired.has(key)) {
        entry.watcher.close()
        watchers.delete(key)
        const timer = timers.get(key)
        if (timer) {
          clearTimeout(timer)
          timers.delete(key)
        }
        pendingNames.delete(key)
      }
    }

    for (const [key, dirPath] of desired.entries()) {
      if (watchers.has(key)) continue
      try {
        // Resolve canonical path so Windows 8.3 short paths (e.g. ADMINI~1) do not trigger libuv fs-event asserts.
        const watchPath = await fsp.realpath(dirPath)
        const st = await fsp.stat(watchPath)
        if (!st.isDirectory() || disposed) continue
        const watcher = fs.watch(watchPath, (_eventType, filename) => {
          const name = filename ? String(filename) : null
          scheduleDir(key, dirPath, name)
        })
        watcher.on('error', () => {
          watcher.close()
          if (watchers.get(key)?.watcher === watcher) {
            watchers.delete(key)
          }
        })
        watchers.set(key, { dirPath, watcher })
      } catch {
        // Ignore non-existent or unwatchable directories
      }
    }
  }

  const dispose = (): void => {
    disposed = true
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    pendingNames.clear()
    selfWriteUntil.clear()
    for (const entry of watchers.values()) entry.watcher.close()
    watchers.clear()
  }

  return { setWatchedDirs, markSelfWrite, dispose }
}
