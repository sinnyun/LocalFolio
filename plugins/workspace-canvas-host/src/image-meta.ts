import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MEDIA_FORMATS,
  parseImageDimensionsFromBuffer,
  type ImageDimensions,
} from '@folio/base-contract'
import type {
  BatchRelocateMatch,
  BatchRelocateResult,
  LinkCheckEntry,
  LinkedImageInspectResult,
  MissingLinkQueryItem,
} from './types.js'

export type { ImageDimensions }
export { parseImageDimensionsFromBuffer }

export const IMAGE_EXT_MAP: Readonly<Record<string, string>> = Object.fromEntries(
  MEDIA_FORMATS.filter(
    f => (f.category === 'image' && f.kind !== 'raw') || f.ext === '.psd',
  ).map(f => [f.ext, f.mime]),
)

export function normalizeLocalPath(rawPath: string): string {
  let trimmed = rawPath.trim()
  if (!trimmed) return ''

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim()
  }
  if (!trimmed) return ''

  if (trimmed.toLowerCase().startsWith('file://')) {
    try {
      trimmed = fileURLToPath(trimmed)
    } catch {
      // Fallback: strip file:/// prefix if URL parsing fails on partial paths
      trimmed = trimmed.replace(/^file:\/\/\/?/i, '')
    }
  }

  if (/^[a-zA-Z]:$/.test(trimmed)) {
    return `${trimmed.toUpperCase()}\\`
  }

  const resolved = path.resolve(trimmed)
  if (/^[a-z]:\\/.test(resolved)) {
    return `${resolved[0].toUpperCase()}${resolved.slice(1)}`
  }
  return resolved
}

export function classifyImageFile(fileName: string): {
  readonly ext: string
  readonly mime: string
  readonly isImage: boolean
} {
  const ext = path.extname(fileName).toLowerCase()
  const mime = IMAGE_EXT_MAP[ext]
  return {
    ext,
    mime: mime ?? 'application/octet-stream',
    isImage: Boolean(mime),
  }
}

export function isImageFile(fileName: string): boolean {
  return classifyImageFile(fileName).isImage
}

export async function readImageDimensions(
  filePath: string,
  ext: string,
): Promise<ImageDimensions | null> {
  const lower = ext.toLowerCase()
  if (
    lower !== '.png' &&
    lower !== '.jpg' &&
    lower !== '.jpeg' &&
    lower !== '.jfif' &&
    lower !== '.gif' &&
    lower !== '.webp' &&
    lower !== '.bmp' &&
    lower !== '.svg'
  ) {
    return null
  }
  let handle: fsp.FileHandle | null = null
  try {
    handle = await fsp.open(filePath, 'r')
    const buf = Buffer.allocUnsafe(65536)
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
    return parseImageDimensionsFromBuffer(buf.subarray(0, bytesRead), lower)
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => {})
  }
}

export async function inspectLinkedImage(rawPath: string): Promise<LinkedImageInspectResult> {
  const normalized = normalizeLocalPath(rawPath)
  const fileName = normalized ? path.basename(normalized) : ''
  const classified = classifyImageFile(fileName)

  if (!normalized) {
    return {
      path: '',
      exists: false,
      fileName: '',
      ext: '',
      mime: 'application/octet-stream',
      size: 0,
      mtimeMs: 0,
      naturalWidth: null,
      naturalHeight: null,
      isImage: false,
    }
  }

  let st: fs.Stats | null = null
  try {
    st = await fsp.stat(normalized)
  } catch {
    st = null
  }

  if (!st || !st.isFile()) {
    return {
      path: normalized,
      exists: false,
      fileName,
      ext: classified.ext,
      mime: classified.mime,
      size: 0,
      mtimeMs: 0,
      naturalWidth: null,
      naturalHeight: null,
      isImage: classified.isImage,
    }
  }

  const dims = classified.isImage ? await readImageDimensions(normalized, classified.ext) : null

  return {
    path: normalized,
    exists: true,
    fileName,
    ext: classified.ext,
    mime: classified.mime,
    size: st.size,
    mtimeMs: st.mtimeMs,
    naturalWidth: dims?.width ?? null,
    naturalHeight: dims?.height ?? null,
    isImage: classified.isImage,
  }
}

