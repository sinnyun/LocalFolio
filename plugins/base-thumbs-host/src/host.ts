import path from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import {
  FolioError,
  defineAction,
  registerEnvCheckItems,
  type BoundedQueue,
  type FolioNativeService,
  type FolioRuntimeService,
  type FolioStorageService,
  type FolioTasksService,
  type FolioThumbsService,
  type ThumbAutoBatchResult,
  type ThumbCacheStats,
  type ThumbExternalToolInfo,
  type ThumbGenerateRequest,
  type ThumbGeneratorProvider,
  type ThumbProviderInfo,
  type ThumbQueueType,
  type ThumbStatusEntry,
} from '@folio/base-contract'
import {
  DEFAULT_IGNORED_EXTS,
  HEAVY_DESIGN_AVOID_BYTES,
  isIgnoredThumbExt,
} from './blacklist.js'
import {
  canonicalThumbPathKey,
  createThumbIndexStore,
  toThumbStatusEntry,
  type ThumbIndexRecord,
} from './index-store.js'
import { createBuiltinThumbProviders } from './providers.js'
import { createOfficeKitThumbProvider, type DshOfficeKitLike } from './office-provider.js'
import { createThumbPipeline } from './thumb-pipeline.js'
import { createThumbToolRegistry, type ThumbToolRegistry } from './tools.js'

export interface CreateFolioThumbsServiceOptions {
  readonly native: FolioNativeService
  readonly tasks: FolioTasksService
  readonly storage?: FolioStorageService
  readonly concurrency?: number
  readonly heavyConcurrency?: number
  readonly heavyAvoidBytes?: number
  readonly includeBuiltinProviders?: boolean
  readonly tools?: ThumbToolRegistry
  readonly getOfficeKit?: () => DshOfficeKitLike | null | undefined
}

export interface ManagedFolioThumbsService extends FolioThumbsService {
  readonly tools: ThumbToolRegistry
  dispose(): void
}

function normalizeProviderExts(exts: readonly string[]): string[] {
  return exts
    .map(e => e.trim().toLowerCase())
    .filter(Boolean)
    .map(e => (e === '*' || e.startsWith('.') ? e : `.${e}`))
}

