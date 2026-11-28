import crypto from 'node:crypto'
import type { ActionConfirmation, ConfirmationRequiredDetails } from '@folio/base-contract'

/**
 * 危险动作的确认挑战与幂等执行仲裁。
 *
 * 设计要点（对应 Serpent 的 critical tool 机制）：
 * 1. 第一次调用绝不执行，只签发一份绑定「动作 + 规范化参数」的挑战；
 * 2. 第二次调用必须回传同一个 challengeId、同一个 planHash、同一个 idempotencyKey；
 * 3. 挑战一次性、有 TTL，参数改一个字节 planHash 就对不上；
 * 4. 同一 idempotencyKey 的执行结果会被缓存，重放返回原结果而不是再跑一次。
 *
 * 这里刻意不落盘：挑战是短生命周期的一次性凭据，进程重启后重新申请即可，
 * 把它写进磁盘反而会造出一份需要清理的敏感状态。
 */

export const CHALLENGE_TTL_MS = 5 * 60 * 1000
const MAX_CHALLENGES = 64
const MAX_RESULTS = 128

export interface ChallengeRecord {
  readonly challengeId: string
  readonly actionId: string
  readonly planHash: string
  readonly idempotencyKey: string
  readonly issuedAt: number
  readonly expiresAt: number
  consumed: boolean
}

export type ConfirmationFailureCode =
  | 'confirmation_not_found'
  | 'confirmation_expired'
  | 'confirmation_consumed'
  | 'confirmation_mismatch'

export type ConfirmationVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: ConfirmationFailureCode; readonly message: string }

export interface ConfirmationBrokerOptions {
  readonly ttlMs?: number
  readonly maxChallenges?: number
  readonly maxResults?: number
  readonly now?: () => number
}

export type IdempotencyLookup =
  | { readonly hit: true; readonly data: unknown }
  | { readonly hit: false; readonly conflict?: boolean }

export interface ConfirmationBroker {
  /** 签发或复用一份挑战。同一 (actionId, planHash, idempotencyKey) 的未消费挑战会被复用。 */
  issue(actionId: string, planHash: string, idempotencyKey: string): ChallengeRecord
  verify(
    actionId: string,
    planHash: string,
    confirmation: ActionConfirmation,
    idempotencyKey: string,
  ): ConfirmationVerdict
  consume(challengeId: string): void
  findResult(idempotencyKey: string, actionId?: string, planHash?: string): IdempotencyLookup
  cacheResult(idempotencyKey: string, data: unknown, actionId?: string, planHash?: string): void
  isRunning(idempotencyKey: string): boolean
  runningState(idempotencyKey: string, actionId: string, planHash: string): 'idle' | 'same' | 'conflict'
  /**
   * 同一 idempotencyKey 只跑一次：并发重复调用会共享同一次执行。
   * 失败不缓存结果（挑战已被消费，重试需要重新申请确认）。
   */
  runOnce<T>(
    idempotencyKey: string,
    run: () => Promise<T>,
    meta?: { readonly actionId: string; readonly planHash: string },
  ): Promise<T>
  pendingCount(): number
  cachedResultCount(): number
  dispose(): void
}

function stableStringify(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'bigint') return JSON.stringify(value.toString())
  const type = typeof value
  if (type === 'number' || type === 'boolean') return JSON.stringify(value)
  if (type === 'string') return JSON.stringify(value)
  if (type === 'undefined') return 'null'
  if (Array.isArray(value)) return `[${value.map(item => stableStringify(item)).join(',')}]`
  if (value instanceof Date) return JSON.stringify(value.toISOString())
  if (type === 'object') {
    const record = value as Record<string, unknown>
    const keys = Object.keys(record)
      .filter(key => record[key] !== undefined)
      .sort()
    const entries = keys.map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(String(value))
}

/**
 * 计划指纹。参数顺序不影响结果，字段增删一定改变结果。
 * 哈希里带上 actionId，避免「同一份参数换一个动作」也能复用过期的确认。
 */
export function computePlanHash(actionId: string, input: unknown): string {
  return crypto
    .createHash('sha256')
    .update(`${actionId}\u0000${stableStringify(input)}`)
    .digest('hex')
    .slice(0, 32)
}

export function toConfirmationDetails(
  actionId: string,
  challenge: ChallengeRecord,
): ConfirmationRequiredDetails {
  return {
    actionId,
    risk: 'critical',
    challengeId: challenge.challengeId,
    planHash: challenge.planHash,
    idempotencyKey: challenge.idempotencyKey,
    issuedAt: challenge.issuedAt,
    expiresAt: challenge.expiresAt,
    recoverable: false,
    note: '这是不可逆操作：先评估计划指纹与影响范围，再用同一幂等键回传确认；挑战一次性且会过期。',
  }
}