const STAT_BATCH_SIZE = 32

export async function checkLinkedImages(paths: readonly string[]): Promise<LinkCheckEntry[]> {
  const unique = Array.from(new Set(paths.map(normalizeLocalPath).filter(Boolean)))
  const results: LinkCheckEntry[] = []

  for (let i = 0; i < unique.length; i += STAT_BATCH_SIZE) {
    const batch = unique.slice(i, i + STAT_BATCH_SIZE)
    const checked = await Promise.all(
      batch.map(async targetPath => {
        try {
          const st = await fsp.stat(targetPath)
          if (!st.isFile()) {
            return { path: targetPath, exists: false, size: null, mtimeMs: null }
          }
          return {
            path: targetPath,
            exists: true,
            size: st.size,
            mtimeMs: st.mtimeMs,
          }
        } catch {
          return { path: targetPath, exists: false, size: null, mtimeMs: null }
        }
      }),
    )
    results.push(...checked)
  }

  return results
}

const RELOCATE_SCAN_MAX_DEPTH = 2
const RELOCATE_SCAN_CAP = 5000

interface ScannedCandidate {
  readonly path: string
  readonly nameLower: string
}

export async function relocateMissingImagesInFolder(
  rawFolderPath: string,
  missingItems: readonly MissingLinkQueryItem[],
): Promise<BatchRelocateResult> {
  const folderPath = normalizeLocalPath(rawFolderPath)
  if (!folderPath || missingItems.length === 0) {
    return { folderPath, scannedFiles: 0, matches: [] }
  }

  const byNameLower = new Map<string, string[]>()
  let scannedFiles = 0

  const queue: Array<{ dir: string; depth: number }> = [{ dir: folderPath, depth: 0 }]
  while (queue.length > 0 && scannedFiles < RELOCATE_SCAN_CAP) {
    const current = queue.shift()!
    let dirents: fs.Dirent[]
    try {
      dirents = await fsp.readdir(current.dir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const dirent of dirents) {
      if (scannedFiles >= RELOCATE_SCAN_CAP) break
      if (dirent.name.startsWith('.')) continue
      const fullPath = normalizeLocalPath(path.join(current.dir, dirent.name))
      if (dirent.isDirectory()) {
        if (current.depth < RELOCATE_SCAN_MAX_DEPTH) {
          queue.push({ dir: fullPath, depth: current.depth + 1 })
        }
        continue
      }
      if (!dirent.isFile()) continue
      scannedFiles += 1
      if (!isImageFile(dirent.name)) continue
      const key = dirent.name.toLowerCase()
      const list = byNameLower.get(key)
      if (list) list.push(fullPath)
      else byNameLower.set(key, [fullPath])
    }
  }

  const matches: BatchRelocateMatch[] = []
  const candidateCache = new Map<string, LinkedImageInspectResult>()

  const getInspected = async (candidatePath: string): Promise<LinkedImageInspectResult> => {
    const cached = candidateCache.get(candidatePath)
    if (cached) return cached
    const inspected = await inspectLinkedImage(candidatePath)
    candidateCache.set(candidatePath, inspected)
    return inspected
  }

  for (const item of missingItems) {
    const key = path.basename(item.fileName).toLowerCase()
    const candidates = byNameLower.get(key)
    if (!candidates || candidates.length === 0) continue

    let chosen: LinkedImageInspectResult | null = null
    if (candidates.length === 1 || item.expectedSize === undefined) {
      chosen = await getInspected(candidates[0]!)
    } else {
      for (const candidatePath of candidates) {
        const inspected = await getInspected(candidatePath)
        if (!chosen) chosen = inspected
        if (inspected.exists && inspected.size === item.expectedSize) {
          chosen = inspected
          break
        }
      }
    }

    if (chosen && chosen.exists) {
      matches.push({ linkId: item.linkId, inspected: chosen })
    }
  }

  return {
    folderPath,
    scannedFiles,
    matches,
  }
}

export type { ScannedCandidate }
