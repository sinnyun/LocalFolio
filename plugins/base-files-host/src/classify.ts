import fsp from 'node:fs/promises'
import path from 'node:path'
import type { BreadcrumbItem, FileCategory, ImageDimensions } from './types.js'
import {
  MEDIA_FORMATS,
  hasThumbGenerator,
  isStreamableMediaExtension,
  isTextPreviewableExtension,
  normalizeMediaExtension,
  parseImageDimensionsFromBuffer,
  type MediaCategory,
} from '@folio/base-contract'

interface ExtMeta {
  readonly category: FileCategory
  readonly mime: string
}

/**
 * 扩展名 → 分类/MIME 来自 `@folio/base-contract` 的媒体格式注册表。
 * 文件浏览器不承认 `design` 这一档：设计工程按历史行为降级为 `psd → image`、其余 → `other`。
 */
function toBrowseCategory(ext: string, category: MediaCategory): FileCategory {
  if (category !== 'design') return category
  return ext === '.psd' ? 'image' : 'other'
}

function buildExtMap(): Readonly<Record<string, ExtMeta>> {
  const map: Record<string, ExtMeta> = {}
  for (const format of MEDIA_FORMATS) {
    map[format.ext] = {
      category: toBrowseCategory(format.ext, format.category),
      mime: format.mime,
    }
  }
  return map
}

const EXT_MAP: Readonly<Record<string, ExtMeta>> = buildExtMap()


export function classifyFile(
  fileName: string,
  isDir: boolean,
): { readonly ext: string; readonly category: FileCategory; readonly mime: string; readonly thumbSupported: boolean } {
  if (isDir) {
    return {
      ext: '',
      category: 'folder',
      mime: 'inode/directory',
      thumbSupported: true,
    }
  }
  const ext = normalizeMediaExtension(fileName)
  const known = EXT_MAP[ext]
  return {
    ext,
    category: known?.category ?? 'other',
    mime: known?.mime ?? 'application/octet-stream',
    // 「值不值得发一次请求」只看注册表有没有给这个格式声明生成器（含 Shell 兜底）。
    // 能不能真出图由路由层向系统探测后决定：探测说没有就不发，说不知道就照常试。
    thumbSupported: hasThumbGenerator(ext),
  }
}

export function isTextPreviewable(ext: string): boolean {
  return isTextPreviewableExtension(ext)
}

export function isStreamableMediaExt(ext: string): boolean {
  return isStreamableMediaExtension(ext)
}

export function isHiddenName(name: string): boolean {
  return name.startsWith('.')
}

export function normalizeBrowsePath(rawPath: string): string {
  const trimmed = rawPath.trim()
  if (!trimmed) return ''
  // Normalize bare Windows drive letters like "C:" -> "C:\"
  if (/^[a-zA-Z]:$/.test(trimmed)) {
    return `${trimmed.toUpperCase()}\\`
  }
  const resolved = path.resolve(trimmed)
  // Uppercase Windows drive letter for consistent comparisons
  if (/^[a-z]:\\/.test(resolved)) {
    return `${resolved[0].toUpperCase()}${resolved.slice(1)}`
  }
  return resolved
}

export function getParentPath(dirPath: string): string | null {
  const normalized = normalizeBrowsePath(dirPath)
  if (!normalized) return null
  const parsed = path.parse(normalized)
  if (parsed.root === normalized) return null
  const parent = path.dirname(normalized)
  if (!parent || parent === normalized) return null
  return normalizeBrowsePath(parent)
}

export function buildBreadcrumbs(dirPath: string): BreadcrumbItem[] {
  const normalized = normalizeBrowsePath(dirPath)
  if (!normalized) return []
  const parsed = path.parse(normalized)
  const root = parsed.root
  const crumbs: BreadcrumbItem[] = []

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
    crumbs.push({ name: part, path: normalizeBrowsePath(acc) })
  }
  return crumbs
}

export { parseImageDimensionsFromBuffer }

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