export function createConfirmationBroker(
  options: ConfirmationBrokerOptions = {},
): ConfirmationBroker {
  const ttlMs = options.ttlMs ?? CHALLENGE_TTL_MS
  const maxChallenges = options.maxChallenges ?? MAX_CHALLENGES
  const maxResults = options.maxResults ?? MAX_RESULTS
  const now = options.now ?? (() => Date.now())

  const challenges = new Map<string, ChallengeRecord>()
  const results = new Map<string, { readonly actionId: string; readonly planHash: string; readonly data: unknown }>()
  const running = new Map<string, { readonly actionId: string; readonly planHash: string; readonly promise: Promise<unknown> }>()

  const dropExpired = (): void => {
    const ts = now()
    for (const [id, record] of challenges) {
      if (record.consumed || record.expiresAt <= ts) challenges.delete(id)
    }
  }

  const trimChallenges = (): void => {
    while (challenges.size > maxChallenges) {
      const oldest = challenges.keys().next().value
      if (oldest === undefined) return
      challenges.delete(oldest)
    }
  }

  const issue = (actionId: string, planHash: string, idempotencyKey: string): ChallengeRecord => {
    dropExpired()
    for (const record of challenges.values()) {
      if (
        record.actionId === actionId &&
        record.planHash === planHash &&
        record.idempotencyKey === idempotencyKey
      ) {
        return record
      }
    }
    const issuedAt = now()
    const record: ChallengeRecord = {
      challengeId: crypto.randomUUID(),
      actionId,
      planHash,
      idempotencyKey,
      issuedAt,
      expiresAt: issuedAt + ttlMs,
      consumed: false,
    }
    challenges.set(record.challengeId, record)
    trimChallenges()
    return record
  }

  const verify = (
    actionId: string,
    planHash: string,
    confirmation: ActionConfirmation,
    idempotencyKey: string,
  ): ConfirmationVerdict => {
    const record = challenges.get(confirmation.challengeId)
    if (!record) {
      return {
        ok: false,
        code: 'confirmation_not_found',
        message: '确认挑战不存在或已被清理，请重新发起该操作以获取新的风险说明',
      }
    }
    if (record.consumed) {
      return {
        ok: false,
        code: 'confirmation_consumed',
        message: '该确认已被消费；同一个幂等键的成功结果会直接返回，失败则需重新申请确认',
      }
    }
    if (record.expiresAt <= now()) {
      challenges.delete(record.challengeId)
      return { ok: false, code: 'confirmation_expired', message: '确认已过期，请重新发起该操作' }
    }
    if (
      record.actionId !== actionId ||
      record.planHash !== planHash ||
      record.idempotencyKey !== idempotencyKey ||
      confirmation.planHash !== planHash
    ) {
      return {
        ok: false,
        code: 'confirmation_mismatch',
        message: '确认与本次调用不匹配：动作、参数或幂等键与签发挑战时不一致',
      }
    }
    return { ok: true }
  }

  const consume = (challengeId: string): void => {
    const record = challenges.get(challengeId)
    if (record) record.consumed = true
  }

  const findResult: ConfirmationBroker['findResult'] = (idempotencyKey, actionId, planHash) => {
    const entry = results.get(idempotencyKey)
    if (!entry) return { hit: false }
    if (
      actionId !== undefined &&
      planHash !== undefined &&
      (entry.actionId !== actionId || entry.planHash !== planHash)
    ) {
      return { hit: false, conflict: true }
    }
    return { hit: true, data: entry.data }
  }

  const cacheResult: ConfirmationBroker['cacheResult'] = (
    idempotencyKey,
    data,
    actionId = '',
    planHash = '',
  ) => {
    results.set(idempotencyKey, { actionId, planHash, data })
    while (results.size > maxResults) {
      const oldest = results.keys().next().value
      if (oldest === undefined) break
      results.delete(oldest)
    }
  }

  const runningState: ConfirmationBroker['runningState'] = (idempotencyKey, actionId, planHash) => {
    const entry = running.get(idempotencyKey)
    if (!entry) return 'idle'
    return entry.actionId === actionId && entry.planHash === planHash ? 'same' : 'conflict'
  }

  const runOnce: ConfirmationBroker['runOnce'] = async (idempotencyKey, run, meta) => {
    const existing = running.get(idempotencyKey)
    if (existing) return existing.promise as Promise<never>
    const task = (async () => run())()
    running.set(idempotencyKey, {
      actionId: meta?.actionId ?? '',
      planHash: meta?.planHash ?? '',
      promise: task,
    })
    try {
      return await task
    } finally {
      running.delete(idempotencyKey)
    }
  }

  return {
    issue,
    verify,
    consume,
    findResult,
    cacheResult,
    isRunning: idempotencyKey => running.has(idempotencyKey),
    runningState,
    runOnce,
    pendingCount: () => challenges.size,
    cachedResultCount: () => results.size,
    dispose() {
      challenges.clear()
      results.clear()
      running.clear()
    },
  }
}
