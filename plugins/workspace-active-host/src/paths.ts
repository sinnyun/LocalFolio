import path from 'node:path'

/**
 * 路径规范化：与项目库 `classify.ts` 的口径一致——统一分隔符、去掉尾部分隔符、小写。
 *
 * 刻意不做软链接解析、不做大小写感知之外的智能重写：用户给的路径是什么就是什么，
 * 只保证「同一个文件夹的不同写法」落到同一个键上。
 */
export function normalizeProjectPath(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === '') return ''

  const unified = trimmed.replace(/\//g, '\\')
  const resolved = path.win32.isAbsolute(unified) ? unified : path.win32.resolve(unified)

  // 盘根（`D:\`）保留反斜杠，其余去掉尾部分隔符。
  const withoutTrailing = resolved.replace(/\\+$/, '')
  const safe = withoutTrailing === '' ? resolved : withoutTrailing
  const isDriveRoot = /^[a-zA-Z]:$/.test(safe)
  const final = isDriveRoot ? `${safe}\\` : safe

  return final.replace(/\//g, '\\').toLowerCase()
}

/** 默认显示名：取文件夹名；盘根没有名字，退回盘符。 */
export function defaultDisplayName(rawPath: string): string {
  const normalized = rawPath.replace(/[\\/]+$/, '')
  if (/^[a-zA-Z]:$/.test(normalized)) return normalized.toUpperCase()
  const base = path.win32.basename(normalized)
  return base === '' ? rawPath : base
}

export function isAbsolutePath(raw: string): boolean {
  return path.win32.isAbsolute(raw.trim())
}
