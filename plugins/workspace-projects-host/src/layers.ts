import type {
  AiExtractionOutput,
  ProjectAiLayer,
  ProjectContentLayer,
  ProjectLayers,
  ProjectManifest,
} from '@folio/base-contract'

/**
 * 人工 / AI 内容分层的纯函数实现。
 *
 * 分工：
 * - `manual`：用户在 Inspector 里写的标签、摘要、类型。只由人工写入路径改动。
 * - `ai`：AI 分析产物，连同 provider / model 一起记录。重新分析是整层原子替换。
 * - 扁平字段 `tags/summary/projectType` 是**投影缓存**，永远等于 `resolveProjectLayers`
 *   的结果。旧版界面、索引与筛选读扁平字段即可，不必感知分层。
 *
 * 由此得到的保证：AI 重新分析永远不会让用户手写的标签消失；
 * 清空 AI 内容也不会动人工内容。
 */

export interface ProjectContentPatch {
  readonly tags?: readonly string[]
  readonly summary?: string
  readonly projectType?: string
}

export interface ProjectContentProjection {
  readonly tags: readonly string[]
  readonly summary: string
  readonly projectType: string
}

export function emptyContentLayer(now = 0): ProjectContentLayer {
  return { tags: [], summary: '', projectType: '', updatedAt: now }
}

function layerHasTags(layer: ProjectContentLayer | null): boolean {
  return Boolean(layer && layer.tags.length > 0)
}

function layerHasText(value: string | null | undefined): boolean {
  return Boolean(value && value.trim().length > 0)
}

/**
 * 解析清单的实际分层。旧版清单没有 `layers`，其中的扁平内容整体视为人工层：
 * 这些内容可能是上一版 AI 写的，但把不确定来源的内容当成人工内容，
 * 是唯一不会让用户丢数据的假设。
 */
export function resolveProjectLayers(manifest: ProjectManifest): ProjectLayers {
  if (manifest.layers) return manifest.layers
  return {
    manual: {
      tags: [...manifest.tags],
      summary: manifest.summary,
      projectType: manifest.projectType,
      updatedAt: manifest.updatedAt,
    },
    ai: null,
  }
}

/**
 * 逐字段合并。
 *
 * 标签是集合语义：人工新加的标签不应把 AI 标签挤出视野，所以投影取两层并集
 * （AI 在前、人工补充在后，去重）。移除标签时两层都会被剪掉，所以并集不会
 * 让用户"删不掉"某个标签。
 *
 * 摘要是单值语义：人工写过就以人工为准，AI 只能填空白。
 */
export function projectContentProjection(layers: ProjectLayers): ProjectContentProjection {
  const { manual, ai } = layers
  const mergedTags: string[] = []
  const seen = new Set<string>()
  for (const tag of [...(ai?.tags ?? []), ...manual.tags]) {
    if (seen.has(tag)) continue
    seen.add(tag)
    mergedTags.push(tag)
  }
  return {
    tags: mergedTags,
    summary: layerHasText(manual.summary) ? manual.summary : ai?.summary ?? '',
    projectType: layerHasText(manual.projectType) ? manual.projectType : ai?.projectType ?? '',
  }
}

function stampProjection(
  manifest: ProjectManifest,
  layers: ProjectLayers,
  updatedAt: number,
): ProjectManifest {
  const projection = projectContentProjection(layers)
  return {
    ...manifest,
    updatedAt,
    layers,
    tags: [...projection.tags],
    summary: projection.summary,
    projectType: projection.projectType,
  }
}

function mergeLayer(
  current: ProjectContentLayer,
  patch: ProjectContentPatch,
  now: number,
): ProjectContentLayer {
  return {
    tags: patch.tags === undefined ? current.tags : [...patch.tags],
    summary: patch.summary === undefined ? current.summary : patch.summary,
    projectType: patch.projectType === undefined ? current.projectType : patch.projectType,
    updatedAt: now,
  }
}

/** 人工编辑：只动 manual 层，AI 层原样保留。 */
export function applyManualContent(
  manifest: ProjectManifest,
  patch: ProjectContentPatch,
  now = Date.now(),
): ProjectManifest {
  const layers = resolveProjectLayers(manifest)
  return stampProjection(
    manifest,
    { ...layers, manual: mergeLayer(layers.manual, patch, now) },
    now,
  )
}

export interface ProjectAiContentMeta {
  readonly provider: string
  readonly model: string
}

/** AI 分析结果：整层原子替换，人工层保持不变。 */
export function applyAiContent(
  manifest: ProjectManifest,
  extracted: AiExtractionOutput,
  meta: ProjectAiContentMeta,
  now = Date.now(),
): ProjectManifest {
  const layers = resolveProjectLayers(manifest)
  const ai: ProjectAiLayer = {
    tags: [...extracted.tags],
    summary: extracted.summary,
    projectType: extracted.projectType,
    updatedAt: now,
    provider: meta.provider,
    model: meta.model,
  }
  return {
    ...stampProjection(manifest, { ...layers, ai }, now),
    aiExtractedAt: now,
  }
}

/** 清空 AI 内容：人工层与技术元信息不受影响。 */
export function clearAiContent(manifest: ProjectManifest, now = Date.now()): ProjectManifest {
  const layers = resolveProjectLayers(manifest)
  if (!layers.ai && manifest.aiExtractedAt === null && manifest.aiLastTrace === null) return manifest
  return {
    ...stampProjection(manifest, { ...layers, ai: null }, now),
    aiExtractedAt: null,
    aiLastTrace: null,
  }
}

/**
 * 移除标签：用户的显式意图作用于两层。
 * 只删人工层会让「AI 打的那个标签」继续出现，用户会认为删除没生效。
 */
export function removeTagsFromAllLayers(
  manifest: ProjectManifest,
  remove: ReadonlySet<string>,
  now = Date.now(),
): ProjectManifest {
  if (remove.size === 0) return manifest
  const layers = resolveProjectLayers(manifest)
  const filterTags = (tags: readonly string[]): string[] =>
    tags.filter(tag => !remove.has(tag))
  const nextLayers: ProjectLayers = {
    manual: { ...layers.manual, tags: filterTags(layers.manual.tags), updatedAt: now },
    ai: layers.ai
      ? { ...layers.ai, tags: filterTags(layers.ai.tags), updatedAt: now }
      : null,
  }
  return stampProjection(manifest, nextLayers, now)
}

export function hasManualContent(layers: ProjectLayers): boolean {
  return (
    layerHasTags(layers.manual) ||
    layerHasText(layers.manual.summary) ||
    layerHasText(layers.manual.projectType)
  )
}

/**
 * 能否执行「清空 AI 内容」。
 *
 * 旧版清单（没有 `layers`）没有分层信息：里面的标签/摘要可能是上一版 AI 写的，
 * 但我们无法区分。此时清空只能把内容整体当人工内容保留下来——用户会看到
 * 「点了没反应，只掉了 AI 标记」。这种情况必须明确拒绝并提示重新 AI 提取一次，
 * 而不是假装清空成功。
 */
export function canClearAiContent(manifest: ProjectManifest): boolean {
  return manifest.layers !== undefined && manifest.layers.ai !== null
}
