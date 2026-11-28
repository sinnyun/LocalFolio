import { describe, expect, it, vi } from 'vitest'
import {
  computePlanHash,
  createConfirmationBroker,
  toConfirmationDetails,
} from '../confirmation.js'

describe('computePlanHash', () => {
  it('字段顺序不影响指纹', () => {
    expect(computePlanHash('a.b', { x: 1, y: 2 })).toBe(computePlanHash('a.b', { y: 2, x: 1 }))
  })

  it('值或动作变化都会改变指纹', () => {
    const base = computePlanHash('a.b', { x: 1 })
    expect(computePlanHash('a.b', { x: 2 })).not.toBe(base)
    expect(computePlanHash('a.c', { x: 1 })).not.toBe(base)
    expect(computePlanHash('a.b', { x: 1, y: null })).not.toBe(base)
  })

  it('数组顺序参与指纹', () => {
    expect(computePlanHash('a.b', { list: [1, 2] })).not.toBe(
      computePlanHash('a.b', { list: [2, 1] }),
    )
  })

  it('显式 undefined 字段与缺省字段指纹一致（与 JSON 语义对齐）', () => {
    expect(computePlanHash('a.b', { x: 1, y: undefined })).toBe(computePlanHash('a.b', { x: 1 }))
  })
})

describe('createConfirmationBroker', () => {
  const setup = (options: Parameters<typeof createConfirmationBroker>[0] = {}) => {
    let clock = 1_000
    const broker = createConfirmationBroker({ ttlMs: 1_000, now: () => clock, ...options })
    return {
      broker,
      advance: (ms: number) => {
        clock += ms
      },
    }
  }

  it('复用同一 (动作, 参数, 幂等键) 的未消费挑战', () => {
    const { broker } = setup()
    const first = broker.issue('a.b', 'hash', 'key')
    const second = broker.issue('a.b', 'hash', 'key')
    expect(second.challengeId).toBe(first.challengeId)
    expect(broker.pendingCount()).toBe(1)
  })

  it('校验通过后可以消费，重复消费被识别', () => {
    const { broker } = setup()
    const challenge = broker.issue('a.b', 'hash', 'key')
    const confirmation = {
      challengeId: challenge.challengeId,
      planHash: 'hash',
      acknowledged: true as const,
    }
    expect(
      broker.verify('a.b', 'hash', confirmation, 'key'),
    ).toEqual({ ok: true })
    broker.consume(challenge.challengeId)
    expect(broker.verify('a.b', 'hash', confirmation, 'key')).toMatchObject({
      ok: false,
      code: 'confirmation_consumed',
    })
  })

  it('参数、动作或幂等键不匹配都拒绝', () => {
    const { broker } = setup()
    const challenge = broker.issue('a.b', 'hash', 'key')
    const confirmation = {
      challengeId: challenge.challengeId,
      planHash: 'hash',
      acknowledged: true as const,
    }
    expect(broker.verify('a.b', 'other-hash', confirmation, 'key')).toMatchObject({
      code: 'confirmation_mismatch',
    })
    expect(broker.verify('a.c', 'hash', confirmation, 'key')).toMatchObject({
      code: 'confirmation_mismatch',
    })
    expect(broker.verify('a.b', 'hash', confirmation, 'other-key')).toMatchObject({
      code: 'confirmation_mismatch',
    })
  })

  it('过期挑战不可用', () => {
    const { broker, advance } = setup()
    const challenge = broker.issue('a.b', 'hash', 'key')
    advance(1_001)
    expect(
      broker.verify(
        'a.b',
        'hash',
        { challengeId: challenge.challengeId, planHash: 'hash', acknowledged: true },
        'key',
      ),
    ).toMatchObject({ code: 'confirmation_expired' })
  })

  it('未知挑战返回 not_found', () => {
    const { broker } = setup()
    expect(
      broker.verify('a.b', 'hash', { challengeId: 'nope', planHash: 'hash', acknowledged: true }, 'key'),
    ).toMatchObject({ code: 'confirmation_not_found' })
  })

  it('同一幂等键并发只执行一次', async () => {
    const { broker } = setup()
    const run = vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, 10))
      return 'done'
    })
    const [a, b] = await Promise.all([
      broker.runOnce('key', run),
      broker.runOnce('key', run),
    ])
    expect(a).toBe('done')
    expect(b).toBe('done')
    expect(run).toHaveBeenCalledTimes(1)
    expect(broker.isRunning('key')).toBe(false)
  })

  it('结果缓存可查询且超过上限时淘汰最旧', () => {
    const now = () => 0
    const broker = createConfirmationBroker({ maxResults: 2, now })
    broker.cacheResult('k1', 1)
    broker.cacheResult('k2', 2)
    expect(broker.findResult('k1')).toEqual({ hit: true, data: 1 })
    broker.cacheResult('k3', 3)
    expect(broker.findResult('k1')).toEqual({ hit: false })
    expect(broker.findResult('k3')).toEqual({ hit: true, data: 3 })
  })

  it('风险说明带齐客户端需要的字段', () => {
    const { broker } = setup()
    const challenge = broker.issue('a.b', 'hash', 'key')
    const details = toConfirmationDetails('a.b', challenge)
    expect(details).toMatchObject({
      actionId: 'a.b',
      risk: 'critical',
      challengeId: challenge.challengeId,
      planHash: 'hash',
      idempotencyKey: 'key',
      recoverable: false,
    })
    expect(details.note.length).toBeGreaterThan(0)
  })

  it('dispose 清空所有状态', () => {
    const { broker } = setup()
    broker.issue('a.b', 'hash', 'key')
    broker.cacheResult('key', 'data')
    broker.dispose()
    expect(broker.pendingCount()).toBe(0)
    expect(broker.cachedResultCount()).toBe(0)
  })
})
