import fsp from 'node:fs/promises'
import path from 'node:path'
import { FolioError } from '@folio/base-contract'

/**
 * 文件名规则。
 *
 * 工作台面向 Windows 桌面，界面里的「新建 / 重命名」直接落到 NTFS，因此这里按
 * Windows 资源管理器的口径做最严格的一份校验；POSIX 平台只会更宽松。
 */
const INVALID_CHARS = /[<>:"/\\|?*\u0000-\u001f]/
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i
const MAX_NAME_LENGTH = 255

export interface NameParts {
  readonly stem: string
  readonly ext: string
}

/** 拆出主名与扩展名（扩展名保留前导点）；`.gitignore` 这类点文件整体视为主名。 */
export function splitFileName(name: string): NameParts {
  const trimmed = name.trim()
  const dot = trimmed.lastIndexOf('.')
  if (dot <= 0) return { stem: trimmed, ext: '' }
  if (dot === trimmed.length - 1) return { stem: trimmed.slice(0, dot), ext: '.' }
  return { stem: trimmed.slice(0, dot), ext: trimmed.slice(dot) }
}

/** 校验并返回可落盘的文件名；不合法时抛出带中文说明的 `FolioError`。 */
export function assertEntryName(raw: string): string {
  const name = raw.trim()
  if (!name) {
    throw new FolioError('invalid_name', '名称不能为空', 400)
  }
  if (name.length > MAX_NAME_LENGTH) {
    throw new FolioError('invalid_name', `名称不能超过 ${MAX_NAME_LENGTH} 个字符`, 400)
  }
  if (INVALID_CHARS.test(name)) {
    throw new FolioError('invalid_name', '名称不能包含 < > : " / \\ | ? * 或控制字符', 400)
  }
  if (name === '.' || name === '..') {
    throw new FolioError('invalid_name', '名称不能是 . 或 ..', 400)
  }
  if (RESERVED_NAMES.test(name)) {
    throw new FolioError('invalid_name', `「${name}」是系统保留名称`, 400)
  }
  if (process.platform === 'win32' && /[ .]$/.test(name)) {
    throw new FolioError('invalid_name', '名称不能以空格或句点结尾', 400)
  }
  return name
}

/** 「副本」风格的候选名：`photo.png` → `photo (2).png`。 */
export function buildCopyName(name: string, index: number): string {
  const { stem, ext } = splitFileName(name)
  const suffix = index <= 1 ? ' - 副本' : ` - 副本 (${index})`
  return `${stem}${suffix}${ext}`
}

export interface BatchNameContext {
  readonly name: string
  readonly ext: string
  readonly index: number
  readonly parent: string
  readonly date: Date
}

/**
 * 批量重命名模板。支持的占位符：
 *
 * - `{name}` 原主名（不含扩展名）
 * - `{ext}` 扩展名（不含前导点）
 * - `{n}` 序号（从 1 开始）
 * - `{nn}` / `{nnn}` 补零序号
 * - `{date}` `yyyyMMdd`
 * - `{parent}` 所在目录名
 */
export function buildBatchName(pattern: string, context: BatchNameContext): string {
  const { name, ext, index, parent, date } = context
  const extWithoutDot = ext.startsWith('.') ? ext.slice(1) : ext
  const yyyy = String(date.getFullYear())
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const replaced = pattern
    .replaceAll('{name}', name)
    .replaceAll('{ext}', extWithoutDot)
    .replaceAll('{parent}', parent)
    .replaceAll('{date}', `${yyyy}${mm}${dd}`)
    .replaceAll('{nnn}', String(index).padStart(3, '0'))
    .replaceAll('{nn}', String(index).padStart(2, '0'))
    .replaceAll('{n}', String(index))
  return replaced.trim()
}

/** 目标名未被占用则原样返回，否则在扩展名前追加 ` (2)`、` (3)`… */
export async function allocateUniqueName(dirPath: string, desiredName: string): Promise<string> {
  const candidate = assertEntryName(desiredName)
  if (!(await nameExists(dirPath, candidate))) return candidate
  const { stem, ext } = splitFileName(candidate)
  for (let index = 2; index <= 9999; index += 1) {
    const next = `${stem} (${index})${ext}`
    if (!(await nameExists(dirPath, next))) return next
  }
  throw new FolioError('name_conflict', '同名文件过多，无法生成唯一名称', 409)
}

export async function nameExists(dirPath: string, name: string): Promise<boolean> {
  try {
    await fsp.lstat(path.join(dirPath, name))
    return true
  } catch {
    return false
  }
}

/** 不区分大小写地判断两个路径是否指向同一位置（Windows 语义）。 */
export function samePath(a: string, b: string): boolean {
  const left = path.resolve(a)
  const right = path.resolve(b)
  return process.platform === 'win32'
    ? left.toLowerCase() === right.toLowerCase()
    : left === right
}