export function createFolioThumbsService(
  options: CreateFolioThumbsServiceOptions,
): ManagedFolioThumbsService {
  const pluginStorage = options.storage?.forPlugin('base-thumbs-host')
  const indexStore = createThumbIndexStore({ storage: pluginStorage })
  const tools = options.tools ?? createThumbToolRegistry({ storage: pluginStorage })

  const fastQueue: BoundedQueue = options.tasks.createQueue({
    name: 'thumbs-fast',
    concurrency: options.concurrency ?? 4,
  })
  const heavyQueue: BoundedQueue = options.tasks.createQueue({
    name: 'thumbs-heavy',
    concurrency: options.heavyConcurrency ?? 2,
  })
  const eagleQueue: BoundedQueue = options.tasks.createQueue({
    name: 'thumbs-eagle',
    concurrency: 1,
  })

  const queueFor = (queueType?: ThumbQueueType): BoundedQueue => {
    if (queueType === 'heavy') return heavyQueue
    if (queueType === 'eagle') return eagleQueue
    return fastQueue
  }

  const providers = new Map<string, ThumbGeneratorProvider>()

  const registerProvider = (provider: ThumbGeneratorProvider): (() => void) => {
    const normalized: ThumbGeneratorProvider = {
      ...provider,
      extensions: normalizeProviderExts(provider.extensions),
      queueType: provider.queueType ?? 'fast',
      manualOnly: Boolean(provider.manualOnly),
    }
    providers.set(provider.id, normalized)
    return () => {
      const current = providers.get(provider.id)
      if (current === normalized) {
        providers.delete(provider.id)
      }
    }
  }

  if (options.includeBuiltinProviders !== false) {
    for (const builtin of createBuiltinThumbProviders({
      native: options.native,
      tools,
      heavyAvoidBytes: options.heavyAvoidBytes ?? HEAVY_DESIGN_AVOID_BYTES,
    })) {
      registerProvider(builtin)
    }
    if (options.getOfficeKit) {
      registerProvider(createOfficeKitThumbProvider(options.getOfficeKit))
    }
  }

  const getSortedProviders = (): ThumbGeneratorProvider[] =>
    Array.from(providers.values()).sort((a, b) => {
      const pa = a.priority ?? 100
      const pb = b.priority ?? 100
      if (pa !== pb) return pa - pb
      return a.id.localeCompare(b.id)
    })

  const matchingAutoProvidersFor = (req: ThumbGenerateRequest): ThumbGeneratorProvider[] =>
    getSortedProviders().filter(p => {
      if (p.manualOnly) return false
      const extMatched = p.extensions.includes('*') || p.extensions.includes(req.ext)
      if (!extMatched) return false
      if (p.canHandle) return p.canHandle(req)
      return true
    })

  const listProviders = (): ThumbProviderInfo[] =>
    getSortedProviders().map(p => ({
      id: p.id,
      title: p.title ?? p.id,
      extensions: [...p.extensions],
      priority: p.priority ?? 100,
      queueType: p.queueType ?? 'fast',
      manualOnly: Boolean(p.manualOnly),
    }))

  const listSupportedExtensions = (): string[] => {
    const set = new Set<string>()
    for (const p of providers.values()) {
      if (p.manualOnly) continue
      for (const ext of p.extensions) {
        if (ext !== '*') set.add(ext)
      }
    }
    return Array.from(set).sort()
  }

  const listIgnoredExtensions = (): readonly string[] => [...DEFAULT_IGNORED_EXTS]

  const isIgnored = (filePathOrName: string): boolean => isIgnoredThumbExt(filePathOrName)

  const isSupported = (filePathOrName: string): boolean => {
    if (isIgnored(filePathOrName)) return false
    const ext = path.extname(filePathOrName).toLowerCase()
    if (!ext) return false
    for (const p of providers.values()) {
      if (p.manualOnly) continue
      if (p.extensions.includes('*') || p.extensions.includes(ext)) {
        return true
      }
    }
    return false
  }

  const pipeline = createThumbPipeline({
    indexStore,
    queueFor,
    matchingAutoProvidersFor,
    observe: (activityOptions, operation) => options.tasks.observe(activityOptions, operation),
  })
  const {
    resolveAbsCachePath,
    statSourceFile,
    runProviderInLane,
    generateWithRecord,
    generate,
  } = pipeline

  const generateAutoBatch = async (
    filePaths: readonly string[],
    opts: {
      readonly maxDim?: number
      readonly preferPng?: boolean
      readonly force?: boolean
      readonly signal?: AbortSignal
      readonly onBeforeItem?: (filePath: string) => Promise<void>
      readonly onItem?: (filePath: string, status: 'READY' | 'MISSING' | 'IGNORED', error?: string) => void
      readonly onProgress?: (current: number, total: number, filePath: string) => void
    } = {},
  ): Promise<ThumbAutoBatchResult> => {
    const ready: ThumbStatusEntry[] = []
    const missing: ThumbStatusEntry[] = []
    const ignored: ThumbStatusEntry[] = []
    const total = filePaths.length
    let done = 0

    await Promise.all(
      filePaths.map(async fp => {
        if (opts.signal?.aborted) return
        await opts.onBeforeItem?.(fp)
        if (opts.signal?.aborted) return
        try {
          const { record } = await generateWithRecord({
            filePath: fp,
            maxDim: opts.maxDim,
            preferPng: opts.preferPng,
            force: opts.force,
            signal: opts.signal,
          })
          const entry = toThumbStatusEntry(record, resolveAbsCachePath)
          if (record.status === 'READY') {
            ready.push(entry)
            opts.onItem?.(fp, 'READY')
          } else if (record.status === 'IGNORED') {
            ignored.push(entry)
            opts.onItem?.(fp, 'IGNORED')
          } else {
            missing.push(entry)
            opts.onItem?.(fp, 'MISSING', '未生成缩略图')
          }
        } catch (err) {
          if (opts.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
            throw err
          }
          opts.onItem?.(fp, 'MISSING', err instanceof Error ? err.message : String(err))
          throw err
        } finally {
          done += 1
          opts.onProgress?.(done, total, fp)
        }
      }),
    )

    return { ready, missing, ignored }
  }

  const queryStatus = async (filePaths: readonly string[]): Promise<readonly ThumbStatusEntry[]> => {
    const results: ThumbStatusEntry[] = []
    for (const rawPath of filePaths) {
      const filePath = path.resolve(rawPath)
      const ext = path.extname(filePath).toLowerCase()
      const stat = await statSourceFile(filePath)
      const fileSize = stat?.size ?? 0
      const fingerprint = stat?.fingerprint ?? '0_0'

      if (isIgnored(filePath)) {
        results.push({
          filePath,
          status: 'IGNORED',
          providerId: null,
          cachePath: null,
          mime: null,
          ext,
          fileSize,
          updatedAt: Date.now(),
        })
        continue
      }

      const existing = await indexStore.get(filePath)
      if (existing && existing.fingerprint === fingerprint) {
        if (existing.status === 'READY' && existing.thumbPath) {
          const exists = await indexStore.cacheFileExists(existing.thumbPath)
          if (!exists) {
            const reset: ThumbIndexRecord = {
              ...existing,
              status: 'MISSING',
              providerId: null,
              thumbPath: null,
              mime: null,
              updatedAt: Date.now(),
            }
            await indexStore.upsert(reset)
            results.push(toThumbStatusEntry(reset, resolveAbsCachePath))
            continue
          }
        }
        results.push(toThumbStatusEntry(existing, resolveAbsCachePath))
        continue
      }

      results.push({
        filePath,
        status: 'MISSING',
        providerId: null,
        cachePath: null,
        mime: null,
        ext,
        fileSize,
        updatedAt: 0,
      })
    }
    return results
  }

  const generateManual = async (opts: {
    readonly providerId: string
    readonly filePaths: readonly string[]
    readonly maxDim?: number
    readonly preferPng?: boolean
    readonly signal?: AbortSignal
    readonly onBeforeItem?: (filePath: string) => Promise<void>
    readonly onItem?: (
      filePath: string,
      status: 'READY' | 'FAILED',
      error?: string,
    ) => void
    readonly onProgress?: (current: number, total: number, filePath: string) => void
  }): Promise<readonly ThumbStatusEntry[]> => {
    const provider = providers.get(opts.providerId)
    if (!provider) {
      throw new FolioError('thumb_provider_not_found', `未注册缩略图生成器: ${opts.providerId}`, 404)
    }

    const maxDim =
      typeof opts.maxDim === 'number' && Number.isFinite(opts.maxDim) && opts.maxDim > 0
        ? Math.round(opts.maxDim)
        : 360
    const results: ThumbStatusEntry[] = []
    const total = opts.filePaths.length

    for (let i = 0; i < total; i += 1) {
      if (opts.signal?.aborted) break
      const filePath = path.resolve(opts.filePaths[i]!)
      await opts.onBeforeItem?.(filePath)
      if (opts.signal?.aborted) break
      const canonicalKey = canonicalThumbPathKey(filePath)
      const ext = path.extname(filePath).toLowerCase()
      const stat = await statSourceFile(filePath)
      const fileSize = stat?.size ?? 0
      const mtimeMs = stat?.mtimeMs ?? 0
      const fingerprint = stat?.fingerprint ?? '0_0'

      if (!stat) {
        const failedRec: ThumbIndexRecord = {
          filePath,
          canonicalKey,
          fingerprint,
          status: provider.id === 'eagle' ? 'FAILED_EAGLE' : 'MISSING',
          providerId: null,
          thumbPath: null,
          mime: null,
          ext,
          fileSize: 0,
          updatedAt: Date.now(),
        }
        await indexStore.upsert(failedRec)
        results.push(toThumbStatusEntry(failedRec, resolveAbsCachePath))
        opts.onItem?.(filePath, 'FAILED', '文件不存在或不可读取')
        opts.onProgress?.(i + 1, total, filePath)
        continue
      }

      const req: ThumbGenerateRequest = {
        filePath,
        ext,
        fileSize,
        mtimeMs,
        maxDim,
        preferPng: opts.preferPng,
        signal: opts.signal,
      }

      const res = await runProviderInLane(provider, req)
      if (opts.signal?.aborted) break
      if (res && res.buffer.length > 0) {
        const cacheRel = await indexStore.writeCacheFile({
          filePath,
          fingerprint,
          maxDim,
          mime: res.mime,
          buffer: res.buffer,
        })
        const readyRec: ThumbIndexRecord = {
          filePath,
          canonicalKey,
          fingerprint,
          status: 'READY',
          providerId: provider.id,
          thumbPath: cacheRel,
          mime: res.mime,
          ext,
          fileSize,
          updatedAt: Date.now(),
        }
        await indexStore.upsert(readyRec)
        results.push(toThumbStatusEntry(readyRec, resolveAbsCachePath))
        opts.onItem?.(filePath, 'READY')
      } else {
        const failedRec: ThumbIndexRecord = {
          filePath,
          canonicalKey,
          fingerprint,
          status: provider.id === 'eagle' ? 'FAILED_EAGLE' : 'MISSING',
          providerId: null,
          thumbPath: null,
          mime: null,
          ext,
          fileSize,
          updatedAt: Date.now(),
        }
        await indexStore.upsert(failedRec)
        results.push(toThumbStatusEntry(failedRec, resolveAbsCachePath))
        opts.onItem?.(filePath, 'FAILED', '未生成缩略图')
      }

      opts.onProgress?.(i + 1, total, filePath)
    }

    return results
  }

  return {
    tools,
    registerProvider,
    listProviders,
    listSupportedExtensions,
    listIgnoredExtensions,
    isIgnored,
    isSupported,
    generate,
    generateAutoBatch,
    queryStatus,
    generateManual,
    getCacheStats: () => indexStore.getStats(),
    clearCache: () => indexStore.clearAll(),
    dispose(): void {
      fastQueue.dispose()
      heavyQueue.dispose()
      eagleQueue.dispose()
      indexStore.dispose()
      providers.clear()
    },
  }
}

