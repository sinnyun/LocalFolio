import { z } from 'zod'
import type { FolioRuntimeService } from './runtime.js'

export type ActionTier = 'read' | 'modify' | 'delete'

export interface FolioErrorPayload {
  readonly code: string
  readonly message: string
  readonly details?: unknown
}

export class FolioError extends Error {
  readonly code: string
  readonly status: number
  readonly details?: unknown

  constructor(code: string, message: string, status = 400, details?: unknown) {
    super(message)
    this.name = 'FolioError'
    this.code = code
    this.status = status
    this.details = details
  }

  toPayload(): FolioErrorPayload {
    return this.details === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, details: this.details }
  }
}

export function normalizeError(error: unknown): {
  status: number
  payload: FolioErrorPayload
} {
  if (error instanceof FolioError) {
    return { status: error.status, payload: error.toPayload() }
  }
  // Independent Host bundles each load their own FolioError constructor.
  if (error instanceof Error && error.name === 'FolioError' && 'code' in error && 'status' in error &&
    typeof error.code === 'string' && typeof error.status === 'number' &&
    Number.isInteger(error.status) && error.status >= 400 && error.status <= 599) {
    return {
      status: error.status,
      payload: {
        code: error.code, message: error.message,
        ...('details' in error && error.details !== undefined ? { details: error.details } : {}),
      },
    }
  }
  if (error instanceof z.ZodError) {
    return {
      status: 400,
      payload: {
        code: 'invalid_input',
        message: error.issues.map(i => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
        details: error.issues,
      },
    }
  }
  if (error instanceof Error) {
    return {
      status: 500,
      payload: { code: 'internal_error', message: error.message },
    }
  }
  return {
    status: 500,
    payload: { code: 'internal_error', message: String(error) },
  }
}

export type ActionSource = 'rpc' | 'ai' | 'internal'

/**
 * 动作风险等级。
 *
 * - `normal`：日常读写，直接执行。
 * - `critical`：不可逆或难以挽回（永久删除、清空派生数据、覆盖归档）。
 *   执行前必须先拿到一份绑定本次精确参数的确认挑战，再带挑战回传二次确认；
 *   挑战一次性、有 TTL，且必须与同一个 `idempotencyKey` 绑定。
 */
export type ActionRisk = 'normal' | 'critical'

/** 调用方对危险动作的二次确认载荷（字段名与 RPC 头一一对应）。 */
export interface ActionConfirmation {
  readonly challengeId: string
  readonly planHash: string
  readonly acknowledged: true
}

export interface ActionExecuteOptions {
  readonly source?: ActionSource
  readonly signal?: AbortSignal
  /**
   * 幂等键。危险动作必填；普通动作可选用它换取「同键只执行一次」。
   * 缺失时由调用方自行承担重复执行风险。
   */
  readonly idempotencyKey?: string
  readonly confirmation?: ActionConfirmation
}

/** `confirmation_required` 错误的 details 结构，客户端据此渲染风险说明并回传确认。 */
export interface ConfirmationRequiredDetails {
  readonly actionId: string
  readonly risk: ActionRisk
  readonly challengeId: string
  readonly planHash: string
  readonly idempotencyKey: string
  readonly issuedAt: number
  readonly expiresAt: number
  readonly recoverable: false
  readonly note: string
}

export interface ActionRunContext {
  readonly runtime: FolioRuntimeService
  readonly source: ActionSource
  readonly signal?: AbortSignal
  /** 本次执行的幂等键，供动作自身记录到日志/审计。 */
  readonly idempotencyKey?: string
}

export interface ActionDefinition<TInput extends z.ZodType, TOutput> {
  readonly id: string
  readonly title: string
  readonly description?: string
  readonly tier: ActionTier
  readonly risk?: ActionRisk
  readonly exposeToDsh?: boolean
  readonly input: TInput
  readonly run: (input: z.infer<TInput>, ctx: ActionRunContext) => TOutput | Promise<TOutput>
}

export interface ActionDef<TInput extends z.ZodType = z.ZodType, TOutput = unknown>
  extends ActionDefinition<TInput, TOutput> {
  readonly risk: ActionRisk
  parseInput(raw: unknown): z.infer<TInput>
  toJsonSchema(): Record<string, unknown>
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyActionDef = ActionDef<any, any>

export function defineAction<TInput extends z.ZodType, TOutput>(
  def: ActionDefinition<TInput, TOutput>,
): ActionDef<TInput, TOutput> {
  return {
    ...def,
    risk: def.risk ?? 'normal',
    exposeToDsh: def.exposeToDsh ?? false,
    parseInput(raw: unknown): z.infer<TInput> {
      return def.input.parse(raw)
    },
    toJsonSchema(): Record<string, unknown> {
      return z.toJSONSchema(def.input) as Record<string, unknown>
    },
  }
}

function generateIdempotencyKey(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID()
  return `folio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

/**
 * 在进程内执行一个可能危险的动作用的两步包装。
 *
 * 只适用于「调用方已经获得人的确认」的场景（例如 Host 侧代界面执行已确认的操作）。
 * Agent / 程序化调用应当自己走两步，把风险说明交给人看。
 */
export async function executeActionWithConfirmation<T = unknown>(
  runtime: Pick<FolioRuntimeService, 'executeAction'>,
  actionId: string,
  rawInput: unknown,
  options: Omit<ActionExecuteOptions, 'confirmation'> = {},
): Promise<T> {
  const idempotencyKey = options.idempotencyKey ?? generateIdempotencyKey()
  try {
    return await runtime.executeAction<T>(actionId, rawInput, { ...options, idempotencyKey })
  } catch (error) {
    // 结构判断而不是 instanceof：Host 侧每个插件各自打包 base-contract，
    // 跨 bundle 的 FolioError 不是同一个类，但 code / details 一致。
    if (!error || typeof error !== 'object') throw error
    const cast = error as { code?: unknown; details?: unknown }
    if (cast.code !== 'confirmation_required') throw error
    const details = cast.details as ConfirmationRequiredDetails | undefined
    if (!details?.challengeId || !details.planHash) throw error
    return runtime.executeAction<T>(actionId, rawInput, {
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

export interface InvalidateEvent {
  readonly scope: string
  readonly target?: string
  readonly ts: number
}

export interface RuntimeTopicEvent {
  readonly topic: string
  readonly payload: unknown
  readonly ts: number
}

export interface EventBus {
  emitInvalidate(scope: string, target?: string): void
  emitEvent(topic: string, payload: unknown): void
  subscriberCount(): number
}
