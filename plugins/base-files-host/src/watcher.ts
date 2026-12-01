import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type { FolioFsService } from '@folio/base-contract'
import { normalizeBrowsePath } from './classify.js'

export interface FilesChangePayload {
  readonly dirPath: string
  readonly changedPaths: readonly string[]
}

export interface FilesDirectoryWatcher {
  setWatchedDirs(paths: readonly string[]): Promise<void>
  dispose(): void
}

const WATCH_DEBOUNCE_MS = 220

export function createFilesDirectoryWatcher(
  onChanged: (payload: FilesChangePayload) => void,
  fsService?: FolioFsService,
): FilesDirectoryWatcher {
  if (fsService?.watchDirectory) {
    const handle = fsService.watchDirectory({
      debounceMs: WATCH_DEBOUNCE_MS,
      onChanged,
    })
    return {
      setWatchedDirs: paths => handle.setWatchedDirs(paths),
      dispose: () => handle.dispose(),
    }
  }
  const watchers = new Map<string, { readonly dirPath: string; readonly watcher: fs.FSWatcher }>()
  const pendingNames = new Map<string, { dirPath: string; names: Set<string>; overflow: boolean }>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  let disposed = false

  const flushDir = (key: string): void => {
    timers.delete(key)
    if (disposed) return
    const pending = pendingNames.get(key)
    if (!pending) return
    pendingNames.delete(key)
    if (pending.overflow || pending.names.size === 0) {
      onChanged({ dirPath: pending.dirPath, changedPaths: [] })
      return
    }
    const changedPaths = Array.from(pending.names).map(name =>
      normalizeBrowsePath(path.join(pending.dirPath, name)),
    )
    onChanged({ dirPath: pending.dirPath, changedPaths })
  }

  const scheduleDir = (key: string, dirPath: string, changedName: string | null): void => {
    if (disposed) return
    let pending = pendingNames.get(key)
    if (!pending) {
      pending = { dirPath, names: new Set(), overflow: false }
      pendingNames.set(key, pending)
    }
    if (!changedName) {
      pending.overflow = true
    } else if (!pending.overflow) {
      pending.names.add(changedName)
      if (pending.names.size > 150) {
        pending.overflow = true
        pending.names.clear()
      }
    }
    const prevTimer = timers.get(key)
    if (prevTimer) clearTimeout(prevTimer)
    timers.set(
      key,
      setTimeout(() => flushDir(key), WATCH_DEBOUNCE_MS),
    )
  }

  const setWatchedDirs = async (paths: readonly string[]): Promise<void> => {
    if (disposed) return
    const desired = new Map<string, string>()
    for (const raw of paths) {
      const normalized = normalizeBrowsePath(raw)
      if (!normalized) continue
      desired.set(normalized.toLowerCase(), normalized)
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
    for (const entry of watchers.values()) entry.watcher.close()
    watchers.clear()
  }

  return { setWatchedDirs, dispose }
}