export interface RegisterBaseThumbsHostOptions {
  readonly runtime: FolioRuntimeService
  readonly native: FolioNativeService
  readonly tasks: FolioTasksService
  readonly storage?: FolioStorageService
  readonly concurrency?: number
  readonly getOfficeKit?: () => DshOfficeKitLike | null | undefined
}

export function registerBaseThumbsHost(options: RegisterBaseThumbsHostOptions): {
  readonly service: ManagedFolioThumbsService
  readonly dispose: () => void
} {
  const service = createFolioThumbsService({
    native: options.native,
    tasks: options.tasks,
    storage: options.storage,
    concurrency: options.concurrency,
    getOfficeKit: options.getOfficeKit,
  })

  const enqueueAutoBatch = (input: {
    readonly filePaths: readonly string[]
    readonly maxDim?: number
    readonly force?: boolean
  }) => {
    const filePaths = [...input.filePaths]
    return options.tasks.enqueue({
      scope: 'thumbs',
      title: `批量生成缩略图（${filePaths.length} 个文件）`,
      queue: 'thumbs-auto-batch',
      concurrency: 1,
      pausable: true,
      retry: {
        kind: 'thumbs-auto',
        ...(input.maxDim ? { params: { maxDim: input.maxDim } } : {}),
      },
      run: async helpers => {
        helpers.items.define(
          filePaths.map(filePath => ({ key: filePath, label: path.basename(filePath) })),
        )
        const result = await service.generateAutoBatch(filePaths, {
          maxDim: input.maxDim,
          force: input.force,
          signal: helpers.signal,
          onBeforeItem: () => helpers.items.checkpoint(),
          onItem: (filePath, status, error) => {
            if (status === 'READY') helpers.items.succeed(filePath)
            else if (status === 'IGNORED') helpers.items.skip(filePath, '已忽略的格式')
            else helpers.items.fail(filePath, error ?? '未生成缩略图')
          },
          onProgress: (current, total, filePath) => {
            helpers.reportProgress({ current, total, message: path.basename(filePath) })
          },
        })
        helpers.reportProgress({
          current: filePaths.length,
          total: filePaths.length,
          detail: {
            succeeded: result.ready.length,
            failed: result.missing.length,
            ignored: result.ignored.length,
          },
        })
        return result
      },
    })
  }

  const disposers = [
    options.tasks.registerRetryHandler({
      kind: 'thumbs-auto',
      retry: ({ task, items }) => {
        const maxDim =
          typeof task.retry?.params?.maxDim === 'number' ? task.retry.params.maxDim : undefined
        return enqueueAutoBatch({
          filePaths: items.map(item => item.key),
          ...(maxDim ? { maxDim } : {}),
          force: true,
        }).snapshot()
      },
    }),

    options.runtime.registerAction(
      defineAction({
        id: 'thumbs.providers.list',
        title: '列出已注册缩略图格式生成器',
        tier: 'read',
        input: z.object({}).default({}),
        run: () => ({
          providers: service.listProviders(),
          extensions: service.listSupportedExtensions(),
          ignoredExtensions: service.listIgnoredExtensions(),
        }),
      }),
    ),

    options.runtime.registerAction(
      defineAction({
        id: 'thumbs.status.query',
        title: '查询文件缩略图持久化状态',
        tier: 'read',
        input: z.object({
          filePaths: z.array(z.string().min(1)),
        }),
        run: async input => ({
          entries: await service.queryStatus(input.filePaths),
        }),
      }),
    ),

    options.runtime.registerAction(
      defineAction({
        id: 'thumbs.auto.batch',
        title: '批量自动生成本地缩略图（L0~L2，不触发 Eagle）',
        tier: 'modify',
        input: z.object({
          filePaths: z.array(z.string().min(1)),
          maxDim: z.number().int().positive().max(1024).optional(),
          force: z.boolean().optional(),
        }),
        run: async input =>
          enqueueAutoBatch({
            filePaths: input.filePaths,
            ...(input.maxDim !== undefined ? { maxDim: input.maxDim } : {}),
            ...(input.force !== undefined ? { force: input.force } : {}),
          }).done,
      }),
    ),

    options.runtime.registerAction(
      defineAction({
        id: 'thumbs.manual.run',
        title: '使用指定手动兜底引擎补全缩略图',
        tier: 'modify',
        input: z.object({
          providerId: z.string().min(1),
          filePaths: z.array(z.string().min(1)),
          maxDim: z.number().int().positive().max(1024).optional(),
        }),
        run: async input => ({
          entries: await service.generateManual({
            providerId: input.providerId,
            filePaths: input.filePaths,
            maxDim: input.maxDim,
          }),
        }),
      }),
    ),

    options.runtime.registerAction(
      defineAction({
        id: 'thumbs.tools.status',
        title: '检测 L2 外部缩略图工具（ImageMagick / FFmpeg）状态',
        tier: 'read',
        input: z.object({ refresh: z.boolean().optional() }).default({}),
        run: async input => {
          const [tools, settings] = await Promise.all([
            service.tools.detectAll(Boolean(input.refresh)),
            service.tools.getSettings(),
          ])
          return { tools: tools as readonly ThumbExternalToolInfo[], settings }
        },
      }),
    ),

    options.runtime.registerAction(
      defineAction({
        id: 'thumbs.tools.config',
        title: '配置 L2 外部缩略图工具路径与避让阈值',
        tier: 'modify',
        input: z.object({
          magickPath: z.string().optional(),
          ffmpegPath: z.string().optional(),
          heavyAvoidMb: z.number().min(10).max(4096).optional(),
        }),
        run: async input => {
          const settings = await service.tools.updateSettings(input)
          const tools = await service.tools.detectAll(true)
          return { settings, tools }
        },
      }),
    ),

    options.runtime.registerAction(
      defineAction({
        id: 'thumbs.cache.stats',
        title: '获取缩略图索引与中央缓存统计',
        tier: 'read',
        input: z.object({}).default({}),
        run: async (): Promise<ThumbCacheStats> => service.getCacheStats(),
      }),
    ),

    options.runtime.registerAction(
      defineAction({
        id: 'thumbs.cache.clear',
        title: '清理缩略图索引与中央缓存',
        tier: 'delete',
        input: z.object({}).default({}),
        run: async () => service.clearCache(),
      }),
    ),
  ]

  return {
    service,
    dispose(): void {
      for (const dispose of disposers) {
        dispose()
      }
      service.dispose()
    },
  }
}

