import { describe, expect, it } from 'vitest'
import { FolioError } from '@folio/base-contract'
import { createFolioLlmService, type DshDefaultModelLike, type DshLlmLike } from '../host.js'

describe('@folio/base-llm-host', () => {
  it('reports unavailable when DSH llm service is absent or has no providers', async () => {
    const noLlm = createFolioLlmService({})
    const s1 = await noLlm.getStatus()
    expect(s1.available).toBe(false)
    expect(s1.defaultRoute).toBeNull()

    const noProviders = createFolioLlmService({
      llm: {
        listProviders: () => [],
        listModels: async () => [],
        async *stream() {},
      },
    })
    const s2 = await noProviders.getStatus()
    expect(s2.available).toBe(false)
    expect(s2.models).toEqual([])
  })

  it('enumerates models, resolves agentDefaultModel route, and aggregates streaming text', async () => {
    const llm: DshLlmLike = {
      listProviders: () => [
        { id: 'openai', name: 'OpenAI' },
        { id: 'deepseek', name: 'DeepSeek' },
      ],
      listModels: async provider =>
        provider === 'openai'
          ? [{ provider: 'openai', id: 'gpt-4o-mini', name: 'GPT-4o mini' }]
          : [{ provider: 'deepseek', id: 'deepseek-chat', name: 'DeepSeek Chat' }],
      async *stream(opts) {
        expect(opts.provider).toBe('deepseek')
        expect(opts.model).toBe('deepseek-chat')
        expect(opts.messages[0]?.content[0]?.text).toBe('hello')
        yield { type: 'text-delta', text: 'world-' }
        yield { type: 'text-delta', text: 'ok' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }
    const defaultModel: DshDefaultModelLike = {
      currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
    }

    const service = createFolioLlmService({ llm, defaultModel })
    const status = await service.getStatus()
    expect(status.available).toBe(true)
    expect(status.defaultRoute).toEqual({ provider: 'deepseek', model: 'deepseek-chat' })
    expect(status.models).toHaveLength(2)

    const res = await service.completeText({
      messages: [{ role: 'user', text: 'hello' }],
      maxTokens: 128,
    })
    expect(res.text).toBe('world-ok')
    expect(res.route).toEqual({ provider: 'deepseek', model: 'deepseek-chat' })
  })

  it('maps error and aborted finish reasons to FolioError or AbortError', async () => {
    const failingLlm: DshLlmLike = {
      listProviders: () => [{ id: 'p1', name: 'P1' }],
      listModels: async () => [{ provider: 'p1', id: 'm1', name: 'M1' }],
      async *stream() {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: 'bad gateway' } } }
      },
    }
    const service = createFolioLlmService({ llm: failingLlm })
    await expect(
      service.completeText({ messages: [{ role: 'user', text: 'ping' }] }),
    ).rejects.toMatchObject({ code: 'ai_request_failed', status: 502 })

    const slowLlm: DshLlmLike = {
      listProviders: () => [{ id: 'p1', name: 'P1' }],
      listModels: async () => [{ provider: 'p1', id: 'm1', name: 'M1' }],
      async *stream() {
        yield { type: 'finish', reason: { kind: 'aborted' } }
      },
    }
    const timeoutService = createFolioLlmService({ llm: slowLlm })
    await expect(
      timeoutService.completeText({ messages: [{ role: 'user', text: 'ping' }] }),
    ).rejects.toBeInstanceOf(FolioError)

    const controller = new AbortController()
    controller.abort()
    await expect(
      timeoutService.completeText({
        messages: [{ role: 'user', text: 'ping' }],
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })
})
