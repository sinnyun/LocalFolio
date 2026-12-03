import fs from 'node:fs'

export interface ProjectCanvasWatcher {
  watch(rootPath: string | null): void
  dispose(): void
}

export function createProjectCanvasWatcher(onChange: (rootPath: string) => void): ProjectCanvasWatcher {
  let currentRoot: string | null = null
  let handle: fs.FSWatcher | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  const stop = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (handle) {
      try {
        handle.close()
      } catch {
        // Ignore close errors if the directory was already removed.
      }
      handle = null
    }
    currentRoot = null
  }

  return {
    watch(rootPath: string | null) {
      if (rootPath === currentRoot) return
      stop()
      if (!rootPath) return
      currentRoot = rootPath
      try {
        handle = fs.watch(rootPath, { recursive: true }, (_event, filename) => {
          if (typeof filename === 'string') {
            const normalized = filename.replaceAll('\\', '/').toLowerCase()
            if (normalized === '.folio-meta' || normalized.startsWith('.folio-meta/')) return
          }
          if (timer) clearTimeout(timer)
          timer = setTimeout(() => {
            timer = null
            if (currentRoot === rootPath) onChange(rootPath)
          }, 450)
        })
        handle.on('error', () => {
          stop()
        })
      } catch {
        // Gracefully fall back to focus/manual refresh on platforms or paths without recursive watch.
        stop()
      }
    },
    dispose() {
      stop()
    },
  }
}
