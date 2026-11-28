import * as React from 'react'
import type {
  ActionConfirmation,
  ConfirmationRequiredDetails,
  FolioErrorPayload,
  InvalidateEvent,
  RuntimeTopicEvent,
} from './action.js'

const INVALIDATE_EVENT_NAME = 'folio:invalidate'
const TOPIC_EVENT_NAME = 'folio:topic'

/**
 * 危险动作确认所需的请求头。必须与 `@folio/base-runtime-host` 的 `CONFIRM_HEADERS` 保持一致；
 * 单列在此是因为客户端不 import Host 侧模块。
 */
export const FOLIO_CONFIRM_HEADERS = {
  idempotencyKey: 'x-folio-idempotency-key',
  challengeId: 'x-folio-challenge-id',
  planHash: 'x-folio-plan-hash',
  acknowledged: 'x-folio-acknowledged',
} as const

export class RpcError extends Error {
  readonly code: string
  readonly status: number
  readonly details?: unknown

  constructor(code: string, message: string, status = 500, details?: unknown) {
    super(message)
    this.name = 'RpcError'
    this.code = code
    this.status = status
    this.details = details
  }
}

interface RpcEnvelope<T> {
  ok: boolean
  data?: T
  error?: FolioErrorPayload
}

export interface RpcCallOptions {
  readonly signal?: AbortSignal
  readonly baseUrl?: string
  readonly prefix?: string
  /** 幂等键：危险动作必填，普通动作用它换取「同键只执行一次」。 */
  readonly idempotencyKey?: string
  readonly confirmation?: ActionConfirmation
}

function buildRpcHeaders(options: RpcCallOptions): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (options.idempotencyKey) {
    headers[FOLIO_CONFIRM_HEADERS.idempotencyKey] = options.idempotencyKey
  }
  if (options.confirmation) {
    headers[FOLIO_CONFIRM_HEADERS.challengeId] = options.confirmation.challengeId
    headers[FOLIO_CONFIRM_HEADERS.planHash] = options.confirmation.planHash
    headers[FOLIO_CONFIRM_HEADERS.acknowledged] = options.confirmation.acknowledged
      ? 'true'
      : 'false'
  }
  return headers
}

