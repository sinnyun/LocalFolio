import fsp from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { FolioError, defineAction, type PluginManifest } from '@folio/base-contract'
import { createFolioStorageService } from '../../../base-storage-host/src/host.js'
import {
  buildDshAdmission,
  createFolioRuntimeService,
  type ManagedFolioRuntime,
} from '../host.js'

describe('@folio/base-runtime-host', () => {
  let tmpDir: string
  let runtime: ManagedFolioRuntime

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'folio-runtime-'))
    const storage = createFolioStorageService({ dataDir: tmpDir })
    runtime = createFolioRuntimeService({
      storage,
      admit: req => req.headers['x-test-auth'] === 'ok' || 401,
    })
  })

  afterEach(async () => {
    runtime.dispose()
    await fsp.rm(tmpDir, { recursive: true, force: true })
  })

  it('fails closed without admit, blocks cross-origin, and serves RPC actions', async () => {
    const closedStorage = createFolioStorageService({ dataDir: path.join(tmpDir, 'closed') })
    const closed = createFolioRuntimeService({ storage: closedStorage })
    try {
      const res = await closed.rpc.fetch(
        new Request('http://127.0.0.1:3081/lf/rpc/system.info', {
          method: 'POST',
          headers: { host: '127.0.0.1:3081' },
          body: '{}',
        }),
      )
      expect(res.status).toBe(403)
    } finally {
      closed.dispose()
    }

    const noAuth = await runtime.rpc.fetch(
      new Request('http://127.0.0.1:3081/lf/rpc/system.info', {
        method: 'POST',
        headers: { host: '127.0.0.1:3081' },
        body: '{}',
      }),
    )
    expect(noAuth.status).toBe(401)

    const crossOrigin = await runtime.rpc.fetch(
      new Request('http://127.0.0.1:3081/lf/rpc/system.info', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3081',
          origin: 'https://evil.example.com',
          'x-test-auth': 'ok',
        },
        body: '{}',
      }),
    )
    expect(crossOrigin.status).toBe(403)

    const okRes = await runtime.rpc.fetch(
      new Request('http://127.0.0.1:3081/lf/rpc/system.info', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3081',
          origin: 'http://127.0.0.1:3081',
          'x-test-auth': 'ok',
        },
        body: '{}',
      }),
    )
    expect(okRes.status).toBe(200)
    const body = (await okRes.json()) as {
      ok: boolean
      data: { registeredStoragePlugins: string[]; actionIds: string[] }
    }
    expect(body.ok).toBe(true)
    expect(body.data.registeredStoragePlugins).toContain('base-runtime-host')
    expect(body.data.actionIds).toContain('plugins.manifest.get')
  })

  it('persists plugin manifest and emits SSE invalidate events', async () => {
    const controller = new AbortController()
    const sse = await runtime.rpc.fetch(
      new Request('http://127.0.0.1:3081/lf/events', {
        headers: { host: '127.0.0.1:3081', 'x-test-auth': 'ok' },
        signal: controller.signal,
      }),
    )
    const reader = sse.body!.getReader()
    const decoder = new TextDecoder()
    expect(decoder.decode((await reader.read()).value)).toContain('event: ready')

    const manifest = await runtime.executeAction<PluginManifest>('plugins.manifest.get', {})
    expect(manifest.dshPlugins.some(p => p.loaderId === '@folio/base-shell-ui')).toBe(true)

    await runtime.executeAction('plugins.manifest.save', {
      ...manifest,
      internalExtensions: [
        {
          id: 'leafer-editor',
          name: '@leafer-in/editor',
          hostPluginId: 'app-canvas-ui',
          ecosystem: 'leaferjs',
          source: 'official',
          description: '画布变换控制点',
          enabled: true,
        },
      ],
    })

    const nextChunk = decoder.decode((await reader.read()).value)
    expect(nextChunk).toContain('event: invalidate')
    expect(nextChunk).toContain('"scope":"plugins"')

    controller.abort()
    await reader.cancel()
  })

  it('preserves the status and code of Folio errors thrown by another Host bundle', async () => {
    const externalError = Object.assign(new Error('画布已有更新，请刷新后重试'), {
      name: 'FolioError', code: 'project_canvas_version_conflict', status: 409, details: { actualRevision: 2 },
    })
    runtime.registerAction(defineAction({
      id: 'test.canvas-conflict',
      title: '模拟项目画布冲突',
      tier: 'modify',
      input: z.object({}),
      run: () => { throw externalError },
    }))

    const response = await runtime.rpc.fetch(new Request('http://127.0.0.1:3081/lf/rpc/test.canvas-conflict', {
      method: 'POST', headers: { host: '127.0.0.1:3081', 'x-test-auth': 'ok' }, body: '{}',
    }))
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      ok: false, error: { code: 'project_canvas_version_conflict', details: { actualRevision: 2 } },
    })
  })

  it('maps custom FolioError and probes DSH admission', async () => {
    const off = runtime.registerAction(
      defineAction({
        id: 'demo.fail',
        title: '失败测试',
        tier: 'read',
        input: z.object({}).default({}),
        run: () => {
          throw new FolioError('demo_conflict', '冲突', 409)
        },
      }),
    )
    try {
      const res = await runtime.rpc.fetch(
        new Request('http://127.0.0.1:3081/lf/rpc/demo.fail', {
          method: 'POST',
          headers: { host: '127.0.0.1:3081', 'x-test-auth': 'ok' },
          body: '{}',
        }),
      )
      expect(res.status).toBe(409)
    } finally {
      off()
    }

    const admit = buildDshAdmission({
      get: () => ({ admit: () => ({ peer: 'local' }) }),
      effect: () => {},
      inject: () => {},
    })
    expect(admit({ headers: {} })).toBe(true)
  })

  it('registers custom GET/HEAD routes behind same-origin and admit middleware', async () => {
    const off = runtime.registerRoute('GET', '/files/ping', req => {
      const url = new URL(req.url)
      return new Response(`pong:${url.searchParams.get('q') ?? ''}`, {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      })
    })

    try {
      const noAuth = await runtime.rpc.fetch(
        new Request('http://127.0.0.1:3081/lf/files/ping?q=1', {
          headers: { host: '127.0.0.1:3081' },
        }),
      )
      expect(noAuth.status).toBe(401)

      const crossOrigin = await runtime.rpc.fetch(
        new Request('http://127.0.0.1:3081/lf/files/ping?q=1', {
          headers: {
            host: '127.0.0.1:3081',
            origin: 'https://evil.example.com',
            'x-test-auth': 'ok',
          },
        }),
      )
      expect(crossOrigin.status).toBe(403)

      const okRes = await runtime.rpc.fetch(
        new Request('http://127.0.0.1:3081/lf/files/ping?q=abc', {
          headers: { host: '127.0.0.1:3081', 'x-test-auth': 'ok' },
        }),
      )
      expect(okRes.status).toBe(200)
      expect(await okRes.text()).toBe('pong:abc')
    } finally {
      off()
    }

    const afterDispose = await runtime.rpc.fetch(
      new Request('http://127.0.0.1:3081/lf/files/ping', {
        headers: { host: '127.0.0.1:3081', 'x-test-auth': 'ok' },
      }),
    )
    expect(afterDispose.status).toBe(404)
  })

  it('keeps ctx.signal un-aborted across POST body read and async action execution in nodeHandler', async () => {    let abortedAtStart = true
    let abortedAfterYield = true

    const off = runtime.registerAction(
      defineAction({
        id: 'demo.asyncSignal',
        title: '异步信号测试',
        tier: 'modify',
        input: z.object({ value: z.string() }),
        run: async (input, ctx) => {
          abortedAtStart = Boolean(ctx.signal?.aborted)
          await new Promise(r => setTimeout(r, 20))
          abortedAfterYield = Boolean(ctx.signal?.aborted)
          return { echoed: input.value, abortedAfterYield }
        },
      }),
    )

    const server = http.createServer((req, res) => {
      void runtime.rpc.nodeHandler(req, res)
    })

    await new Promise<void>(resolve => {
      server.listen(0, '127.0.0.1', () => resolve())
    })

    try {
      const addr = server.address() as { port: number }
      const res = await fetch(`http://127.0.0.1:${addr.port}/lf/rpc/demo.asyncSignal`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-auth': 'ok',
        },
        body: JSON.stringify({ value: 'hello' }),
      })
      expect(res.status).toBe(200)
      const json = (await res.json()) as {
        ok: boolean
        data: { echoed: string; abortedAfterYield: boolean }
      }
      expect(json.ok).toBe(true)
      expect(json.data.echoed).toBe('hello')
      expect(abortedAtStart).toBe(false)
      expect(abortedAfterYield).toBe(false)
    } finally {
      off()
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  })
})

