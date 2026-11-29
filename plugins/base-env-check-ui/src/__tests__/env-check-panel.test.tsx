// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  CaptionActionContribution,
  EnvItemStatus,
  EnvScanResult,
  FloatingPanelContribution,
} from '@folio/base-contract'
import { summarizeEnvScan } from '@folio/base-contract'
import { EnvCheckPanel } from '../EnvCheckPanel.js'
import { apply } from '../client.js'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function reply(data: unknown): Response {
  return new Response(JSON.stringify({ ok: true, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function status(overrides: Partial<EnvItemStatus> & Pick<EnvItemStatus, 'id' | 'name'>): EnvItemStatus {
  return {
    category: 'archive',
    description: '测试项',
    state: 'ok',
    installed: true,
    version: '1.0.0',
    minimumVersion: null,
    versionOk: true,
    binaryPath: null,
    source: 'system',
    detail: '来自 PATH',
    requirements: [],
    installKind: 'managed-download',
    installLabel: '一键下载安装',
    canAutoInstall: true,
    canImportLocal: true,
    homepage: null,
    custom: false,
    config: null,
    durationMs: 8,
    ...overrides,
  }
}

function makeScan(): EnvScanResult {
  const items: EnvItemStatus[] = [
    status({
      id: 'zpaqfranz',
      name: 'zpaqfranz',
      state: 'outdated',
      version: '65.10',
      minimumVersion: '65.11',
      versionOk: false,
      binaryPath: 'C:\\Tools\\zpaqfranz.exe',
      source: 'action',
      detail: '归档插件报告已安装',
      requirements: [{ pluginId: '@folio/feature-archive-host', label: '项目去重归档' }],
      homepage: 'https://github.com/fcorbelli/zpaqfranz/releases',
    }),
    status({
      id: 'ffmpeg',
      name: 'FFmpeg',
      category: 'media',
      state: 'missing',
      installed: false,
      version: null,
      minimumVersion: '4.0',
      versionOk: false,
      source: 'missing',
      detail: '未找到 ffmpeg.exe（已查 PATH 与常见安装位置）',
      requirements: [{ pluginId: '@folio/base-thumbs-host', label: '视频缩略图' }],
    }),
  ]
  return {
    scannedAt: 1_700_000_000_000,
    platform: 'win32',
    items,
    summary: summarizeEnvScan(items),
    settings: { mirrorPrefix: '', probeTimeoutMs: 4000, showOptional: true },
  }
}

function stubFetch(scan: EnvScanResult): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('envcheck.scan')) return reply(scan)
    if (url.endsWith('envcheck.custom.list')) return reply({ items: [] })
    if (url.endsWith('envcheck.install')) {
      return reply({
        itemId: 'zpaqfranz',
        kind: 'managed-download',
        task: {
          id: 'task-env',
          scope: 'envcheck',
          queue: 'env-install',
          title: '下载安装 zpaqfranz',
          status: 'running',
          progress: { current: 10, total: 100, message: '下载中 10%' },
          pausable: false,
          cancellable: true,
          createdAt: 1,
          startedAt: 1,
          updatedAt: 1,
          finishedAt: null,
          error: null,
        },
        message: '已开始下载 zpaqfranz',
      })
    }
    if (url.endsWith('envcheck.configure')) return reply(scan.items[0])
    if (url.endsWith('tasks.list')) return reply({ tasks: [] })
    return reply({})
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const panelProps = {
  panelId: 'envcheck.dependencies',
  maximized: false,
  close: () => {},
  toggleMaximize: () => {},
}

describe('注册', () => {
  it('注册悬浮面板与标题栏按钮，按钮开合同一个面板', () => {
    const toggleFloatingPanel = vi.fn()
    const registerFloatingPanel = vi.fn((_panel: FloatingPanelContribution) => vi.fn())
    const registerCaptionAction = vi.fn((_action: CaptionActionContribution) => vi.fn())
    apply({
      effect: (setup: () => void) => setup(),
      folioShell: { registerFloatingPanel, registerCaptionAction, toggleFloatingPanel },
    } as unknown as Context)

    const panel = registerFloatingPanel.mock.calls[0]?.[0]
    const action = registerCaptionAction.mock.calls[0]?.[0]
    expect(panel?.title).toBe('本地依赖检测')
    expect(panel?.id).toBe('envcheck.dependencies')
    expect(action).toBeTruthy()

    const Action = action!.Component
    render(<Action isOpen={false} />)
    fireEvent.click(screen.getByRole('button', { name: '本地依赖检测' }))
    expect(toggleFloatingPanel).toHaveBeenCalledWith('envcheck.dependencies')
  })
})

describe('面板', () => {
  it('渲染检测结论：版本对最低要求的判断、状态与受影响功能', async () => {
    stubFetch(makeScan())
    render(<EnvCheckPanel {...panelProps} />)

    await screen.findByText('zpaqfranz')
    expect(screen.getByText('FFmpeg')).toBeTruthy()
    expect(screen.getByText('v65.10（需 ≥ 65.11）')).toBeTruthy()
    expect(screen.getByText('项目去重归档')).toBeTruthy()
    expect(screen.getAllByText('未安装').length).toBeGreaterThan(0)
    expect(screen.getByText('已检查 2 项')).toBeTruthy()
  })

  it('版本过低时的按钮是一键升级，点击会调用安装动作并进入任务态', async () => {
    const fetchMock = stubFetch(makeScan())
    render(<EnvCheckPanel {...panelProps} />)
    await screen.findByText('zpaqfranz')

    const row = screen.getByText('zpaqfranz').closest('li')
    expect(row).toBeTruthy()
    fireEvent.click(within(row as HTMLElement).getByRole('button', { name: '一键升级' }))

    await waitFor(() => {
      const installCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('envcheck.install'))
      expect(installCall).toBeTruthy()
      expect(JSON.parse(String(installCall?.[1]?.body))).toEqual({ id: 'zpaqfranz' })
    })
    await screen.findByText(/已开始下载 zpaqfranz/)
  })

  it('配置按钮把字段转发给 envcheck.configure', async () => {
    const base = makeScan()
    const items = base.items.map((item, index) =>
      index === 0
        ? {
            ...item,
            config: {
              actionId: 'archive.settings.update',
              fields: [
                {
                  id: 'binaryPath',
                  label: '自定义 zpaqfranz.exe 路径',
                  actionField: 'customBinaryPath',
                  value: null,
                  placeholder: '留空则使用托管副本',
                  kind: 'text' as const,
                },
              ],
            },
          }
        : item,
    )
    const fetchMock = stubFetch({ ...base, items, summary: summarizeEnvScan(items) })
    render(<EnvCheckPanel {...panelProps} />)
    await screen.findByText('zpaqfranz')

    const row = screen.getByText('zpaqfranz').closest('li')
    expect(row).toBeTruthy()
    fireEvent.click(within(row as HTMLElement).getByRole('button', { name: '配置' }))

    await screen.findByText('zpaqfranz 配置')
    fireEvent.change(screen.getByPlaceholderText('留空则使用托管副本'), {
      target: { value: 'C:\\Tools\\zpaqfranz.exe' },
    })
    const dialog = screen.getByText('zpaqfranz 配置').closest('[role="dialog"]') as HTMLElement
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('envcheck.configure'))
      expect(call).toBeTruthy()
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({
        id: 'zpaqfranz',
        values: { binaryPath: 'C:\\Tools\\zpaqfranz.exe' },
      })
    })
  })

  it('「只看待处理」隐藏已经可用的项', async () => {
    const base = makeScan()
    const items: EnvItemStatus[] = [
      base.items[0]!,
      { ...base.items[1]!, state: 'ok', installed: true, version: '7.1.1' },
      status({ id: 'quicklook', name: 'QuickLook', category: 'system', state: 'ok' }),
    ]
    stubFetch({ ...base, items, summary: summarizeEnvScan(items) })
    render(<EnvCheckPanel {...panelProps} />)

    await screen.findByText('QuickLook')
    fireEvent.click(screen.getByRole('checkbox', { name: '只看待处理' }))
    await waitFor(() => {
      expect(screen.queryByText('QuickLook')).toBeNull()
    })
    expect(screen.getByText('zpaqfranz')).toBeTruthy()
  })
})
