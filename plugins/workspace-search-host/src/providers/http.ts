import type { SearchKind } from '@folio/base-contract'
import type { RawSearchHit } from './types.js'

/**
 * Everything HTTP Server 通道。
 *
 * 与 `es.exe` 通道相比：一次查询只是一次 `fetch`（毫秒级），并且带回
 * `totalResults` 与 `offset` 分页能力。代价是需要在 Everything 设置里
 * 手动启用 HTTP Server（默认关闭），并把监听地址限制在 127.0.0.1。
 *
 * 线上格式（`http_server.c`）：
 *   { "totalResults": N, "results": [{ type, name, path?, size?, date_modified? }] }
 * `path` 是父目录，完整路径要自己拼；`size` 与 `date_modified` 是字符串
 * （避免 64 位精度丢失），`date_modified` 是 FILETIME。
 */

export type FetchLike = (input: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  text(): Promise<string>
}>

/** FILETIME(100ns since 1601-01-01) → epoch ms */
const FILETIME_EPOCH_MS = 11_644_473_600_000

function filetimeToMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const raw = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(raw) || raw <= 0) return null
  return raw / 10_000 - FILETIME_EPOCH_MS
}

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

export function buildHttpUrl(baseUrl: string, input: {
  readonly query: string
  readonly limit: number
}): string {
  const url = new URL(`${normalizeBaseUrl(baseUrl)}/`)
  url.searchParams.set('search', input.query)
  url.searchParams.set('json', '1')
  url.searchParams.set('count', String(input.limit))
  url.searchParams.set('path_column', '1')
  url.searchParams.set('size_column', '1')
  url.searchParams.set('date_modified_column', '1')
  return url.toString()
}

export function parseHttpPayload(text: string): RawSearchHit[] {
  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    return []
  }
  if (!payload || typeof payload !== 'object') return []
  const results = (payload as { results?: unknown }).results
  if (!Array.isArray(results)) return []

  const hits: RawSearchHit[] = []
  for (const row of results) {
    if (!row || typeof row !== 'object') continue
    const record = row as Record<string, unknown>
    const name = typeof record.name === 'string' ? record.name : ''
    if (!name) continue
    const parent = typeof record.path === 'string' ? record.path : ''
    const isDirectory = record.type === 'folder'
    const path = parent ? `${parent.replace(/\\+$/, '')}\\${name}` : name
    if (!path) continue

    const rawSize = typeof record.size === 'number' ? record.size : Number(record.size)
    hits.push({
      path,
      name,
      isDirectory,
      sizeBytes: Number.isFinite(rawSize) && rawSize >= 0 ? rawSize : null,
      modifiedAt: filetimeToMs(record.date_modified),
    })
  }
  return hits
}

export function parseHttpTotal(text: string): number {
  try {
    const payload = JSON.parse(text) as { totalResults?: unknown }
    const total = Number(payload.totalResults)
    return Number.isFinite(total) ? total : 0
  } catch {
    return 0
  }
}

export interface HttpProbe {
  readonly available: boolean
  readonly detail: string
}

export async function probeHttp(
  baseUrl: string,
  fetchImpl: FetchLike,
  timeoutMs = 1200,
): Promise<HttpProbe> {
  const normalized = normalizeBaseUrl(baseUrl)
  if (!normalized) return { available: false, detail: '未配置 HTTP 地址' }

  const signal = AbortSignal.timeout(timeoutMs)
  try {
    const response = await fetchImpl(`${normalized}/?search=&json=1&count=1`, { signal })
    if (!response.ok) {
      return { available: false, detail: `HTTP ${response.status}` }
    }
    const text = await response.text()
    if (!text.includes('totalResults')) {
      return { available: false, detail: '响应不是 Everything JSON' }
    }
    return { available: true, detail: normalized }
  } catch {
    return { available: false, detail: '连不上（是否已启用 HTTP Server）' }
  }
}

export async function runHttpQuery(
  baseUrl: string,
  input: { readonly query: string; readonly limit: number; readonly kind: SearchKind },
  fetchImpl: FetchLike,
  options: { readonly timeoutMs?: number; readonly signal?: AbortSignal } = {},
): Promise<{ readonly hits: RawSearchHit[]; readonly total: number }> {
  const provided = options.signal
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 2500)
  const signal = provided ? AbortSignal.any([provided, timeout]) : timeout

  const response = await fetchImpl(buildHttpUrl(baseUrl, input), { signal })
  if (!response.ok) {
    throw new Error(`Everything HTTP 返回 ${response.status}`)
  }
  const text = await response.text()
  const hits = parseHttpPayload(text)

  // HTTP 通道没有类型开关：文件夹/文件在本地过滤，避免为同一份索引打两次请求。
  const filtered =
    input.kind === 'all'
      ? hits
      : hits.filter(hit => (input.kind === 'folders' ? hit.isDirectory : !hit.isDirectory))

  return { hits: filtered, total: parseHttpTotal(text) }
}
