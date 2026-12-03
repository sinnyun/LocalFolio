import { ProjectManifestSchema, type ProjectManifest } from '@folio/base-contract'

/**
 * `.folio-meta/manifest.json` 的兼容读取。
 *
 * 项目清单是用户元数据的唯一副本（标签、摘要、类型、封面、归档记录都在里面），但它不经由
 * `@folio/base-storage-host` 的 JSON Store 写入，因此拿不到那套版本信封与宽容读取。
 * 一旦 schema 漂移（新增必填字段、字段改名）导致严格校验失败，旧代码会当作「没有清单」，
 * 紧接着重扫就会用空标签覆盖用户内容。
 *
 * 这里补上最小但关键的半个纪律：**结构漂移不等于数据不存在**。
 * 只要还能认出这是同一个项目，就用默认值补齐缺失字段后继续用，
 * 让「加字段」这类演进不再需要一次性重扫。
 *
 * 不做的事（刻意）：
 * - 不猜未来版本：`version !== 1` 且严格校验失败时返回 null，不把未知结构当 v1 硬解释。
 * - 不在这里写盘：修复结果由正常的写入路径落盘，读取路径保持只读。
 */

export interface ManifestRepairResult {
  readonly manifest: ProjectManifest
  /** 是否发生了补齐（true 表示原文件缺少字段，下次写入会补全）。 */
  readonly repaired: boolean
  /** 被丢弃的未知顶层字段名，供诊断日志使用。 */
  readonly droppedKeys: readonly string[]
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 可选但必须原样保留的顶层字段：不写进骨架（避免给旧清单凭空补一层），但修复时不许丢。 */
const PRESERVED_OPTIONAL_KEYS = ['layers', 'projectCanvas'] as const

function manifestSkeleton(raw: Record<string, unknown>): Record<string, unknown> {
  const now = Date.now()
  const projectId = typeof raw.projectId === 'string' ? raw.projectId : ''
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name : projectId
  const stats = isPlainObject(raw.stats)
    ? raw.stats
    : { fileCount: 0, folderCount: 0, totalBytes: 0, categories: {} }
  const groups = Array.isArray(raw.groups) ? raw.groups : []

  return {
    version: 1,
    projectId,
    name,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
    lastScannedAt: typeof raw.lastScannedAt === 'number' ? raw.lastScannedAt : now,
    coverRelPath: typeof raw.coverRelPath === 'string' ? raw.coverRelPath : null,
    coverThumbFile: typeof raw.coverThumbFile === 'string' ? raw.coverThumbFile : null,
    summary: '',
    projectType: '',
    tags: [],
    aiExtractedAt: null,
    aiLastTrace: null,
    archive: null,
    stats,
    fingerprintDigest: typeof raw.fingerprintDigest === 'string' ? raw.fingerprintDigest : '',
    groups,
  }
}

/**
 * 严格校验失败后尝试一次宽容修复。返回 null 表示「无法安全识别」，调用方应按缺失处理。
 */
export function repairProjectManifest(raw: unknown): ManifestRepairResult | null {
  if (!isPlainObject(raw)) return null

  const version = raw.version
  // 未知版本不硬解释：未来版本可能有我们读不懂的语义，静默降级会毁数据。
  if (typeof version === 'number' && version !== 1) return null
  if (typeof raw.projectId !== 'string' || !raw.projectId) return null

  const skeleton = manifestSkeleton(raw)
  const merged: Record<string, unknown> = { ...skeleton }
  // `layers` 是可选字段，不在骨架里但必须原样保留，否则修复会顺手丢掉 AI 分层。
  const knownKeys = new Set([...Object.keys(skeleton), ...PRESERVED_OPTIONAL_KEYS])
  const droppedKeys: string[] = []

  for (const [key, value] of Object.entries(raw)) {
    if (!knownKeys.has(key)) {
      droppedKeys.push(key)
      continue
    }
    if (value === undefined) continue
    merged[key] = value
  }

  const parsed = ProjectManifestSchema.safeParse(merged)
  if (!parsed.success) return null
  return { manifest: parsed.data, repaired: true, droppedKeys }
}

export interface ManifestParseResult {
  readonly manifest: ProjectManifest
  readonly repaired: boolean
  readonly droppedKeys: readonly string[]
}

/**
 * 读清单的单一入口：先严格校验，失败再宽容修复。
 * 两者都失败才算「没有清单」。
 */
export function parseProjectManifest(raw: unknown): ManifestParseResult | null {
  const strict = ProjectManifestSchema.safeParse(raw)
  if (strict.success) {
    return { manifest: strict.data, repaired: false, droppedKeys: [] }
  }
  return repairProjectManifest(raw)
}