export const name = 'base-thumbs-host'
export const inject = ['folioRuntime', 'folioNative', 'folioTasks', 'folioStorage'] as const

export function apply(ctx: Context): void {
  ctx.effect(() => {
    const host = registerBaseThumbsHost({
      runtime: ctx.folioRuntime,
      native: ctx.folioNative,
      tasks: ctx.folioTasks,
      storage: ctx.folioStorage,
      getOfficeKit: () =>
        (ctx as unknown as { get?: (k: string) => unknown }).get?.('officeKit') as
          | DshOfficeKitLike
          | undefined,
    })
    const disposeProvide = ctx.provide('folioThumbs', host.service)
    return () => {
      disposeProvide()
      host.dispose()
    }
  }, 'base-thumbs-host: provide folioThumbs')

  const readThumbTool = async (id: 'ffmpeg' | 'magick') => {
    const payload = await ctx.folioRuntime.executeAction<{
      tools?: readonly ThumbExternalToolInfo[]
      settings?: { magickPath?: string; ffmpegPath?: string }
    }>('thumbs.tools.status', {}, { source: 'internal' })
    const tool = payload?.tools?.find(entry => entry.id === id)
    if (!tool) return null
    const field = id === 'magick' ? 'magickPath' : 'ffmpegPath'
    const configured = payload?.settings?.[field] ?? ''
    return {
      installed: tool.available,
      version: tool.version,
      binaryPath: tool.binaryPath,
      detail: tool.available
        ? `缩略图插件报告可用（${tool.source}${tool.version ? ` ${tool.version}` : ''}）`
        : '缩略图插件报告未安装',
      config: {
        actionId: 'thumbs.tools.config',
        fields: [
          {
            id: field,
            label: `${id === 'magick' ? 'magick.exe' : 'ffmpeg.exe'} 路径`,
            actionField: field,
            value: configured.length > 0 ? configured : null,
            placeholder: '留空自动探测 PATH 与常见安装目录',
            kind: 'text' as const,
          },
        ],
      },
    }
  }

  registerEnvCheckItems(
    ctx,
    () => [
      {
        id: 'ffmpeg',
        name: 'FFmpeg',
        category: 'media',
        description: '视频关键帧抽帧，让视频文件也有缩略图。',
        homepage: 'https://www.gyan.dev/ffmpeg/builds/',
        command: 'ffmpeg.exe',
        versionArgs: ['-version'],
        parseVersion: raw => /ffmpeg\s+version\s+(\d+(?:\.\d+)+)/i.exec(raw)?.[1] ?? null,
        minimumVersion: '4.0',
        requirements: [
          { pluginId: '@folio/base-thumbs-host', label: '视频缩略图（L2 抽帧）' },
          { pluginId: '@folio/workspace-projects-ui', label: '项目库视频封面' },
        ],
        installKind: 'managed-download',
        installLabel: '一键下载安装',
        canImportLocal: true,
        readStatus: () => readThumbTool('ffmpeg'),
        configure: async values => {
          await ctx.folioRuntime.executeAction('thumbs.tools.config', values, { source: 'internal' })
        },
        applyBinaryPath: async binaryPath => {
          await ctx.folioRuntime.executeAction(
            'thumbs.tools.config',
            { ffmpegPath: binaryPath },
            { source: 'internal' },
          )
          return '已写回 thumbs.tools.config'
        },
      },
      {
        id: 'imagemagick',
        name: 'ImageMagick',
        category: 'media',
        description: '设计格式抽层（PSD / TIFF / AI / PDF 等），大文件缩略图的关键一环。',
        homepage: 'https://imagemagick.org/script/download.php#windows',
        command: 'magick.exe',
        versionArgs: ['-version'],
        parseVersion: raw => /ImageMagick\s+(\d+(?:\.\d+)+)/i.exec(raw)?.[1] ?? null,
        minimumVersion: '7.0',
        requirements: [
          { pluginId: '@folio/base-thumbs-host', label: '设计格式缩略图（L2 抽层）' },
          { pluginId: '@folio/workspace-projects-ui', label: '项目库 PSD / PDF 封面' },
        ],
        installKind: 'managed-download',
        installLabel: '一键下载安装',
        canImportLocal: true,
        readStatus: () => readThumbTool('magick'),
        configure: async values => {
          await ctx.folioRuntime.executeAction('thumbs.tools.config', values, { source: 'internal' })
        },
        applyBinaryPath: async binaryPath => {
          await ctx.folioRuntime.executeAction(
            'thumbs.tools.config',
            { magickPath: binaryPath },
            { source: 'internal' },
          )
          return '已写回 thumbs.tools.config'
        },
      },
    ],
    'base-thumbs-host: register FFmpeg and ImageMagick onto folioEnvCheck',
  )
}

export default { name, inject, apply }
export {
  DEFAULT_IGNORED_EXTS,
  HEAVY_DESIGN_AVOID_BYTES,
  HEAVY_DESIGN_EXT_SET,
  isIgnoredThumbExt,
  shouldAvoidHeavyInFastLayer,
} from './blacklist.js'
export {
  createBuiltinThumbProviders,
  FFMPEG_VIDEO_EXTS,
  MAGICK_DESIGN_EXTS,
  SHELL_MEDIA_EXTS,
  WIC_IMAGE_EXTS,
} from './providers.js'
export { createThumbToolRegistry } from './tools.js'
