import crypto from 'node:crypto'
import path from 'node:path'
import type { FileCategory } from '@folio/base-contract'
import { MEDIA_FORMATS, normalizeMediaExtension } from '@folio/base-contract'

interface ExtMeta {
  readonly category: FileCategory
  readonly mime: string
}

/**
 * 扩展名 → 分类/MIME 由 `@folio/base-contract` 的单一注册表提供。
 * 这里不再维护第二份表：新增格式只改注册表，扫描、缩略图与过滤同时生效。
 */
function buildExtMap(): Readonly<Record<string, ExtMeta>> {
  const map: Record<string, ExtMeta> = {}
  for (const format of MEDIA_FORMATS) {
    map[format.ext] = { category: format.category, mime: format.mime }
  }
  return map
}

const EXT_MAP: Readonly<Record<string, ExtMeta>> = buildExtMap()

/**
 * L0 忽略名单：注册表里标记 `thumbEligible: false` 的格式（纯文本、配置、源码、
 * 日志、临时文件、可执行文件）。名单本身不再是第二份需要人工同步的数据。
 */
const THUMB_IGNORED_EXTS: ReadonlySet<string> = new Set(
  MEDIA_FORMATS.filter(format => !format.thumbEligible).map(format => format.ext),
)

const ALPHA_EXTS: ReadonlySet<string> = new Set(
  MEDIA_FORMATS.filter(format => format.alpha === true).map(format => format.ext),
)

const STREAMABLE_MEDIA_EXTS: ReadonlySet<string> = new Set(
  MEDIA_FORMATS.filter(format => format.streamable === true).map(format => format.ext),
)

export const META_DIR_NAME = '.folio-meta'

const IGNORED_NAMES = new Set([
  META_DIR_NAME.toLowerCase(),
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
  '$recycle.bin',
  'system volume information',
  '__pycache__',
  '.next',
  '.nuxt',
  '.turbo',
])

export function classifyProjectFile(
  fileName: string,
  supportedThumbExts?: ReadonlySet<string>,
): {
  readonly ext: string
  readonly category: FileCategory
  readonly mime: string
  readonly thumbSupported: boolean
} {
  const ext = normalizeMediaExtension(fileName)
  const known = EXT_MAP[ext]
  const explicitlySupported = Boolean(supportedThumbExts && supportedThumbExts.has(ext))
  const thumbSupported = Boolean(ext) && (explicitlySupported || !THUMB_IGNORED_EXTS.has(ext))
  return {
    ext,
    category: known?.category ?? 'other',
    mime: known?.mime ?? 'application/octet-stream',
    thumbSupported,
  }
}

export function isIgnoredEntryName(name: string, isDirectory: boolean): boolean {
  const lower = name.toLowerCase()
  if (IGNORED_NAMES.has(lower)) return true
  if (lower.startsWith('~$') || lower.endsWith('.tmp')) return true
  if (isDirectory && name.startsWith('.')) return true
  return false
}

export function isAlphaThumbExt(ext: string): boolean {
  return ALPHA_EXTS.has(ext.toLowerCase())
}

export function isStreamableMediaExt(ext: string): boolean {
  return STREAMABLE_MEDIA_EXTS.has(ext.toLowerCase())
}

export function normalizeProjectPath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.includes('\0')) return ''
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
  const normRoot = normalizeProjectPath(rootDir)
  const normCand = normalizeProjectPath(candidatePath)
  if (!normRoot || !normCand) return false
  const rel =
    process.platform === 'win32'
      ? path.relative(normRoot.toLowerCase(), normCand.toLowerCase())
      : path.relative(normRoot, normCand)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

export function toPosixRelPath(relPath: string): string {
  return relPath.split(path.sep).join('/')
}

export function computeProjectId(projectPath: string): string {
  const norm = normalizeProjectPath(projectPath).toLowerCase()
  return `prj_${crypto.createHash('sha256').update(norm).digest('hex').slice(0, 16)}`
}

export function computeLibraryId(rootPath: string): string {
  const norm = normalizeProjectPath(rootPath).toLowerCase()
  return `lib_${crypto.createHash('sha256').update(norm).digest('hex').slice(0, 16)}`
}

export function makeFingerprint(size: number, mtimeMs: number): string {
  return `${size}:${Math.trunc(mtimeMs)}`
}

export function computeThumbKey(relPath: string, fingerprint: string): string {
  return crypto
    .createHash('sha256')
    .update(`${relPath.toLowerCase()}|${fingerprint}`)
    .digest('hex')
    .slice(0, 24)
}

export function sanitizeFileNameSegment(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  return cleaned || 'item'
}

export function buildCoverFileName(projectName: string): string {
  return `${sanitizeFileNameSegment(projectName)}-封面.jpg`
}

export function buildArchiveFileName(projectName: string): string {
  return `${sanitizeFileNameSegment(projectName)}.zpaq`
}

function shortenFileNameMiddle(fileName: string, maxLen: number): string {
  if (fileName.length <= maxLen) return fileName
  if (maxLen <= 12) return fileName.slice(0, maxLen)
  const headLen = Math.max(8, Math.floor((maxLen - 1) * 0.68))
  const tailLen = Math.max(3, maxLen - headLen - 1)
  return `${fileName.slice(0, headLen)}~${fileName.slice(-tailLen)}`
}

export function buildReadableThumbRelPath(
  relPath: string,
  thumbKey: string,
  ext: 'jpg' | 'png' | 'webp' | 'svg',
  projectPath?: string,
): string {
  const posixRel = toPosixRelPath(relPath)
  const slashIdx = posixRel.lastIndexOf('/')
  const folderRel = slashIdx > 0 ? posixRel.slice(0, slashIdx) : ''
  const rawBaseName = slashIdx >= 0 ? posixRel.slice(slashIdx + 1) : posixRel
  const cleanBase = sanitizeFileNameSegment(rawBaseName)
  const shortKey = thumbKey.slice(0, 8)
  const suffix = `__${shortKey}.${ext}`
  const thumbFile = `${cleanBase}${suffix}`
  const candidate = folderRel ? `${folderRel}/${thumbFile}` : thumbFile

  const winPrefixLen = projectPath
    ? path.join(projectPath, META_DIR_NAME, 'thumbs').length + 1
    : 0
  const maxRelLen = winPrefixLen > 0 ? Math.max(48, 235 - winPrefixLen) : 160

  if (candidate.length <= maxRelLen && thumbFile.length <= 120) {
    return candidate
  }

  const maxNameChars = Math.max(16, Math.min(80, maxRelLen - (folderRel ? folderRel.length + 1 : 0) - suffix.length))
  const shortenedInFolder = `${shortenFileNameMiddle(cleanBase, maxNameChars)}${suffix}`
  const inFolderCandidate = folderRel ? `${folderRel}/${shortenedInFolder}` : shortenedInFolder
  if (inFolderCandidate.length <= maxRelLen) {
    return inFolderCandidate
  }

  const flatMaxName = Math.max(16, Math.min(80, maxRelLen - suffix.length))
  return `${shortenFileNameMiddle(cleanBase, flatMaxName)}${suffix}`
}
