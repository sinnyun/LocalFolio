import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MEDIA_FORMATS,
  isImageProbeExtension,
  isStreamableMediaExtension,
  isTextPreviewableExtension,
  normalizeMediaExtension,
  parseImageDimensionsFromBuffer,
} from '@folio/base-contract'
import type {
  FsBreadcrumbItem,
  FsFileCategory,
  FsFileClassification,
  FsImageDimensions,
} from '@folio/base-contract'

interface ExtMeta {
  readonly category: FsFileCategory
  readonly mime: string
}

/**
 * 扩展名 → 分类/MIME 来自 `@folio/base-contract` 的媒体格式注册表。
 * 这里不维护第二份表：新增格式只改注册表，文件浏览器、项目库与缩略图同时生效。
 */
function buildExtMap(): Readonly<Record<string, ExtMeta>> {
  const map: Record<string, ExtMeta> = {}
  for (const format of MEDIA_FORMATS) {
    map[format.ext] = { category: format.category, mime: format.mime }
  }
  return map
}

const EXT_MAP: Readonly<Record<string, ExtMeta>> = buildExtMap()


export function normalizePath(rawPath: string): string {
  let trimmed = rawPath.trim()
  if (!trimmed || trimmed.includes('\0')) return ''

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim()
  }
  if (!trimmed || trimmed.includes('\0')) return ''

  if (trimmed.toLowerCase().startsWith('file://')) {
    try {
      trimmed = fileURLToPath(trimmed)
    } catch {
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

export function isPathInside(rootDir: string, candidatePath: string): boolean {
  const normRoot = normalizePath(rootDir)
  const normCand = normalizePath(candidatePath)
  if (!normRoot || !normCand) return false
  const rel =
    process.platform === 'win32'
      ? path.relative(normRoot.toLowerCase(), normCand.toLowerCase())
      : path.relative(normRoot, normCand)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

export function getParentPath(dirPath: string): string | null {
  const normalized = normalizePath(dirPath)
  if (!normalized) return null
  const parsed = path.parse(normalized)
  if (parsed.root === normalized) return null
  const parent = path.dirname(normalized)
  if (!parent || parent === normalized) return null
  return normalizePath(parent)
}

export function buildBreadcrumbs(dirPath: string): FsBreadcrumbItem[] {
  const normalized = normalizePath(dirPath)
  if (!normalized) return []
  const parsed = path.parse(normalized)
  const root = parsed.root
  const crumbs: FsBreadcrumbItem[] = []

  if (root) {
    const rootLabel = root.endsWith('\\') && root.length === 3 ? root.slice(0, 2) : root
    crumbs.push({ name: rootLabel, path: root })
  }

  const rest = normalized.slice(root.length)
  if (!rest) return crumbs

  const parts = rest.split(/[\\/]+/).filter(Boolean)
  let acc = root
  for (const part of parts) {
    acc = path.join(acc, part)
    crumbs.push({ name: part, path: normalizePath(acc) })
  }
  return crumbs
}

export function classifyFile(
  fileName: string,
  isDir = false,
  options: { readonly includeDesignCategory?: boolean } = {},
): FsFileClassification {
  if (isDir) {
    return {
      ext: '',
      category: 'folder',
      mime: 'inode/directory',
      isImage: false,
      isStreamableMedia: false,
      isTextPreviewable: false,
    }
  }
  const ext = normalizeMediaExtension(fileName)
  const known = EXT_MAP[ext]
  let category: FsFileCategory = known?.category ?? 'other'
  if (category === 'design' && !options.includeDesignCategory) {
    category = ext === '.psd' ? 'image' : 'other'
  }
  return {
    ext,
    category,
    mime: known?.mime ?? 'application/octet-stream',
    isImage: isImageProbeExtension(ext),
    isStreamableMedia: isStreamableMediaExtension(ext),
    isTextPreviewable: isTextPreviewableExtension(ext),
  }
}

export function isStreamableMediaExt(ext: string): boolean {
  return isStreamableMediaExtension(ext)
}

export function isTextPreviewable(ext: string): boolean {
  return isTextPreviewableExtension(ext)
}

export function isHiddenName(name: string): boolean {
  return name.startsWith('.')
}

export { parseImageDimensionsFromBuffer }

export async function readImageDimensions(
  filePath: string,
  ext: string,
): Promise<FsImageDimensions | null> {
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

export function sniffImageMime(buf: Buffer): string | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png'
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }
  if (buf.length >= 6) {
    const head6 = buf.subarray(0, 6).toString('ascii')
    if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'image/gif'
  }
  return null
}
