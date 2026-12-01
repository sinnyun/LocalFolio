import type { Context } from '@deepseek-ai/cordis'
import {
  FolioError,
  type FolioLlmService,
  type LlmModelOption,
  type LlmRoute,
  type LlmStatusResult,
  type LlmTextRequest,
  type LlmTextResponse,
} from '@folio/base-contract'

export interface DshLlmProviderInfoLike {
  readonly id: string
  readonly name: string
}

export interface DshLlmModelInfoLike {
  readonly provider: string
  readonly id: string
  readonly name: string
}

export type DshLlmStreamChunkLike =
  | { readonly type: 'text-delta'; readonly text: string }
  | {
      readonly type: 'finish'
      readonly reason:
        | { readonly kind: 'stop' | 'tool-calls' | 'max-tokens' }
        | {
            readonly kind: 'error' | 'aborted'
            readonly failure?: { readonly message?: string; readonly code?: string }
          }
    }
  | { readonly type: string }

export interface DshLlmLike {
  listProviders(): DshLlmProviderInfoLike[]
  listModels(provider: string): Promise<readonly DshLlmModelInfoLike[]>
  stream(options: {
    provider: string
    model: string
    system?: string
    messages: Array<{
      role: 'user' | 'assistant'
      content: Array<{ type: 'text'; text: string }>
    }>
    temperature?: number
    maxTokens?: number
    signal?: AbortSignal
  }): AsyncIterable<DshLlmStreamChunkLike>
}

export interface DshDefaultModelLike {
  currentSelection(): {
    readonly provider: string
    readonly model: string
  }
}

export interface CreateFolioLlmServiceOptions {
  readonly llm?: DshLlmLike
  readonly defaultModel?: DshDefaultModelLike
  readonly getLlm?: () => DshLlmLike | undefined
  readonly getDefaultModel?: () => DshDefaultModelLike | undefined
}

/**
 * 将 DSH `ctx.llm` 与 `agentDefaultModel` 封装为通用 `FolioLlmService`。
 */
export function createFolioLlmService(options: CreateFolioLlmServiceOptions): FolioLlmService {
  const readLlm = (): DshLlmLike | undefined => options.getLlm?.() ?? options.llm
  const readDefaultModel = (): DshDefaultModelLike | undefined =>
    options.getDefaultModel?.() ?? options.defaultModel

  const getStatus = async (): Promise<LlmStatusResult> => {
    const llm = readLlm()
    if (!llm) {
      return {
        available: false,
        defaultRoute: null,
        models: [],
        reason: '当前 DSH 运行时未挂载 LLM 服务',
      }
    }

    let providers: DshLlmProviderInfoLike[] = []
    try {
      providers = llm.listProviders()
    } catch {
      providers = []
    }

    if (providers.length === 0) {
      return {
        available: false,
        defaultRoute: null,
        models: [],
        reason: '尚未配置或启用任何 DSH 模型提供方',
      }
    }

    const models: LlmModelOption[] = []
    for (const p of providers) {
      try {
        const list = await llm.listModels(p.id)
        for (const m of list) {
          models.push({ provider: m.provider, model: m.id, name: m.name })
        }
      } catch {
        // 跳过枚举失败的提供方，避免单方异常阻塞整体可用状态。
      }
    }

    const defaultModel = readDefaultModel()
    let defaultRoute: LlmRoute | null = null
    if (defaultModel) {
      try {
        const sel = defaultModel.currentSelection()
        if (sel.provider && sel.model && providers.some(p => p.id === sel.provider)) {
          defaultRoute = { provider: sel.provider, model: sel.model }
        }
      } catch {
        defaultRoute = null
      }
    }

    if (!defaultRoute && models.length > 0) {
      defaultRoute = { provider: models[0]!.provider, model: models[0]!.model }
    }

    if (!defaultRoute) {
      return {
        available: false,
        defaultRoute: null,
        models,
        reason: '已注册模型提供方但未找到可用默认模型',
      }
    }

    return {
      available: true,
      defaultRoute,
      models,
    }
  }

  const resolveRoute = async (explicit?: {
    readonly provider?: string
    readonly model?: string
  }): Promise<LlmRoute> => {
    const llm = readLlm()
    if (!llm) {
      throw new FolioError('ai_unavailable', '当前 DSH 运行时未挂载 LLM 服务', 503)
    }
    if (explicit?.provider && explicit?.model) {
      return { provider: explicit.provider, model: explicit.model }
    }
    const status = await getStatus()
    if (!status.available || !status.defaultRoute) {
      throw new FolioError(
        'ai_unavailable',
        status.reason ?? '没有可用的 DSH 模型路由，请先在 DSH 设置中配置模型',
        503,
      )
    }
    return status.defaultRoute
  }

  const completeText = async (request: LlmTextRequest): Promise<LlmTextResponse> => {
    const route = await resolveRoute({
      provider: request.provider,
      model: request.model,
    })
    const llm = readLlm()
    if (!llm) {
      throw new FolioError('ai_unavailable', '当前 DSH 运行时未挂载 LLM 服务', 503)
    }

    const timeoutMs = request.timeoutMs ?? 45_000
    const signal = request.signal
    const controller = new AbortController()
    const onParentAbort = (): void => controller.abort()
    if (signal) {
      if (signal.aborted) {
        const err = new Error('任务已取消')
        err.name = 'AbortError'
        throw err
      }
      signal.addEventListener('abort', onParentAbort, { once: true })
    }
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()

    let text = ''
    try {
      for await (const chunk of llm.stream({
        provider: route.provider,
        model: route.model,
        system: request.system,
        messages: request.messages.map(m => ({
          role: m.role,
          content: [{ type: 'text' as const, text: m.text }],
        })),
        temperature: request.temperature,
        maxTokens: request.maxTokens,
        signal: controller.signal,
      })) {
        if (chunk.type === 'text-delta' && 'text' in chunk && typeof chunk.text === 'string') {
          text += chunk.text
        } else if (chunk.type === 'finish' && 'reason' in chunk) {
          const reason = chunk.reason
          if (reason.kind === 'error') {
            throw new FolioError(
              'ai_request_failed',
              reason.failure?.message ?? 'DSH 模型调用失败',
              502,
            )
          }
          if (reason.kind === 'aborted') {
            if (signal?.aborted) {
              const err = new Error('任务已取消')
              err.name = 'AbortError'
              throw err
            }
            throw new FolioError('ai_timeout', 'DSH 模型请求被中断或超时', 504)
          }
        }
      }
      return { text, route }
    } finally {
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onParentAbort)
    }
  }

  return {
    getStatus,
    resolveRoute,
    completeText,
  }
}

export const name = 'base-llm-host'
export const inject = [] as const

export function apply(ctx: Context): void {
  const reader = ctx as unknown as { get?: (key: string) => unknown }
  const service = createFolioLlmService({
    getLlm: () => reader.get?.('llm') as DshLlmLike | undefined,
    getDefaultModel: () => reader.get?.('agentDefaultModel') as DshDefaultModelLike | undefined,
  })
  ctx.effect(() => ctx.provide('folioLlm', service), 'base-llm-host: folioLlm')
}

export default { name, inject, apply }
