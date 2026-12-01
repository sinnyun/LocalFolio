import { describe, expect, it, vi } from 'vitest'
import type {
  AnyActionDef,
  FolioFsService,
  FolioNativeService,
  FolioRuntimeService,
  FolioStorageService,
  SearchProviderStatus,
  SearchSettings,
} from '@folio/base-contract'
import {
  buildEsArgs,
  buildHttpUrl,
  createDefaultSearchSettings,
  detectProviders,
  esPathCandidates,
  parseEsJson,
  parseHttpPayload,
  parseHttpTotal,
  registerFeatureSearchHost,
} from '../host.js'
import { pickActiveProvider, providerOrder } from '../providers/index.js'
import type { EsRunner } from '../providers/es.js'
import type { FetchLike } from '../providers/http.js'

const ES_JSON = `[{"filename":"C:\\\\art\\\\hero.png","size":2048,"date_modified":"2024-07-20T15:40:01"},
{"filename":"C:\\\\art\\\\refs\\\\"}]`

function esRunner(stdoutByArg: (args: readonly string[]) => string): EsRunner {
  return async (_path, args) => ({
    stdout: stdoutByArg(args),
    stderr: '',
    code: 0,
  })
}

function jsonFetch(body: unknown): FetchLike {
  return async () => ({ ok: true, status: 200, text: async () => JSON.stringify(body) })
}

function createHarness(options: {
  runner?: EsRunner
  fetchImpl?: FetchLike
  now?: () => number
} = {}) {
  const actions = new Map<string, AnyActionDef>()
  const invalidations: string[] = []
  const runtime = {
    registerAction: (def: AnyActionDef) => {
      actions.set(def.id, def)
      return () => actions.delete(def.id)
    },
    events: {
      emitInvalidate: (scope: string) => {
        invalidations.push(scope)
      },
      emitEvent: () => {},
      subscriberCount: () => 0,
    },
  }

  let state: SearchSettings = createDefaultSearchSettings()
  const store = {
    filePath: 'mem://settings.json',
    schemaVersion: 1,
    read: async () => state,
    readEnvelope: async () => ({
      data: state,
      schemaVersion: 1,
      readOnly: false,
      migratedFrom: null,
    }),
    write: async (next: SearchSettings) => {
      state = next
      return next
    },
    update: async (updater: (current: SearchSettings) => SearchSettings) => {
      state = updater(state)
      return state
    },
  }

  const storage = {
    forPlugin: () => ({ jsonStore: () => store }),
  } as unknown as FolioStorageService
  const native = { revealPath: vi.fn(async () => {}) } as unknown as FolioNativeService
  const fsService = {
    classifyFile: (filePath: string) => ({
      category: filePath.toLowerCase().endsWith('.png') ? 'image' : 'document',
    }),
  } as unknown as FolioFsService

  registerFeatureSearchHost({
    runtime: runtime as unknown as FolioRuntimeService,
    storage,
    fs: fsService,
    native,
    deps: {
      runner: options.runner,
      fetchImpl: options.fetchImpl,
      exists: () => true,
      env: {},
    },
    ...(options.now ? { now: options.now } : {}),
  })

  const call = async (id: string, input: unknown): Promise<unknown> => {
    const def = actions.get(id)
    if (!def) throw new Error(`action not registered: ${id}`)
    return def.run(def.parseInput(input), {
      runtime: runtime as unknown as FolioRuntimeService,
      source: 'rpc',
    })
  }

  return { actions, call, store, native, invalidations, getState: () => state }
}

