// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const state = vi.hoisted(() => ({
  calls: [] as Array<{ id: string; input: Record<string, unknown> }>,
  status: null as unknown,
}))

vi.mock('@folio/base-contract/rpc', () => ({
  rpcCall: vi.fn(async (id: string, input: Record<string, unknown>) => {
    state.calls.push({ id, input })
    if (id === 'search.status') return state.status
    if (id === 'search.query') {
      return {
        provider: 'everything-es',
        query: input.query,
        tookMs: 12,
        total: 1,
        items: [
          {
            path: 'C:\\art\\hero.png',
            name: 'hero.png',
            isDirectory: false,
            sizeBytes: 2048,
            modifiedAt: Date.parse('2024-07-20T15:40:01'),
            category: 'image',
          },
        ],
      }
    }
    return { revealed: true }
  }),
}))

import { SearchView, searchWorkspace } from '../client.js'

const READY_STATUS = {
  platform: 'win32',
  activeProvider: 'everything-es',
  providers: [
    { id: 'everything-http', available: false, detail: '未配置 HTTP 地址' },
    { id: 'everything-es', available: true, detail: 'es.exe 1.1.1.40' },
  ],
  settings: { esPath: '', httpBaseUrl: '', prefer: 'auto', limit: 200 },
}

const DOWN_STATUS = {
  platform: 'win32',
  activeProvider: null,
  providers: [
    { id: 'everything-http', available: false, detail: '连不上' },
    { id: 'everything-es', available: false, detail: '未找到 es.exe' },
  ],
  settings: { esPath: '', httpBaseUrl: 'http://127.0.0.1/', prefer: 'auto', limit: 200 },
}

beforeEach(() => {
  state.calls.length = 0
  state.status = READY_STATUS
})

afterEach(() => {
  cleanup()
})

describe('@folio/workspace-search-ui', () => {
  it('注册成形态 B 工作区，标题与顺序可预期', () => {
    expect(searchWorkspace).toMatchObject({ id: 'search', title: '全盘搜索', order: 7 })
    expect(typeof searchWorkspace.MainView).toBe('function')
  })

  it('输入关键词后按防抖查询，并渲染命中行与通道信息', async () => {
    render(<SearchView />)

    const input = screen.getByPlaceholderText(/输入文件名关键词/)
    fireEvent.change(input, { target: { value: 'hero' } })

    await waitFor(() => expect(screen.getByText('hero.png')).toBeTruthy(), { timeout: 3000 })

    expect(screen.getByText('C:\\art')).toBeTruthy()
    expect(screen.getByText('通道：es.exe')).toBeTruthy()
    expect(screen.getByText('命中 1')).toBeTruthy()

    const queryCalls = state.calls.filter(call => call.id === 'search.query')
    expect(queryCalls).toHaveLength(1)
    expect(queryCalls[0]?.input).toMatchObject({ query: 'hero', kind: 'all' })
  })

  it('连续输入只发最后一次查询', async () => {
    render(<SearchView />)
    const input = screen.getByPlaceholderText(/输入文件名关键词/)

    fireEvent.change(input, { target: { value: 'h' } })
    fireEvent.change(input, { target: { value: 'he' } })
    fireEvent.change(input, { target: { value: 'hero' } })

    await waitFor(() => expect(screen.getByText('hero.png')).toBeTruthy(), { timeout: 3000 })
    const queryCalls = state.calls.filter(call => call.id === 'search.query')
    expect(queryCalls).toHaveLength(1)
    expect(queryCalls[0]?.input).toMatchObject({ query: 'hero' })
  })

  it('两个通道都不可用时给出安装引导而不是空列表', async () => {
    state.status = DOWN_STATUS
    render(<SearchView />)

    await waitFor(() => expect(screen.getByText('没有检测到可用的 Everything 通道')).toBeTruthy())
    expect(screen.getByText('通道：未就绪')).toBeTruthy()
  })
})
