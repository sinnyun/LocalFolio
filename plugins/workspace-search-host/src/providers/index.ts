import path from 'node:path'
import { existsSync } from 'node:fs'
import type {
  SearchKind,
  SearchProviderId,
  SearchProviderStatus,
  SearchSettings,
} from '@folio/base-contract'
import { probeEs, runEsQuery, runEsProcess, type EsRunner } from './es.js'
import {
  normalizeBaseUrl,
  probeHttp,
  runHttpQuery,
  type FetchLike,
} from './http.js'
import type { RawSearchHit } from './types.js'

export interface SearchQuerySpec {
  readonly query: string
  readonly limit: number
  readonly kind: SearchKind
  readonly scopePath?: string
}

export interface ProviderDeps {
  readonly runner: EsRunner
  readonly fetchImpl: FetchLike
  /** 用于跳过明确不存在的候选路径；测试可注入。 */
  readonly exists: (candidate: string) => boolean
  readonly env: NodeJS.ProcessEnv
}

export function createProviderDeps(overrides: Partial<ProviderDeps> = {}): ProviderDeps {
  return {
    runner: overrides.runner ?? runEsProcess,
    fetchImpl: overrides.fetchImpl ?? ((input, init) => fetch(input, init)),
    exists: overrides.exists ?? ((candidate: string) => existsSync(candidate)),
    env: overrides.env ?? process.env,
  }
}

/**
 * `es.exe` 候选路径：显式配置优先，其次 PATH，最后常见安装位置。
 * 裸 `es.exe` 交给系统在 PATH 里找，因此不能拿 `exists` 预先筛掉它。
 */
export function esPathCandidates(settings: SearchSettings, deps: ProviderDeps): string[] {
  const candidates: string[] = []
  const explicit = settings.esPath.trim()
  if (explicit) candidates.push(explicit)
  candidates.push('es.exe')

  const { env } = deps
  const programFiles = env['ProgramFiles']
  if (programFiles) candidates.push(path.join(programFiles, 'Everything', 'es.exe'))
  const programFilesX86 = env['ProgramFiles(x86)']
  if (programFilesX86) candidates.push(path.join(programFilesX86, 'Everything', 'es.exe'))
  const localAppData = env['LOCALAPPDATA']
  if (localAppData) candidates.push(path.join(localAppData, 'Programs', 'Everything', 'es.exe'))

  const seen = new Set<string>()
  return candidates.filter(candidate => {
    const key = candidate.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    // 显式配置一律保留：用户既然写了就用它，存在性检查只是给探测加的那层省事优化。
    if (candidate === explicit) return true
    // 有盘符/分隔符的路径先验存在性；裸可执行名留给 PATH 解析。
    const isBare = !candidate.includes('\\') && !candidate.includes('/')
    return isBare || deps.exists(candidate)
  })
}

export async function detectProviders(
  settings: SearchSettings,
  deps: ProviderDeps,
  signal?: AbortSignal,
): Promise<SearchProviderStatus[]> {
  const httpBase = normalizeBaseUrl(settings.httpBaseUrl)
  const httpProbe = httpBase
    ? await probeHttp(httpBase, deps.fetchImpl)
    : { available: false, detail: '未配置 HTTP 地址' }

  let esVersion: string | null = null
  for (const candidate of esPathCandidates(settings, deps)) {
    esVersion = await probeEs(candidate, deps.runner, signal)
    if (esVersion) break
  }

  return [
    {
      id: 'everything-http',
      available: httpProbe.available,
      detail: httpProbe.available ? httpBase : httpProbe.detail,
    },
    {
      id: 'everything-es',
      available: Boolean(esVersion),
      detail: esVersion ? `es.exe ${esVersion}` : '未找到 es.exe',
    },
  ]
}

export function pickActiveProvider(
  settings: SearchSettings,
  statuses: readonly SearchProviderStatus[],
): SearchProviderId | null {
  const available = (id: SearchProviderId): boolean =>
    statuses.some(status => status.id === id && status.available)

  if (settings.prefer !== 'auto') {
    return available(settings.prefer) ? settings.prefer : null
  }
  if (normalizeBaseUrl(settings.httpBaseUrl) && available('everything-http')) {
    return 'everything-http'
  }
  if (available('everything-es')) return 'everything-es'
  return null
}

export interface ProviderRunResult {
  readonly provider: SearchProviderId
  readonly hits: readonly RawSearchHit[]
  readonly total: number
}

export async function runProviderSearch(
  provider: SearchProviderId,
  spec: SearchQuerySpec,
  settings: SearchSettings,
  deps: ProviderDeps,
  signal?: AbortSignal,
): Promise<ProviderRunResult> {
  if (provider === 'everything-http') {
    const { hits, total } = await runHttpQuery(
      settings.httpBaseUrl,
      { query: spec.query, limit: spec.limit, kind: spec.kind },
      deps.fetchImpl,
      signal ? { signal } : {},
    )
    return { provider, hits, total }
  }

  let lastError: unknown = null
  for (const candidate of esPathCandidates(settings, deps)) {
    try {
      const hits = await runEsQuery(
        candidate,
        {
          query: spec.query,
          limit: spec.limit,
          kind: spec.kind,
          ...(spec.scopePath ? { scopePath: spec.scopePath } : {}),
        },
        deps.runner,
        signal ? { signal } : {},
      )
      return { provider, hits, total: hits.length }
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error('es.exe 不可用')
}

/** 设置里选择通道后的尝试顺序；`auto` 先 HTTP 再 es.exe。 */
export function providerOrder(
  settings: SearchSettings,
  cooldown: ReadonlySet<SearchProviderId> = new Set(),
): SearchProviderId[] {
  const ordered: SearchProviderId[] =
    settings.prefer === 'auto' ? ['everything-http', 'everything-es'] : [settings.prefer]
  return ordered.filter(id => {
    if (cooldown.has(id)) return false
    if (id === 'everything-http' && !normalizeBaseUrl(settings.httpBaseUrl)) return false
    return true
  })
}
