import { MEDIA_FORMATS, normalizeMediaExtension } from '@folio/base-contract'

/**
 * L0 built-in misc blacklist：纯文本、配置、源码、日志、临时文件与系统可执行文件，
 * 立即标记 `IGNORED`，不进 `MISSING` 积压、也不触发 Eagle。
 *
 * 名单来自 `@folio/base-contract` 的媒体格式注册表（`thumbEligible: false`），
 * 不再单独维护——这也是项目库扫描器用的同一份数据。
 */
export const DEFAULT_IGNORED_EXTS: readonly string[] = MEDIA_FORMATS.filter(
  format => !format.thumbEligible,
).map(format => format.ext)

export const DEFAULT_IGNORED_EXT_SET: ReadonlySet<string> = new Set(DEFAULT_IGNORED_EXTS)

/**
 * 重型设计文件扩展名：超大时 WIC / Shell 可能挂起或 OOM。
 * 超过 `HEAVY_DESIGN_AVOID_BYTES` 的文件绕开 L1a/L1b，直接交给 L2 专项生成器。
 */
export const HEAVY_DESIGN_EXT_SET: ReadonlySet<string> = new Set(
  MEDIA_FORMATS.filter(format => format.heavy === true).map(format => format.ext),
)

export const HEAVY_DESIGN_AVOID_BYTES = 200 * 1024 * 1024 // 200 MB

export function normalizeExt(filePathOrExt: string): string {
  return normalizeMediaExtension(filePathOrExt)
}

export function isIgnoredThumbExt(
  filePathOrExt: string,
  extraIgnored?: ReadonlySet<string>,
): boolean {
  const ext = normalizeExt(filePathOrExt)
  if (!ext) return true
  if (DEFAULT_IGNORED_EXT_SET.has(ext)) return true
  if (extraIgnored && extraIgnored.has(ext)) return true
  return false
}

export function shouldAvoidHeavyInFastLayer(
  ext: string,
  fileSize?: number,
  thresholdBytes = HEAVY_DESIGN_AVOID_BYTES,
): boolean {
  if (typeof fileSize !== 'number' || !Number.isFinite(fileSize)) return false
  return HEAVY_DESIGN_EXT_SET.has(ext.toLowerCase()) && fileSize > thresholdBytes
}
