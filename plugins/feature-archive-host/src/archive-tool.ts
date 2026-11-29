import { execFile } from 'node:child_process'
import type { Dirent } from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { FolioError, type PluginStorageNamespace } from '@folio/base-contract'
import {
  ArchiveSettingsSchema,
  type ArchiveCacheStats,
  type ArchiveSettings,
  type ArchiveToolStatus,
} from './types.js'

const execFileAsync = promisify(execFile)

const MIN_BINARY_BYTES = 40 * 1024

async function isValidPeExecutable(filePath: string): Promise<boolean> {
  try {
    const st = await fsp.stat(filePath)
    if (!st.isFile() || st.size < MIN_BINARY_BYTES) return false
    const handle = await fsp.open(filePath, 'r')
    try {
      const header = Buffer.allocUnsafe(2)
      const { bytesRead } = await handle.read(header, 0, 2, 0)
      return bytesRead === 2 && header[0] === 0x4d && header[1] === 0x5a
    } finally {
      await handle.close().catch(() => {})
    }
  } catch {
    return false
  }
}

export async function detectZpaqfranzVersion(binaryPath: string): Promise<string | null> {
  if (!(await isValidPeExecutable(binaryPath))) {
    if (process.platform === 'win32') return null
    try {
      const st = await fsp.stat(binaryPath)
      if (!st.isFile()) return null
    } catch {
      return null
    }
  }

  try {
    const res = await execFileAsync(binaryPath, ['-v'], {
      timeout: 4000,
      windowsHide: true,
    }).catch((err: { stdout?: string; stderr?: string }) => ({
      stdout: err?.stdout ?? '',
      stderr: err?.stderr ?? '',
    }))
    const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`
    const match =
      /zpaqfranz\s+v?([0-9]+(?:\.[0-9]+)*[a-z]?)/i.exec(output) ??
      /\bversion\s+v?([0-9]+(?:\.[0-9]+)*[a-z]?)/i.exec(output)
    if (match?.[1]) return match[1]
    return 'installed'
  } catch {
    return 'installed'
  }
}

export function isZpaqfranzVersionAtLeast(
  version: string | null | undefined,
  minMajor: number,
  minMinor: number,
): boolean {
  if (!version) return false
  const m = /^(\d+)(?:\.(\d+))?/.exec(version.trim())
  if (!m) {
    // Non-numeric / custom build marker (e.g. 'installed'): allow by default
    return true
  }
  const major = Number(m[1])
  const minor = m[2] !== undefined ? Number(m[2]) : 0
  if (major !== minMajor) return major > minMajor
  return minor >= minMinor
}

async function computeCacheStats(cacheDir: string): Promise<ArchiveCacheStats> {
  let fileCount = 0
  let totalBytes = 0
  const walk = async (dir: string): Promise<void> => {
    let entries: Dirent[]
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(fullPath)
      } else if (entry.isFile()) {
        try {
          const st = await fsp.stat(fullPath)
          fileCount += 1
          totalBytes += st.size
        } catch {
          // ignore
        }
      }
    }
  }
  await walk(cacheDir)
  return { fileCount, totalBytes, cacheDir }
}

export async function pruneDirectoryLru(
  rootDir: string,
  maxBytes: number,
  excludePath?: string,
): Promise<{ readonly removedFiles: number; readonly freedBytes: number }> {
  const entries: Array<{ fullPath: string; size: number; mtimeMs: number }> = []
  let totalBytes = 0

  const walk = async (dir: string): Promise<void> => {
    let items: Dirent[]
    try {
      items = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const item of items) {
      const fullPath = path.join(dir, item.name)
      if (item.isDirectory()) {
        await walk(fullPath)
      } else if (item.isFile()) {
        try {
          const st = await fsp.stat(fullPath)
          totalBytes += st.size
          entries.push({ fullPath, size: st.size, mtimeMs: Math.max(st.atimeMs, st.mtimeMs) })
        } catch {
          // ignore
        }
      }
    }
  }

  await walk(rootDir)
  if (totalBytes <= maxBytes) {
    return { removedFiles: 0, freedBytes: 0 }
  }

  entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
  let removedFiles = 0
  let freedBytes = 0
  const normalizedExclude = excludePath ? path.resolve(excludePath).toLowerCase() : ''

  for (const item of entries) {
    if (totalBytes <= maxBytes) break
    if (normalizedExclude && path.resolve(item.fullPath).toLowerCase() === normalizedExclude) {
      continue
    }
    try {
      await fsp.unlink(item.fullPath)
      totalBytes -= item.size
      freedBytes += item.size
      removedFiles += 1
    } catch {
      // ignore
    }
  }
  return { removedFiles, freedBytes }
}

export interface ArchiveToolManager {
  readonly managedDir: string
  readonly managedBinaryPath: string
  readonly extractCacheDir: string
  getSettings(): Promise<ArchiveSettings>
  updateSettings(patch: Partial<ArchiveSettings>): Promise<ArchiveSettings>
  getStatus(): Promise<ArchiveToolStatus>
  requireActiveBinary(): Promise<string>
  clearExtractCache(): Promise<ArchiveCacheStats>
  pruneExtractCache(excludePath?: string): Promise<void>
}

export function createArchiveToolManager(storage: PluginStorageNamespace): ArchiveToolManager {
  const managedDir = storage.dataPath('tools', 'zpaqfranz')
  const managedBinaryPath = path.join(managedDir, 'zpaqfranz.exe')
  const extractCacheDir = storage.cachePath('extracted')

  const settingsStore = storage.jsonStore<ArchiveSettings>(
    'archive-settings.json',
    ArchiveSettingsSchema,
    () => ({
      mirrorPrefix: '',
      customBinaryPath: null,
      defaultSourceDisposal: 'recycle',
      extractCacheMaxMb: 512,
      hideMetaDir: true,
      chunkSizeGb: 8,
      compressionMethod: 'default',
      useSequentialExtract: true,
    }),
  )

  const getStatus = async (): Promise<ArchiveToolStatus> => {
    const settings = await settingsStore.read()
    const cacheStats = await computeCacheStats(extractCacheDir)

    if (settings.customBinaryPath) {
      const customVer = await detectZpaqfranzVersion(settings.customBinaryPath)
      if (customVer) {
        return {
          installed: true,
          source: 'custom',
          version: customVer,
          supportsChunkBackup: isZpaqfranzVersionAtLeast(customVer, 65, 11),
          binaryPath: settings.customBinaryPath,
          managedDir,
          managedBinaryPath,
          settings,
          cacheStats,
          activeMounts: [],
        }
      }
    }

    const managedVer = await detectZpaqfranzVersion(managedBinaryPath)
    if (managedVer) {
      return {
        installed: true,
        source: 'managed',
        version: managedVer,
        supportsChunkBackup: isZpaqfranzVersionAtLeast(managedVer, 65, 11),
        binaryPath: managedBinaryPath,
        managedDir,
        managedBinaryPath,
        settings,
        cacheStats,
        activeMounts: [],
      }
    }

    return {
      installed: false,
      source: 'none',
      version: null,
      supportsChunkBackup: false,
      binaryPath: null,
      managedDir,
      managedBinaryPath,
      settings,
      cacheStats,
      activeMounts: [],
    }
  }

  return {
    managedDir,
    managedBinaryPath,
    extractCacheDir,

    getSettings: () => settingsStore.read(),

    async updateSettings(patch) {
      return settingsStore.update(curr => ({
        ...curr,
        ...patch,
      }))
    },

    getStatus,

    async requireActiveBinary(): Promise<string> {
      const status = await getStatus()
      if (!status.installed || !status.binaryPath) {
        throw new FolioError(
          'archive_tool_missing',
          '尚未安装 zpaqfranz 归档引擎，请先在「本地依赖检测」面板中一键下载安装',
          400,
        )
      }
      return status.binaryPath
    },

    async clearExtractCache(): Promise<ArchiveCacheStats> {
      await fsp.rm(extractCacheDir, { recursive: true, force: true }).catch(() => {})
      return computeCacheStats(extractCacheDir)
    },

    async pruneExtractCache(excludePath?: string): Promise<void> {
      const settings = await settingsStore.read()
      const maxBytes = settings.extractCacheMaxMb * 1024 * 1024
      await pruneDirectoryLru(extractCacheDir, maxBytes, excludePath)
    },
  }
}