describe('@folio/base-runtime-host · 危险动作二次确认与幂等键', () => {
  let tmpDir: string
  let runtime: ManagedFolioRuntime
  let executions: number
  let disposeDemo: () => void

  const demoInput = z.object({ targetId: z.string().min(1), recursive: z.boolean().default(false) })

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'folio-critical-'))
    executions = 0
    runtime = createFolioRuntimeService({
      storage: createFolioStorageService({ dataDir: tmpDir }),
      admit: () => true,
    })
    disposeDemo = runtime.registerAction(
      defineAction({
        id: 'demo.purge',
        title: '永久清理演示数据',
        tier: 'delete',
        risk: 'critical',
        input: demoInput,
        run: async input => {
          executions += 1
          return { removed: input.targetId }
        },
      }),
    )
    runtime.registerAction(
      defineAction({
        id: 'demo.normal',
        title: '普通读写',
        tier: 'modify',
        input: demoInput,
        run: async input => {
          executions += 1
          return { touched: input.targetId }
        },
      }),
    )
  })

  afterEach(async () => {
    disposeDemo()
    runtime.dispose()
    await fsp.rm(tmpDir, { recursive: true, force: true })
  })

  const detailsOf = (error: unknown): Record<string, unknown> => {
    const cast = error as { code?: string; details?: Record<string, unknown> }
    expect(cast.code).toBe('confirmation_required')
    return cast.details ?? {}
  }

  it('普通动作不受影响', async () => {
    await expect(
      runtime.executeAction('demo.normal', { targetId: 'a' }),
    ).resolves.toEqual({ touched: 'a' })
    expect(executions).toBe(1)
  })

  it('危险动作首次调用只返回风险说明，不执行', async () => {
    let captured: unknown
    try {
      await runtime.executeAction('demo.purge', { targetId: 'x' }, { idempotencyKey: 'k1' })
    } catch (error) {
      captured = error
    }
    const details = detailsOf(captured)
    expect(executions).toBe(0)
    expect(details).toMatchObject({
      actionId: 'demo.purge',
      risk: 'critical',
      idempotencyKey: 'k1',
      recoverable: false,
    })
    expect(typeof details.challengeId).toBe('string')
    expect(typeof details.planHash).toBe('string')
    expect(Number(details.expiresAt)).toBeGreaterThan(Number(details.issuedAt))
  })

  it('缺幂等键直接拒绝', async () => {
    await expect(runtime.executeAction('demo.purge', { targetId: 'x' })).rejects.toMatchObject({
      code: 'idempotency_key_required',
      status: 400,
    })
    expect(executions).toBe(0)
  })

  it('带正确确认后执行一次，重放同一幂等键返回缓存结果', async () => {
    let details: Record<string, unknown> = {}
    try {
      await runtime.executeAction('demo.purge', { targetId: 'y' }, { idempotencyKey: 'k2' })
    } catch (error) {
      details = detailsOf(error)
    }

    const confirmation = {
      challengeId: String(details.challengeId),
      planHash: String(details.planHash),
      acknowledged: true as const,
    }
    await expect(
      runtime.executeAction(
        'demo.purge',
        { targetId: 'y' },
        { idempotencyKey: 'k2', confirmation },
      ),
    ).resolves.toEqual({ removed: 'y' })
    expect(executions).toBe(1)

    // 重放：不再执行，直接返回缓存
    await expect(
      runtime.executeAction('demo.purge', { targetId: 'y' }, { idempotencyKey: 'k2' }),
    ).resolves.toEqual({ removed: 'y' })
    expect(executions).toBe(1)

    // 同幂等键换动作或换参数必须报冲突，不能复用旧结果
    await expect(
      runtime.executeAction('demo.purge', { targetId: 'other' }, { idempotencyKey: 'k2' }),
    ).rejects.toMatchObject({ code: 'idempotency_conflict', status: 409 })
    await expect(
      runtime.executeAction('demo.normal', { targetId: 'y' }, { idempotencyKey: 'k2' }),
    ).rejects.toMatchObject({ code: 'idempotency_conflict', status: 409 })
  })

  it('参数被篡改时计划指纹不匹配且不执行', async () => {
    let details: Record<string, unknown> = {}
    try {
      await runtime.executeAction('demo.purge', { targetId: 'z' }, { idempotencyKey: 'k3' })
    } catch (error) {
      details = detailsOf(error)
    }

    await expect(
      runtime.executeAction(
        'demo.purge',
        { targetId: 'z', recursive: true },
        {
          idempotencyKey: 'k3',
          confirmation: {
            challengeId: String(details.challengeId),
            planHash: String(details.planHash),
            acknowledged: true,
          },
        },
      ),
    ).rejects.toMatchObject({ code: 'confirmation_mismatch', status: 409 })
    expect(executions).toBe(0)
  })

  it('伪造的挑战与重复消费都被拒绝', async () => {
    let details: Record<string, unknown> = {}
    try {
      await runtime.executeAction('demo.purge', { targetId: 'w' }, { idempotencyKey: 'k4' })
    } catch (error) {
      details = detailsOf(error)
    }

    await expect(
      runtime.executeAction(
        'demo.purge',
        { targetId: 'w' },
        {
          idempotencyKey: 'k4',
          confirmation: {
            challengeId: 'not-a-real-challenge',
            planHash: String(details.planHash),
            acknowledged: true,
          },
        },
      ),
    ).rejects.toMatchObject({ code: 'confirmation_not_found' })

    const confirmation = {
      challengeId: String(details.challengeId),
      planHash: String(details.planHash),
      acknowledged: true as const,
    }
    await expect(
      runtime.executeAction(
        'demo.purge',
        { targetId: 'w' },
        { idempotencyKey: 'k4', confirmation },
      ),
    ).resolves.toEqual({ removed: 'w' })

    // 换一个幂等键复用同一份已消费的确认
    await expect(
      runtime.executeAction(
        'demo.purge',
        { targetId: 'w' },
        { idempotencyKey: 'k4-other', confirmation },
      ),
    ).rejects.toMatchObject({ code: 'confirmation_consumed' })
    expect(executions).toBe(1)
  })

  it('HTTP 头上完成两步确认', async () => {
    const base = 'http://127.0.0.1:3081/lf/rpc/demo.purge'
    const first = await runtime.rpc.fetch(
      new Request(base, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3081',
          origin: 'http://127.0.0.1:3081',
          'content-type': 'application/json',
          'x-folio-idempotency-key': 'http-key-1',
        },
        body: JSON.stringify({ targetId: 'h' }),
      }),
    )
    expect(first.status).toBe(409)
    const firstBody = (await first.json()) as {
      ok: boolean
      error: { code: string; details: { challengeId: string; planHash: string } }
    }
    expect(firstBody.error.code).toBe('confirmation_required')
    expect(executions).toBe(0)

    const second = await runtime.rpc.fetch(
      new Request(base, {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3081',
          origin: 'http://127.0.0.1:3081',
          'content-type': 'application/json',
          'x-folio-idempotency-key': 'http-key-1',
          'x-folio-challenge-id': firstBody.error.details.challengeId,
          'x-folio-plan-hash': firstBody.error.details.planHash,
          'x-folio-acknowledged': 'true',
        },
        body: JSON.stringify({ targetId: 'h' }),
      }),
    )
    expect(second.status).toBe(200)
    expect(await second.json()).toEqual({ ok: true, data: { removed: 'h' } })
    expect(executions).toBe(1)
  })
})
