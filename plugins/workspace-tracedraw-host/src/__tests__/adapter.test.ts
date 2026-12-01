import { describe, expect, it, vi } from 'vitest'
import { createTraceDrawAdapter, type ToolDispatcher } from '../mcp-adapter.js'

describe('DSH managed TraceDraw window adapter', () => {
  it('uses --mcp-window, propagates failures and unregisters on disposal', async () => {
    const dispose = vi.fn()
    const manager = {
      register: vi.fn(() => dispose),
      restart: vi.fn(async () => {}),
      list: () => [{ name: 'folio-tracedraw', status: { state: 'connected' } }],
    }
    const execute = vi.fn(async (_input: Parameters<ToolDispatcher['execute']>[0]) => ({
      results: [{ result: { isError: false, value: { content: [{ type: 'text', text: 'ok' }] } } }],
    }))
    const adapter = createTraceDrawAdapter(manager, { execute })
    await adapter.connect('C:/中文/tracedraw.exe')
    expect(manager.register).toHaveBeenCalledWith('folio-tracedraw', expect.objectContaining({ args: ['--mcp-window'] }))
    expect(await adapter.runScript('print(1)')).toBe('ok')
    expect(execute.mock.calls[0]?.[0]).toMatchObject({
      calls: [{ name: 'mcp__folio-tracedraw__run_script', arguments: '{"source":"print(1)"}' }],
    })
    adapter.dispose()
    expect(dispose).toHaveBeenCalledOnce()
  })

  it('guides the user in Chinese when the TraceDraw window agent toggle is disabled', async () => {
    const manager = {
      register: () => () => {},
      restart: async () => {},
      list: () => [
        {
          name: 'folio-tracedraw',
          status: {
            state: 'failed',
            lastError:
              'no TraceDraw window accepts agents: open TraceDraw and turn on Options > Global > General > Let AI agents on this computer edit the open drawing',
          },
        },
      ],
    }
    const adapter = createTraceDrawAdapter(manager, {
      execute: async () => ({ results: [{ result: { isError: false, value: { content: [] } } }] }),
    })
    await expect(adapter.connect('C:/TraceDraw/tracedraw.exe')).rejects.toThrow('选项 → 全局 → 常规')
    adapter.dispose()
  })

  it('does not report a rejected tool operation as inserted and unwraps MCP errors', async () => {
    const manager = {
      register: () => () => {},
      restart: async () => {},
      list: () => [{ name: 'folio-tracedraw', status: { state: 'connected' } }],
    }
    const adapter = createTraceDrawAdapter(manager, {
      execute: async () => ({ results: [{ result: { isError: true, error: { message: '没有图稿' } } }] }),
    })
    await expect(adapter.runScript('print(1)')).rejects.toThrow('没有图稿')
    adapter.dispose()

    const adapter2 = createTraceDrawAdapter(manager, {
      execute: async () => ({
        results: [{ result: { isError: false, value: { isError: true, content: [{ type: 'text', text: 'script failed' }] } } }],
      }),
    })
    await expect(adapter2.runScript('bad()')).rejects.toThrow('script failed')
    adapter2.dispose()
  })
})
