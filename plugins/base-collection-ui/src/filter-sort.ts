import {
  matchQuery,
  tryParseQueryExpression,
  type QueryFieldValues,
  type QueryNode,
} from '@folio/base-contract'

export type CollectionSortDirection = 'asc' | 'desc'

export function compareNaturalName(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

const QUERY_CACHE_LIMIT = 16
const queryCache = new Map<string, QueryNode | null>()

/**
 * 解析一次、逐项匹配。解析结果按查询字符串缓存，避免同一批渲染反复走词法分析；
 * 这是纯字符串运算，不引入额外线程，也不改变原来的逐项过滤成本。
 */
function parseCached(query: string): QueryNode | null {
  if (queryCache.has(query)) return queryCache.get(query) ?? null
  const { expression } = tryParseQueryExpression(query, { exactFields: ['tags'] })
  if (queryCache.size >= QUERY_CACHE_LIMIT) {
    const oldest = queryCache.keys().next().value
    if (oldest !== undefined) queryCache.delete(oldest)
  }
  queryCache.set(query, expression)
  return expression
}

export interface FilterItemsOptions<TItem> {
  readonly query?: string
  readonly getName?: (item: TItem) => string
  /** 提供更多可搜索字段（标签、路径等）。缺省时只搜索文件名。 */
  readonly getFields?: (item: TItem) => QueryFieldValues
  readonly category?: string
  readonly getCategory?: (item: TItem) => string
  readonly predicate?: (item: TItem) => boolean
}

export function filterItems<TItem>(
  items: readonly TItem[],
  options: FilterItemsOptions<TItem> = {},
): TItem[] {
  const { query, getName, getFields, category, getCategory, predicate } = options
  const normalizedQuery = query?.trim().toLowerCase() ?? ''
  const hasCategoryFilter = Boolean(category && category !== 'all')
  const hasQueryText = normalizedQuery.length > 0
  const canQuery = Boolean(getName || getFields)

  // 语法不成立的输入按「整串子串」处理：既不清空列表，也不静默改变用户意图。
  const expression = hasQueryText && canQuery ? parseCached(query!.trim()) : null
  const useExpression = Boolean(expression && canQuery)
  const legacyContains = hasQueryText && canQuery && !useExpression

  return items.filter(item => {
    if (hasCategoryFilter && getCategory && getCategory(item) !== category) {
      return false
    }
    if (hasQueryText && canQuery) {
      if (useExpression) {
        const values = getFields?.(item) ?? { filename: getName?.(item) }
        // 只有明确提供了多字段来源时才跨字段搜索，否则保持「只搜文件名」的旧语义。
        if (!matchQuery(expression, values, getFields ? {} : { searchFields: ['filename'] })) {
          return false
        }
      } else if (legacyContains) {
        const fieldValue = getFields?.(item)?.filename
        const text = typeof fieldValue === 'string' ? fieldValue : getName?.(item)
        if (!text || !text.toLowerCase().includes(normalizedQuery)) return false
      }
    }
    if (predicate && !predicate(item)) {
      return false
    }
    return true
  })
}

export interface SortByNaturalNameOptions<TItem> {
  readonly getName: (item: TItem) => string
  readonly direction?: CollectionSortDirection
  readonly isFolder?: (item: TItem) => boolean
  readonly foldersFirst?: boolean
}

export function sortByNaturalName<TItem>(
  items: readonly TItem[],
  options: SortByNaturalNameOptions<TItem>,
): TItem[] {
  const {
    getName,
    direction = 'asc',
    isFolder,
    foldersFirst = false,
  } = options
  const factor = direction === 'asc' ? 1 : -1

  return [...items].sort((a, b) => {
    if (foldersFirst && isFolder) {
      const aFolder = isFolder(a)
      const bFolder = isFolder(b)
      if (aFolder !== bFolder) return aFolder ? -1 : 1
    }
    return compareNaturalName(getName(a), getName(b)) * factor
  })
}

export interface FilterAndSortItemsOptions<TItem> extends FilterItemsOptions<TItem> {
  readonly getName: (item: TItem) => string
  readonly direction?: CollectionSortDirection
  readonly isFolder?: (item: TItem) => boolean
  readonly foldersFirst?: boolean
  readonly compare?: (a: TItem, b: TItem) => number
}

export function filterAndSortItems<TItem>(
  items: readonly TItem[],
  options: FilterAndSortItemsOptions<TItem>,
): TItem[] {
  const {
    query,
    getName,
    getFields,
    category,
    getCategory,
    predicate,
    direction = 'asc',
    isFolder,
    foldersFirst = false,
    compare,
  } = options

  const filtered = filterItems(items, {
    query,
    getName,
    getFields,
    category,
    getCategory,
    predicate,
  })

  if (!compare) {
    return sortByNaturalName(filtered, {
      getName,
      direction,
      isFolder,
      foldersFirst,
    })
  }

  const factor = direction === 'asc' ? 1 : -1
  return [...filtered].sort((a, b) => {
    if (foldersFirst && isFolder) {
      const aFolder = isFolder(a)
      const bFolder = isFolder(b)
      if (aFolder !== bFolder) return aFolder ? -1 : 1
    }
    const cmp = compare(a, b)
    if (cmp !== 0) return cmp * factor
    return compareNaturalName(getName(a), getName(b))
  })
}

export interface FilterAndSortGroupsOptions<TGroup, TItem> {
  readonly getItems: (group: TGroup) => readonly TItem[]
  readonly withItems: (group: TGroup, items: readonly TItem[]) => TGroup
  readonly itemOptions: FilterAndSortItemsOptions<TItem>
  readonly keepEmptyGroups?: boolean
  readonly compareGroups?: (a: TGroup, b: TGroup) => number
}

export function filterAndSortGroups<TGroup, TItem>(
  groups: readonly TGroup[],
  options: FilterAndSortGroupsOptions<TGroup, TItem>,
): TGroup[] {
  const {
    getItems,
    withItems,
    itemOptions,
    keepEmptyGroups = false,
    compareGroups,
  } = options

  const nextGroups: TGroup[] = []
  for (const group of groups) {
    const nextItems = filterAndSortItems(getItems(group), itemOptions)
    if (!keepEmptyGroups && nextItems.length === 0) continue
    nextGroups.push(withItems(group, nextItems))
  }

  if (compareGroups) {
    nextGroups.sort(compareGroups)
  }

  return nextGroups
}
