import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import {
  FolioError,
  defineAction,
  type FolioFsService,
  type FolioNativeService,
  type FolioRuntimeService,
  type FolioStorageService,
  type SearchHit,
  type SearchProviderId,
  type SearchQueryResult,
  type SearchStatusResult,
} from '@folio/base-contract'
import { SearchSettingsSchema, createDefaultSearchSettings } from './settings.js'
import {
  createProviderDeps,
  detectProviders,
  pickActiveProvider,
  providerOrder,
  runProviderSearch,
  type ProviderDeps,
  type SearchQuerySpec,
} from './providers/index.js'
import type { RawSearchHit } from './providers/types.js'

export interface RegisterFeatureSearchHostOptions {
  readonly runtime: FolioRuntimeService
  readonly storage: FolioStorageService
  readonly fs?: FolioFsService
  readonly native?: FolioNativeService
  /** 测试注入点：自定义 es.exe 执行器 / fetch / 环境变量。 */
  readonly deps?: Partial<ProviderDeps>
  /** 测试注入点：绕开探测缓存。 */
  readonly now?: () => number
}

/** 通道探测结果的缓存时长：`es.exe -version` 每次要起一个进程，不能每帧都探。 */
const STATUS_TTL_MS = 15_000
/** HTTP 通道探测失败后的冷却时长，避免每帧都白等一次超时。 */
const HTTP_COOLDOWN_MS = 30_000

export function registerFeatureSearchHost(options: RegisterFeatureSearchHostOptions): () => void {
  const { runtime, storage, fs: fsService, native } = options
  const deps = createProviderDeps(options.deps ?? {})
  const now = options.now ?? (() => Date.now())
  const settingsStore = storage
    .forPlugin('feature-search-host')
    .jsonStore('settings.json', SearchSettingsSchema, createDefaultSearchSettings)

  let statusCache: { readonly at: number; readonly value: SearchStatusResult } | null = null
  const cooldownUntil = new Map<SearchProviderId, number>()

  const classify = (hit: RawSearchHit): string => {
    if (hit.isDirectory) return 'folder'
    if (!fsService) return 'other'
    try {
      return fsService.classifyFile(hit.path).category
    } catch {
      return 'other'
    }
  }

  const toHit = (hit: RawSearchHit): SearchHit => ({
    path: hit.path,
    name: hit.name,
    isDirectory: hit.isDirectory,
    sizeBytes: hit.sizeBytes,
    modifiedAt: hit.modifiedAt,
    category: classify(hit),
  })

  const buildStatus = async (): Promise<SearchStatusResult> => {
    const cached = statusCache
    if (cached && now() - cached.at < STATUS_TTL_MS) return cached.value

    const settings = await settingsStore.read()
    const providers = await detectProviders(settings, deps)
    const value: SearchStatusResult = {
      platform: process.platform,
      activeProvider: pickActiveProvider(settings, providers),
      providers,
      settings,
    }
    statusCache = { at: now(), value }
    return value
  }

  const runQuery = async (
    spec: SearchQuerySpec,
    signal?: AbortSignal,
  ): Promise<SearchQueryResult> => {
    const settings = await settingsStore.read()
    const started = now()
    const activeCooldown = new Set<SearchProviderId>()
    for (const [id, until] of cooldownUntil) {
      if (until > now()) activeCooldown.add(id)
    }

    const order = providerOrder(settings, activeCooldown)
    if (order.length === 0) {
      throw new FolioError(
        'search_unavailable',
        '当前没有可用的 Everything 通道：请启用 HTTP Server，或把 es.exe 放进 PATH / 在搜索设置里填绝对路径。',
        503,
      )
    }

    const failures: string[] = []
    for (const provider of order) {
      try {
        const result = await runProviderSearch(provider, spec, settings, deps, signal)
        cooldownUntil.delete(provider)
        return {
          provider: result.provider,
          query: spec.query,
          tookMs: now() - started,
          total: result.total,
          items: result.hits.map(toHit),
        }
      } catch (error) {
        if (provider === 'everything-http') {
          cooldownUntil.set(provider, now() + HTTP_COOLDOWN_MS)
        }
        failures.push(`${provider}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    throw new FolioError('search_failed', `搜索失败（${failures.join('；')}）`, 502)
  }

  const disposers = [
    runtime.registerAction(
      defineAction({
        id: 'search.status',
        title: '获取全盘搜索通道状态',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => buildStatus(),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'search.query',
        title: '通过 Everything 索引全盘搜索',
        tier: 'read',
        input: z.object({
          query: z.string().min(1).max(512),
          limit: z.number().int().min(1).max(1000).optional(),
          kind: z.enum(['all', 'files', 'folders']).default('all'),
          scopePath: z.string().min(1).optional(),
        }),
        run: async (input, ctx) => {
          const settings = await settingsStore.read()
          const spec: SearchQuerySpec = {
            query: input.query,
            limit: input.limit ?? settings.limit,
            kind: input.kind,
            ...(input.scopePath ? { scopePath: input.scopePath } : {}),
          }
          return runQuery(spec, ctx.signal)
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'search.settings.update',
        title: '更新全盘搜索通道设置',
        tier: 'modify',
        input: z.object({
          esPath: z.string().optional(),
          httpBaseUrl: z.string().optional(),
          prefer: z.enum(['auto', 'everything-http', 'everything-es']).optional(),
          limit: z.number().int().min(1).max(1000).optional(),
        }),
        run: async input => {
          const next = await settingsStore.update(current => ({ ...current, ...input }))
          statusCache = null
          cooldownUntil.clear()
          runtime.events.emitInvalidate('search')
          return next
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'search.reveal',
        title: '在资源管理器中定位搜索结果',
        tier: 'read',
        input: z.object({
          path: z.string().min(1),
        }),
        run: async input => {
          if (!native) {
            throw new FolioError(
              'native_unavailable',
              '基础桌面能力未就绪，无法定位文件',
              503,
            )
          }
          await native.revealPath(input.path)
          return { revealed: true as const }
        },
      }),
    ),
  ]

  return () => {
    for (const dispose of disposers.reverse()) dispose()
  }
}

export const name = 'feature-search-host'
export const inject = ['folioRuntime', 'folioStorage', 'folioNative', 'folioFs'] as const

export function apply(ctx: Context): void {
  ctx.effect(
    () =>
      registerFeatureSearchHost({
        runtime: ctx.folioRuntime,
        storage: ctx.folioStorage,
        fs: ctx.folioFs,
        native: ctx.folioNative,
      }),
    'feature-search-host: Everything-backed search actions',
  )
}

export default { name, inject, apply }

export { createProviderDeps, detectProviders, esPathCandidates } from './providers/index.js'
export { buildEsArgs, parseEsJson } from './providers/es.js'
export { buildHttpUrl, parseHttpPayload, parseHttpTotal } from './providers/http.js'
export { createDefaultSearchSettings, SearchSettingsSchema } from './settings.js'
