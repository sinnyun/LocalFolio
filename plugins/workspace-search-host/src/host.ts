import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import {
  FolioError,
  defineAction,
  registerEnvCheckItems,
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
  // Keep legacy storage namespace 'feature-search-host' so upgraded users retain Everything settings.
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

export const name = 'workspace-search-host'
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
    'workspace-search-host: Everything-backed search actions',
  )

  registerEnvCheckItems(
    ctx,
    () => [
      {
        id: 'everything',
        name: 'Everything',
        category: 'search',
        description: '全盘文件名索引服务。开启 HTTP Server 后，「全盘搜索」工作区可直接查询。',
        homepage: 'https://www.voidtools.com/zh-cn/downloads/',
        command: 'Everything.exe',
        versionArgs: [],
        minimumVersion: null,
        requirements: [{ pluginId: '@folio/workspace-search-ui', label: '全盘搜索工作区（HTTP 通道）' }],
        installKind: 'manual',
        installLabel: '打开官方下载页',
        canImportLocal: false,
        readStatus: async () => {
          const status = await ctx.folioRuntime.executeAction<SearchStatusResult>(
            'search.status',
            {},
            { source: 'internal' },
          )
          const http = status?.providers?.find(entry => entry.id === 'everything-http')
          if (!http) return null
          return {
            installed: http.available,
            version: null,
            binaryPath: null,
            detail: http.available ? `HTTP 通道可用：${http.detail}` : http.detail,
            config: {
              actionId: 'search.settings.update',
              fields: [
                {
                  id: 'httpBaseUrl',
                  label: 'Everything HTTP Server 地址',
                  actionField: 'httpBaseUrl',
                  value: status.settings.httpBaseUrl ?? '',
                  placeholder: 'http://127.0.0.1/',
                  kind: 'text',
                  hint: '留空禁用 HTTP 通道；启用需在 Everything 里打开 HTTP Server',
                },
                {
                  id: 'prefer',
                  label: '优先通道',
                  actionField: 'prefer',
                  value: status.settings.prefer ?? 'auto',
                  placeholder: null,
                  kind: 'select',
                  options: [
                    { value: 'auto', label: '自动（HTTP → es.exe）' },
                    { value: 'everything-http', label: '只用 HTTP Server' },
                    { value: 'everything-es', label: '只用 es.exe' },
                  ],
                },
              ],
            },
          }
        },
        configure: async values => {
          await ctx.folioRuntime.executeAction('search.settings.update', values, { source: 'internal' })
        },
      },
      {
        id: 'everything-es',
        name: 'Everything es.exe',
        category: 'search',
        description: 'Everything 官方命令行通道，无需开启 HTTP Server 也能全盘搜索。',
        homepage: 'https://www.voidtools.com/zh-cn/downloads/',
        command: 'es.exe',
        versionArgs: ['-version'],
        parseVersion: raw => /(\d+\.\d+(?:\.\d+)*)/.exec(raw)?.[1] ?? null,
        minimumVersion: '1.1.1',
        requirements: [{ pluginId: '@folio/workspace-search-ui', label: '全盘搜索工作区（es.exe 通道）' }],
        installKind: 'managed-download',
        installLabel: '一键下载 es.exe',
        canImportLocal: true,
        optional: true,
        readStatus: async () => {
          const status = await ctx.folioRuntime.executeAction<SearchStatusResult>(
            'search.status',
            {},
            { source: 'internal' },
          )
          const es = status?.providers?.find(entry => entry.id === 'everything-es')
          if (!es) return null
          const version = /es\.exe\s+(\d+(?:\.\d+)*)/i.exec(es.detail)?.[1] ?? null
          const configured = status.settings.esPath ?? ''
          return {
            installed: es.available,
            version,
            binaryPath: null,
            detail: es.available ? `es.exe 通道可用：${es.detail}` : es.detail,
            config: {
              actionId: 'search.settings.update',
              fields: [
                {
                  id: 'esPath',
                  label: 'es.exe 路径',
                  actionField: 'esPath',
                  value: configured.length > 0 ? configured : null,
                  placeholder: '留空自动探测 PATH 与 Everything 安装目录',
                  kind: 'text',
                },
              ],
            },
          }
        },
        configure: async values => {
          await ctx.folioRuntime.executeAction('search.settings.update', values, { source: 'internal' })
        },
        applyBinaryPath: async binaryPath => {
          await ctx.folioRuntime.executeAction(
            'search.settings.update',
            { esPath: binaryPath },
            { source: 'internal' },
          )
          return '已写回 search.settings.update'
        },
      },
    ],
    'workspace-search-host: register Everything items onto folioEnvCheck',
  )
}

export default { name, inject, apply }

export { createProviderDeps, detectProviders, esPathCandidates } from './providers/index.js'
export { buildEsArgs, parseEsJson } from './providers/es.js'
export { buildHttpUrl, parseHttpPayload, parseHttpTotal } from './providers/http.js'
export { createDefaultSearchSettings, SearchSettingsSchema } from './settings.js'
