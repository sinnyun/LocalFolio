import path from 'node:path'

const WINDOWS = process.platform === 'win32'

/**
 * 路径规范化：统一分隔符、去掉尾部分隔符、Windows 上小写。
 *
 * 存储键要满足「同一个文件夹的不同写法落到同一个键上」，所以按平台规则解析：
 * Windows 上文件系统不区分大小写（`D:\Work` 与 `d:\work` 是同一个文件夹），
 * 必须小写；POSIX 上大小写是两个不同的文件夹，并且 `/tmp/x` 一旦被改写成
 * `\tmp\x` 在本机就打不开了，所以原样保留。
 *
 * 刻意不做软链接解析、不做大小写感知之外的智能重写：用户给的路径是什么就是
 * 什么。
 */
export function normalizeProjectPath(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === '') return ''

  if (!WINDOWS) {
    const resolved = path.resolve(trimmed)
    const withoutTrailing = resolved.replace(/\/+$/, '')
    return withoutTrailing === '' ? resolved : withoutTrailing
  }

  const unified = trimmed.replace(/\//g, '\\')
  const resolved = path.win32.isAbsolute(unified) ? unified : path.win32.resolve(unified)

  // 盘根（`D:\`）保留反斜杠，其余去掉尾部分隔符。
  const withoutTrailing = resolved.replace(/\\+$/, '')
  const safe = withoutTrailing === '' ? resolved : withoutTrailing
  const isDriveRoot = /^[a-zA-Z]:$/.test(safe)
  const final = isDriveRoot ? `${safe}\\` : safe

  return final.toLowerCase()
}

/** 默认显示名：取文件夹名；盘根没有名字，退回盘符。 */
export function defaultDisplayName(rawPath: string): string {
  const normalized = rawPath.replace(/[\\/]+$/, '')
  if (/^[a-zA-Z]:$/.test(normalized)) return normalized.toUpperCase()
  const base = (WINDOWS ? path.win32 : path.posix).basename(normalized)
  return base === '' ? rawPath : base
}

export function isAbsolutePath(raw: string): boolean {
  const trimmed = raw.trim()
  return WINDOWS ? path.win32.isAbsolute(trimmed) : path.isAbsolute(trimmed)
}