function randomKey(): string {
  const cryptoApi = globalThis.crypto as { randomUUID?: () => string } | undefined
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID()
  return `lf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

export async function rpcCall<TOutput = unknown, TInput = Record<string, unknown>>(
  actionId: string,
  input?: TInput,
  options: RpcCallOptions = {},
): Promise<TOutput> {
  const baseUrl = options.baseUrl ?? ''
  const prefix = (options.prefix ?? '/lf').replace(/\/+$/, '')
  const url = `${baseUrl}${prefix}/rpc/${encodeURIComponent(actionId)}`
  const response = await fetch(url, {
    method: 'POST',
    headers: buildRpcHeaders(options),
    credentials: 'same-origin',
    body: JSON.stringify(input ?? {}),
    signal: options.signal,
  })

  let payload: RpcEnvelope<TOutput> | null = null
  try {
    payload = (await response.json()) as RpcEnvelope<TOutput>
  } catch {
    throw new RpcError('invalid_response', `RPC 响应解析失败 (${response.status})`, response.status)
  }

  if (!response.ok || !payload?.ok) {
    const err = payload?.error
    throw new RpcError(
      err?.code ?? 'rpc_error',
      err?.message ?? `RPC 请求失败 (${response.status})`,
      response.status,
      err?.details,
    )
  }

  return payload.data as TOutput
}

export function isConfirmationRequired(
  error: unknown,
): error is RpcError & { details: ConfirmationRequiredDetails } {
  // 用结构判断而不是 instanceof：base-contract 按插件各自打包，
  // HMR 换模块实例后 instanceof 会失效，但 code 与 details 仍然可靠。
  if (!error || typeof error !== 'object') return false
  const cast = error as { code?: unknown; details?: unknown }
  if (cast.code !== 'confirmation_required') return false
  const details = cast.details as ConfirmationRequiredDetails | undefined
  return Boolean(details?.challengeId && details?.planHash)
}

/**
 * 两步执行一个危险动作。
 *
 * 适用于「用户已经在界面上确认过」的调用点：这里替用户完成协议的第二步，
 * 而不是替用户做决定——调用方必须先拿到人的确认手势再调它。
 * 程序化/Agent 调用应当自己走两步，以便把风险说明呈现给人。
 */
export async function rpcCallWithConfirmation<
  TOutput = unknown,
  TInput = Record<string, unknown>,
>(
  actionId: string,
  input?: TInput,
  options: RpcCallOptions = {},
): Promise<TOutput> {
  const idempotencyKey = options.idempotencyKey ?? randomKey()
  try {
    return await rpcCall<TOutput, TInput>(actionId, input, { ...options, idempotencyKey })
  } catch (error) {
    if (!isConfirmationRequired(error)) throw error
    const details = error.details
    return rpcCall<TOutput, TInput>(actionId, input, {
      ...options,
      idempotencyKey: details.idempotencyKey || idempotencyKey,
      confirmation: {
        challengeId: details.challengeId,
        planHash: details.planHash,
        acknowledged: true,
      },
    })
  }
}

export function actionScopeOf(actionId: string): string {
  const dot = actionId.indexOf('.')
  return dot > 0 ? actionId.slice(0, dot) : actionId
}

export function dispatchFolioInvalidate(event: InvalidateEvent): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<InvalidateEvent>(INVALIDATE_EVENT_NAME, { detail: event }))
}

export function dispatchFolioTopic(event: RuntimeTopicEvent): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<RuntimeTopicEvent>(TOPIC_EVENT_NAME, { detail: event }))
}

export interface UseActionQueryOptions<TOutput = unknown> {
  readonly enabled?: boolean
  readonly baseUrl?: string
  readonly prefix?: string
  /** Whether `folio:invalidate` automatically triggers a full refetch. Defaults to `true`. */
  readonly autoInvalidate?: boolean
  /** Optional predicate to filter matching `folio:invalidate` events. */
  readonly shouldInvalidate?: (event: InvalidateEvent) => boolean
  /** Optional merge hook to preserve unchanged object references across refetches. */
  readonly mergeData?: (prev: TOutput | undefined, next: TOutput) => TOutput
}

export interface UseActionQueryResult<TOutput> {
  readonly data: TOutput | undefined
  readonly error: RpcError | null
  readonly isLoading: boolean
  readonly refetch: () => Promise<void>
  readonly setData: React.Dispatch<React.SetStateAction<TOutput | undefined>>
}

/**
 * Cross-bundle safe RPC query hook (zero module-scoped React Context singletons).
 * Automatically refetches when `base-shell-ui`'s SSE bridge broadcasts a matching invalidation scope.
 */
export function useActionQuery<TOutput = unknown, TInput = Record<string, unknown>>(
  actionId: string,
  input?: TInput,
  options: UseActionQueryOptions<TOutput> = {},
): UseActionQueryResult<TOutput> {
  const {
    enabled = true,
    baseUrl,
    prefix,
    autoInvalidate = true,
    shouldInvalidate,
    mergeData,
  } = options
  const inputKey = JSON.stringify(input ?? {})
  const [data, setData] = React.useState<TOutput | undefined>(undefined)
  const [error, setError] = React.useState<RpcError | null>(null)
  const [isLoading, setIsLoading] = React.useState<boolean>(enabled)
  const [tick, setTick] = React.useState(0)

  const inputRef = React.useRef(input)
  inputRef.current = input
  const hasDataRef = React.useRef(false)
  hasDataRef.current = data !== undefined
  const shouldInvalidateRef = React.useRef(shouldInvalidate)
  shouldInvalidateRef.current = shouldInvalidate
  const mergeDataRef = React.useRef(mergeData)
  mergeDataRef.current = mergeData

  const fetchOnce = React.useCallback(
    async (signal?: AbortSignal) => {
      if (!enabled) return
      if (!hasDataRef.current) setIsLoading(true)
      try {
        const res = await rpcCall<TOutput, TInput>(actionId, inputRef.current, {
          signal,
          baseUrl,
          prefix,
        })
        if (!signal?.aborted) {
          setData(prev => (mergeDataRef.current ? mergeDataRef.current(prev, res) : res))
          setError(null)
        }
      } catch (err) {
        if (!signal?.aborted) {
          setError(
            err instanceof RpcError
              ? err
              : new RpcError('rpc_error', err instanceof Error ? err.message : String(err)),
          )
        }
      } finally {
        if (!signal?.aborted) setIsLoading(false)
      }
    },
    [actionId, enabled, baseUrl, prefix, inputKey],
  )

  React.useEffect(() => {
    if (!enabled) {
      setIsLoading(false)
      return undefined
    }
    const controller = new AbortController()
    void fetchOnce(controller.signal)
    return () => {
      controller.abort()
    }
  }, [fetchOnce, enabled, tick])

  React.useEffect(() => {
    if (!enabled || !autoInvalidate || typeof window === 'undefined') return undefined
    const scope = actionScopeOf(actionId)
    const onInvalidate = (ev: Event): void => {
      const detail = (ev as CustomEvent<InvalidateEvent>).detail
      if (!detail) return
      const matched = shouldInvalidateRef.current
        ? shouldInvalidateRef.current(detail)
        : detail.scope === '*' || detail.scope === 'all' || detail.scope === scope
      if (matched) {
        setTick(t => t + 1)
      }
    }
    window.addEventListener(INVALIDATE_EVENT_NAME, onInvalidate)
    return () => {
      window.removeEventListener(INVALIDATE_EVENT_NAME, onInvalidate)
    }
  }, [actionId, enabled, autoInvalidate])

  const refetch = React.useCallback(async () => {
    await fetchOnce()
  }, [fetchOnce])

  return React.useMemo(
    () => ({ data, error, isLoading, refetch, setData }),
    [data, error, isLoading, refetch],
  )
}

export interface UseActionMutationOptions<TOutput> {
  readonly baseUrl?: string
  readonly prefix?: string
  readonly onSuccess?: (data: TOutput) => void
  readonly onError?: (error: RpcError) => void
}

export interface UseActionMutationResult<TOutput, TInput> {
  readonly data: TOutput | undefined
  readonly error: RpcError | null
  readonly isPending: boolean
  readonly mutate: (input: TInput) => void
  readonly mutateAsync: (input: TInput) => Promise<TOutput>
}

export function useActionMutation<TOutput = unknown, TInput = Record<string, unknown>>(
  actionId: string,
  options: UseActionMutationOptions<TOutput> = {},
): UseActionMutationResult<TOutput, TInput> {
  const [data, setData] = React.useState<TOutput | undefined>(undefined)
  const [error, setError] = React.useState<RpcError | null>(null)
  const [isPending, setIsPending] = React.useState(false)

  const optsRef = React.useRef(options)
  optsRef.current = options

  const mutateAsync = React.useCallback(
    async (input: TInput): Promise<TOutput> => {
      setIsPending(true)
      setError(null)
      try {
        const res = await rpcCall<TOutput, TInput>(actionId, input, {
          baseUrl: optsRef.current.baseUrl,
          prefix: optsRef.current.prefix,
        })
        setData(res)
        optsRef.current.onSuccess?.(res)
        return res
      } catch (err) {
        const rpcErr =
          err instanceof RpcError
            ? err
            : new RpcError('rpc_error', err instanceof Error ? err.message : String(err))
        setError(rpcErr)
        optsRef.current.onError?.(rpcErr)
        throw rpcErr
      } finally {
        setIsPending(false)
      }
    },
    [actionId],
  )

  const mutate = React.useCallback(
    (input: TInput) => {
      void mutateAsync(input).catch(() => {})
    },
    [mutateAsync],
  )

  return React.useMemo(
    () => ({ data, error, isPending, mutate, mutateAsync }),
    [data, error, isPending, mutate, mutateAsync],
  )
}

export interface UseFolioEventsOptions {
  readonly enabled?: boolean
  readonly baseUrl?: string
  readonly prefix?: string
  readonly reconnectBaseMs?: number
  readonly onInvalidate?: (event: InvalidateEvent) => void
}

export function useFolioEvents(options: UseFolioEventsOptions = {}): void {
  const {
    enabled = true,
    baseUrl = '',
    prefix = '/lf',
    reconnectBaseMs = 1500,
    onInvalidate,
  } = options
  const onInvalidateRef = React.useRef(onInvalidate)
  onInvalidateRef.current = onInvalidate
  const hasConnectedOnceRef = React.useRef(false)

  React.useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return undefined

    let disposed = false
    let source: EventSource | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let attempt = 0
    const normalizedPrefix = prefix.replace(/\/+$/, '')

    const connect = (): void => {
      if (disposed) return
      const es = new EventSource(`${baseUrl}${normalizedPrefix}/events`)
      source = es

      es.addEventListener('ready', () => {
        attempt = 0
        if (hasConnectedOnceRef.current) {
          dispatchFolioInvalidate({ scope: '*', ts: Date.now() })
        } else {
          hasConnectedOnceRef.current = true
        }
      })

      es.addEventListener('invalidate', (ev: Event) => {
        const messageEvent = ev as MessageEvent<string>
        try {
          const parsed = JSON.parse(messageEvent.data) as InvalidateEvent
          if (!parsed || typeof parsed.scope !== 'string') return
          dispatchFolioInvalidate(parsed)
          onInvalidateRef.current?.(parsed)
        } catch {
          // ignore malformed event payload
        }
      })

      es.addEventListener('topic', (ev: Event) => {
        const messageEvent = ev as MessageEvent<string>
        try {
          const parsed = JSON.parse(messageEvent.data) as RuntimeTopicEvent
          if (!parsed || typeof parsed.topic !== 'string') return
          dispatchFolioTopic(parsed)
        } catch {
          // ignore malformed event payload
        }
      })

      es.onerror = () => {
        if (disposed) return
        if (es.readyState === EventSource.CLOSED || es.readyState === 2) {
          es.close()
          source = null
          const delay = Math.min(reconnectBaseMs * Math.pow(2, attempt), 15_000)
          attempt += 1
          reconnectTimer = setTimeout(connect, delay)
        }
      }
    }

    connect()

    return () => {
      disposed = true
      if (reconnectTimer !== null) clearTimeout(reconnectTimer)
      source?.close()
      source = null
    }
  }, [enabled, baseUrl, prefix, reconnectBaseMs])
}

export function useFolioInvalidate(
  handler: (event: InvalidateEvent) => void,
  enabled = true,
): void {
  const handlerRef = React.useRef(handler)
  handlerRef.current = handler

  React.useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined
    const onInvalidate = (ev: Event): void => {
      const detail = (ev as CustomEvent<InvalidateEvent>).detail
      if (!detail || typeof detail.scope !== 'string') return
      handlerRef.current(detail)
    }
    window.addEventListener(INVALIDATE_EVENT_NAME, onInvalidate)
    return () => {
      window.removeEventListener(INVALIDATE_EVENT_NAME, onInvalidate)
    }
  }, [enabled])
}

export function useFolioTopic<T = unknown>(
  topic: string,
  handler: (payload: T, event: RuntimeTopicEvent) => void,
  enabled = true,
): void {
  const handlerRef = React.useRef(handler)
  handlerRef.current = handler

  React.useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined
    const onTopic = (ev: Event): void => {
      const detail = (ev as CustomEvent<RuntimeTopicEvent>).detail
      if (!detail || typeof detail.topic !== 'string') return
      if (topic === '*' || detail.topic === topic) {
        handlerRef.current(detail.payload as T, detail)
      }
    }
    window.addEventListener(TOPIC_EVENT_NAME, onTopic)
    return () => {
      window.removeEventListener(TOPIC_EVENT_NAME, onTopic)
    }
  }, [topic, enabled])
}

export interface FolioQueryProviderProps {
  readonly enableEvents?: boolean
  readonly baseUrl?: string
  readonly prefix?: string
  readonly onInvalidate?: (event: InvalidateEvent) => void
  readonly children: React.ReactNode
}

export function FolioQueryProvider({
  enableEvents = true,
  baseUrl,
  prefix,
  onInvalidate,
  children,
}: FolioQueryProviderProps): React.ReactElement {
  useFolioEvents({ enabled: enableEvents, baseUrl, prefix, onInvalidate })
  return React.createElement(React.Fragment, null, children)
}
