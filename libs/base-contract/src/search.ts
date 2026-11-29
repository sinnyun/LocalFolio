/**
 * 全盘搜索契约。
 *
 * 外部索引（Everything）只负责回答「哪些路径可能匹配」，元数据过滤
 * （`.folio-meta` 的标签/星级/备注）仍归本地 `query.ts` 的表达式引擎。
 * 因此这里刻意只描述「候选路径」与「通道状态」，不描述标签语义。
 */

/** 可用的外部索引通道。 */
export type SearchProviderId = 'everything-http' | 'everything-es'

/** `auto` 按 HTTP → es.exe 的顺序尝试；指定通道时只试那一个。 */
export type SearchPreference = 'auto' | SearchProviderId

/** 结果类型过滤。 */
export type SearchKind = 'all' | 'files' | 'folders'

export interface SearchHit {
  /** 规范化后的绝对路径；目录不带尾部分隔符。 */
  readonly path: string
  /** 文件名（含扩展名）。 */
  readonly name: string
  readonly isDirectory: boolean
  readonly sizeBytes: number | null
  /** 修改时间，epoch 毫秒；索引没给时为 null。 */
  readonly modifiedAt: number | null
  /** 与 `@folio/base-ui-kit` 的 `FileCategoryIcon` 对齐的分类。 */
  readonly category: string
}

export interface SearchSettings {
  /** 为空时按 PATH 与常见安装目录自动探测。 */
  readonly esPath: string
  /** Everything HTTP Server 基址；为空表示不使用该通道。 */
  readonly httpBaseUrl: string
  readonly prefer: SearchPreference
  /** 单次查询返回上限。 */
  readonly limit: number
}

export interface SearchProviderStatus {
  readonly id: SearchProviderId
  readonly available: boolean
  /** 版本、地址或不可用原因，直接展示给用户。 */
  readonly detail: string
}

export interface SearchStatusResult {
  readonly platform: string
  /** 当前设置下会优先使用的通道；都不可用时为 null。 */
  readonly activeProvider: SearchProviderId | null
  readonly providers: readonly SearchProviderStatus[]
  readonly settings: SearchSettings
}

export interface SearchQueryResult {
  readonly provider: SearchProviderId
  readonly query: string
  readonly tookMs: number
  /** 命中总数；es.exe 不返回总数时等于 `items.length`。 */
  readonly total: number
  readonly items: readonly SearchHit[]
}