describe('es.exe 通道', () => {
  it('把 JSON 行拼成数组后解析，并用尾部反斜杠判定目录', () => {
    const hits = parseEsJson(ES_JSON)
    expect(hits).toHaveLength(2)
    expect(hits[0]).toMatchObject({
      path: 'C:\\art\\hero.png',
      name: 'hero.png',
      isDirectory: false,
      sizeBytes: 2048,
      modifiedAt: Date.parse('2024-07-20T15:40:01'),
    })
    expect(hits[1]).toMatchObject({
      path: 'C:\\art\\refs',
      name: 'refs',
      isDirectory: true,
    })
  })

  it('空输出与坏 JSON 都退化成空结果', () => {
    expect(parseEsJson('')).toEqual([])
    expect(parseEsJson('not json at all')).toEqual([])
    expect(parseEsJson('[{"filename":""}]')).toEqual([])
  })

  it('开关顺序：查询词永远在最后，类型与范围走官方开关', () => {
    const args = buildEsArgs({ query: 'hero', limit: 50, kind: 'folders', scopePath: 'D:\\art' })
    expect(args.slice(0, 4)).toEqual(['-json', '-n', '50', '-filename'])
    expect(args).toContain('/ad')
    expect(args.slice(-3)).toEqual(['-path', 'D:\\art', 'hero'])
  })

  it('候选路径去重，显式配置排在最前', () => {
    const deps = {
      runner: esRunner(() => ''),
      fetchImpl: jsonFetch({}),
      exists: () => false,
      env: { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' },
    }
    const candidates = esPathCandidates({ ...createDefaultSearchSettings(), esPath: 'D:\\tools\\es.exe' }, deps)
    expect(candidates[0]).toBe('D:\\tools\\es.exe')
    expect(candidates).toContain('es.exe')
    // exists=false 时，明确不存在的绝对路径被剪掉
    expect(candidates).not.toContain('C:\\Program Files\\Everything\\es.exe')
  })
})

describe('Everything HTTP 通道', () => {
  it('拼出带 count/path/size/date 列的查询串', () => {
    const url = new URL(buildHttpUrl('http://127.0.0.1:8080/', { query: 'hero 草稿', limit: 40 }))
    expect(url.searchParams.get('search')).toBe('hero 草稿')
    expect(url.searchParams.get('json')).toBe('1')
    expect(url.searchParams.get('count')).toBe('40')
    expect(url.searchParams.get('path_column')).toBe('1')
    expect(url.searchParams.get('size_column')).toBe('1')
    expect(url.searchParams.get('date_modified_column')).toBe('1')
  })

  it('把父目录 + 文件名拼回完整路径，并把 FILETIME 换成毫秒', () => {
    const hits = parseHttpPayload(
      JSON.stringify({
        totalResults: 7,
        results: [
          {
            type: 'file',
            name: 'hero.png',
            path: 'C:\\art',
            size: '2048',
            date_modified: '133659348015920703',
          },
          { type: 'folder', name: 'refs', path: 'C:\\art' },
        ],
      }),
    )
    expect(parseHttpTotal(JSON.stringify({ totalResults: 7 }))).toBe(7)
    expect(hits[0]).toMatchObject({
      path: 'C:\\art\\hero.png',
      name: 'hero.png',
      isDirectory: false,
      sizeBytes: 2048,
    })
    expect(hits[0]?.modifiedAt).toBe(133659348015920703 / 10_000 - 11_644_473_600_000)
    expect(hits[1]).toMatchObject({ path: 'C:\\art\\refs', isDirectory: true, sizeBytes: null })
  })
})

describe('通道选择与降级', () => {
  it('auto 在未配置 HTTP 地址时只走 es.exe', () => {
    const settings = { ...createDefaultSearchSettings(), httpBaseUrl: '' }
    expect(providerOrder(settings)).toEqual(['everything-es'])
  })

  it('探测结果优先 HTTP；两者都不可用时 activeProvider 为 null', () => {
    const settings = createDefaultSearchSettings()
    const both = [
      { id: 'everything-http', available: true, detail: 'http://127.0.0.1' },
      { id: 'everything-es', available: true, detail: 'es.exe 1.1.1.40' },
    ] satisfies SearchProviderStatus[]
    expect(pickActiveProvider(settings, both)).toBe('everything-http')

    const none = [
      { id: 'everything-http', available: false, detail: '连不上' },
      { id: 'everything-es', available: false, detail: '未找到 es.exe' },
    ] satisfies SearchProviderStatus[]
    expect(pickActiveProvider(settings, none)).toBeNull()
  })
})

describe('search.* 动作', () => {
  it('es.exe 命中时补齐分类，并把总数等同条数', async () => {
    const harness = createHarness({
      runner: esRunner(args => (args[0] === '-version' ? '1.1.1.40' : ES_JSON)),
      fetchImpl: jsonFetch({}),
    })
    await harness.call('search.settings.update', { httpBaseUrl: '' })

    const result = (await harness.call('search.query', { query: 'hero' })) as {
      provider: string
      total: number
      items: Array<{ category: string; path: string; isDirectory: boolean }>
    }
    expect(result.provider).toBe('everything-es')
    expect(result.total).toBe(2)
    expect(result.items[0]).toMatchObject({ category: 'image', isDirectory: false })
    expect(result.items[1]).toMatchObject({ category: 'folder', isDirectory: true })
  })

  it('HTTP 查询失败后自动降级到 es.exe，并在冷却期内不再请求 HTTP', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('ECONNREFUSED')
    })
    const harness = createHarness({
      runner: esRunner(args => (args[0] === '-version' ? '1.1.1.40' : ES_JSON)),
      fetchImpl: fetchImpl as unknown as FetchLike,
    })

    const first = (await harness.call('search.query', { query: 'hero' })) as { provider: string }
    expect(first.provider).toBe('everything-es')
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    const second = (await harness.call('search.query', { query: 'hero2' })) as { provider: string }
    expect(second.provider).toBe('everything-es')
    // 冷却期内不再白等一次超时
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('两个通道都失败时抛 search_unavailable/search_failed 而不是静默空结果', async () => {
    const harness = createHarness({
      runner: async () => {
        throw Object.assign(new Error('spawn es.exe ENOENT'), { code: 'ENOENT' })
      },
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED')
      },
    })
    await expect(harness.call('search.query', { query: 'hero' })).rejects.toMatchObject({
      code: 'search_failed',
    })
  })

  it('status 汇总两个通道并给出当前激活项', async () => {
    const harness = createHarness({
      runner: esRunner(args => (args[0] === '-version' ? '1.1.1.40' : '[]')),
      fetchImpl: jsonFetch({ totalResults: 0, results: [] }),
    })
    const status = (await harness.call('search.status', {})) as {
      activeProvider: string | null
      providers: Array<{ id: string; available: boolean; detail: string }>
    }
    expect(status.activeProvider).toBe('everything-http')
    expect(status.providers).toEqual([
      { id: 'everything-http', available: true, detail: 'http://127.0.0.1' },
      { id: 'everything-es', available: true, detail: 'es.exe 1.1.1.40' },
    ])
  })

  it('设置写入会落库并广播 search 失效事件', async () => {
    const harness = createHarness({ runner: esRunner(() => ''), fetchImpl: jsonFetch({}) })
    await harness.call('search.settings.update', { limit: 42, prefer: 'everything-es' })
    expect(harness.getState()).toMatchObject({ limit: 42, prefer: 'everything-es' })
    expect(harness.invalidations).toContain('search')
  })

  it('定位动作交给基础桌面能力', async () => {
    const harness = createHarness({ runner: esRunner(() => ''), fetchImpl: jsonFetch({}) })
    await harness.call('search.reveal', { path: 'C:\\art\\hero.png' })
    expect(harness.native.revealPath).toHaveBeenCalledWith('C:\\art\\hero.png')
  })
})
