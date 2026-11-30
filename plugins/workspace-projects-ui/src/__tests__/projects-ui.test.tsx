// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { dispatchFolioInvalidate, dispatchFolioTopic } from '@folio/base-contract/rpc'
import {
  createFallbackMenuStore,
  createFolioInteractionsService,
} from '../../../bridge-dsh-interactions-ui/src/client.js'
import { buildProjectFileGroups, sortProjectFiles } from '../format.js'
import type {
  ProjectDetailResult,
  ProjectFileEntry,
  ProjectFolderGroup,
  TaskSnapshot,
} from '../types.js'
import {
  fetchSpy,
  installProjectsHarness,
  multiLibraryIndex,
  renderProjects,
  sampleDetail,
  sampleIndex,
  teardownProjectsHarness,
} from './helpers/projects-harness.js'

describe('project file grouping helpers', () => {
  const files: ProjectFileEntry[] = [
    {
      relPath: 'renders/hero.jpg',
      folderRelPath: 'renders',
      name: 'hero.jpg',
      ext: '.jpg',
      category: 'image',
      mime: 'image/jpeg',
      thumbSupported: true,
      size: 2048,
      mtimeMs: 1700000000000,
      fingerprint: '2048:1',
      thumbKey: 'hero',
    },
    {
      relPath: 'renders/brief.pdf',
      folderRelPath: 'renders',
      name: 'brief.pdf',
      ext: '.pdf',
      category: 'document',
      mime: 'application/pdf',
      thumbSupported: true,
      size: 1024,
      mtimeMs: 1600000000000,
      fingerprint: '1024:1',
      thumbKey: 'brief',
    },
    {
      relPath: 'notes/readme.md',
      folderRelPath: 'notes',
      name: 'readme.md',
      ext: '.md',
      category: 'document',
      mime: 'text/markdown',
      thumbSupported: false,
      size: 512,
      mtimeMs: 1500000000000,
      fingerprint: '512:1',
      thumbKey: 'readme',
    },
  ]
  const groups: ProjectFolderGroup[] = [
    {
      relPath: 'renders',
      name: 'renders',
      depth: 1,
      fileCount: 2,
      totalBytes: 3072,
      files: files.slice(0, 2),
    },
    {
      relPath: 'notes',
      name: 'notes',
      depth: 1,
      fileCount: 1,
      totalBytes: 512,
      files: files.slice(2),
    },
  ]

  it('groups by folder, type, name, and none while filtering and sorting', () => {
    expect(
      buildProjectFileGroups(groups, {
        groupBy: 'folder',
        query: '',
        categoryFilter: 'all',
        sortKey: 'name',
        sortDir: 'asc',
      }).map(group => group.relPath),
    ).toEqual(['renders', 'notes'])

    expect(
      buildProjectFileGroups(groups, {
        groupBy: 'type',
        query: '',
        categoryFilter: 'all',
        sortKey: 'size',
        sortDir: 'desc',
      }).map(group => group.name),
    ).toEqual(['图片', '文档'])

    const byName = buildProjectFileGroups(groups, {
      groupBy: 'name',
      query: '',
      categoryFilter: 'all',
      sortKey: 'name',
      sortDir: 'asc',
    })
    expect(byName.map(group => group.name)).toEqual(['B', 'H', 'R'])

    const none = buildProjectFileGroups(groups, {
      groupBy: 'none',
      query: '',
      categoryFilter: 'all',
      sortKey: 'name',
      sortDir: 'asc',
    })
    expect(none).toHaveLength(1)
    expect(none[0]!.files.map(file => file.name)).toEqual(['brief.pdf', 'hero.jpg', 'readme.md'])

    const filtered = buildProjectFileGroups(groups, {
      groupBy: 'folder',
      query: 'pdf',
      categoryFilter: 'all',
      sortKey: 'name',
      sortDir: 'asc',
    })
    expect(filtered).toHaveLength(1)
    expect(filtered[0]!.files.map(file => file.name)).toEqual(['brief.pdf'])

    const images = buildProjectFileGroups(groups, {
      groupBy: 'none',
      query: '',
      categoryFilter: 'image',
      sortKey: 'name',
      sortDir: 'asc',
    })
    expect(images[0]!.files.map(file => file.name)).toEqual(['hero.jpg'])
  })

  it('sorts project files by key and direction with a natural name tiebreak', () => {
    expect(sortProjectFiles(files, 'size', 'asc').map(file => file.name)).toEqual([
      'readme.md',
      'brief.pdf',
      'hero.jpg',
    ])
    expect(sortProjectFiles(files, 'mtime', 'desc').map(file => file.name)).toEqual([
      'hero.jpg',
      'brief.pdf',
      'readme.md',
    ])
    expect(sortProjectFiles(files, 'name', 'desc').map(file => file.name)).toEqual([
      'readme.md',
      'hero.jpg',
      'brief.pdf',
    ])
  })
})

describe('@folio/workspace-projects-ui', () => {
  beforeEach(installProjectsHarness)
  afterEach(teardownProjectsHarness)

  it('navigates from project cards into a project and back, and keeps the detail surfaces working', async () => {
    const { container } = renderProjects()

    // The default surface is the card overview with the library list on the left.
    await waitFor(() => {
      expect(container.querySelector('[data-lf-project-card="prj_1"]')).toBeTruthy()
    })
    expect(container.querySelector('[data-lf-projects-overview-sidebar]')).toBeTruthy()

    fireEvent.click(container.querySelector('[data-lf-project-card="prj_1"]') as HTMLButtonElement)

    await waitFor(() => {
      expect(screen.getByText('hero.jpg')).toBeTruthy()
      expect(screen.getByText('brief.pdf')).toBeTruthy()
      expect(container.querySelector('[data-lf-projects-sidebar]')).toBeTruthy()
    })

    // Unified collection view: the same four view modes as the file browser
    fireEvent.click(screen.getByRole('button', { name: '瀑布视图' }))
    expect(container.querySelector('[data-lf-projects-waterfall]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '等高视图' }))
    expect(container.querySelector('[data-lf-projects-equal]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '列表视图' }))
    expect(container.querySelector('[data-lf-projects-list]')).toBeTruthy()
    expect(container.querySelector('[data-lf-projects-list-header]')).toBeTruthy()
    expect(screen.getByText('hero.jpg')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '网格视图' }))
    expect(container.querySelector('[data-lf-projects-grid]')).toBeTruthy()

    // Change banner is visible and sync button triggers projects.sync
    const syncBtn = screen.getByRole('button', { name: '立即增量更新' })
    fireEvent.click(syncBtn)
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('projects.sync'),
        expect.anything(),
      )
    })

    // Live SSE task topic expands progress & pause button in bottom status bar
    act(() => {
      dispatchFolioTopic({
        topic: 'tasks:projects',
        ts: Date.now(),
        payload: {
          id: 'task_scan_1',
          scope: 'projects',
          queue: 'projects-scan',
          title: '导入项目库：2026 归档库',
          status: 'running',
          progress: { current: 1, total: 2, message: '扫描 (1/2)：Brand Campaign' },
          pausable: true,
          cancellable: true,
          createdAt: 1,
          startedAt: 1,
          updatedAt: 2,
          finishedAt: null,
          error: null,
        } satisfies TaskSnapshot,
      })
    })

    await waitFor(() => {
      expect(screen.getByText('50%')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: '暂停' }))
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('tasks.pause'),
        expect.anything(),
      )
    })

    // AI extraction panel shows model badge and triggers projects.ai.extract
    await waitFor(() => {
      expect(screen.getByText('deepseek-v4-flash')).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: 'AI 提取当前项目' }))
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('projects.ai.extract'),
        expect.anything(),
      )
    })

    // Open AI Input/Output inspection modal and check both input prompt and output raw/parsed data
    fireEvent.click(screen.getByRole('button', { name: '查看输入/返回' }))
    await waitFor(() => {
      expect(screen.getByText(/项目名称: Brand Campaign/)).toBeTruthy()
    })
    const outputTab = screen.getByRole('tab', { name: /AI 返回的信息/ })
    fireEvent.mouseDown(outputTab)
    fireEvent.click(outputTab)
    await waitFor(() => {
      expect(screen.getAllByText(/AI 提取的主视觉项目摘要/).length).toBeGreaterThanOrEqual(2)
    })
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })

    // Toggle batch management mode, select all, and trigger batch AI extract
    fireEvent.click(screen.getByTitle('多选批量管理'))
    fireEvent.click(screen.getByRole('button', { name: '全选' }))
    expect(screen.getByText('已选 1 个项目')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'AI 提取' }))
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('projects.ai.extractBatch'),
        expect.anything(),
      )
    })

    // Both the sidebar and the center toolbar can return to the project cards.
    fireEvent.click(screen.getAllByRole('button', { name: '返回项目卡片' })[0]!)
    await waitFor(() => {
      expect(container.querySelector('[data-lf-project-card="prj_1"]')).toBeTruthy()
      expect(container.querySelector('[data-lf-projects-overview-sidebar]')).toBeTruthy()
    })
    expect(screen.queryByText('hero.jpg')).toBeNull()
  })

  it('drags the project original file, not the thumbnail, out of a file card', async () => {
    const startMock = vi.fn(() => false)
    const prepareMock = vi.fn(async () => ({ start: startMock, release: vi.fn() }))
    const interactions = createFolioInteractionsService({
      resolveContextMenus: () => undefined,
      resolveFileDrag: () => ({
        actions: { prepare: prepareMock, reportFailure: vi.fn() },
        read: () => undefined,
      }),
      resolveFileActions: () => undefined,
      fallbackMenu: createFallbackMenuStore(),
    })

    const { container } = renderProjects({
      left: false,
      inspector: false,
      status: false,
      getInteractions: () => interactions,
    })

    await waitFor(() => {
      expect(container.querySelector('[data-lf-project-card="prj_1"]')).toBeTruthy()
    })
    fireEvent.click(container.querySelector('[data-lf-project-card="prj_1"]') as HTMLButtonElement)

    const card = await waitFor(() => {
      const el = container.querySelector('[data-lf-project-card="renders/hero.jpg"]')
      expect(el).not.toBeNull()
      return el as HTMLButtonElement
    })
    expect(card.getAttribute('draggable')).toBe('true')

    fireEvent.pointerDown(card)
    await waitFor(() => {
      expect(prepareMock).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'url',
          // 原始文件走任意类型都能下载的 /lf/files/download，而不是缩略图路由。
          url: '/lf/files/download?path=D%3A%5CArchives%5C2026%5CBrand+Campaign%5Crenders%5Chero.jpg&v=1700000000000',
          name: 'hero.jpg',
          mediaType: 'image/jpeg',
        }),
        expect.any(AbortSignal),
      )
    })

    // 归档内条目靠 files.project.materialize 补磁盘路径，补不上也不影响拖出原件。
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('files.project.materialize'),
        expect.anything(),
      )
    })
  })

  it('edits the AI system prompt and extra requirements from the inspector entry', async () => {
    const { container } = renderProjects()

    await waitFor(() => {
      expect(container.querySelector('[data-lf-project-card="prj_1"]')).toBeTruthy()
    })
    fireEvent.click(container.querySelector('[data-lf-project-card="prj_1"]') as HTMLButtonElement)

    fireEvent.click(await screen.findByRole('button', { name: '编辑 AI 提示词' }))

    const systemArea = (await screen.findByLabelText('系统指令')) as HTMLTextAreaElement
    expect(systemArea.value).toBe('System prompt rules')
    fireEvent.change(systemArea, { target: { value: '自定义系统指令：只输出 JSON' } })

    const extraArea = screen.getByLabelText('附加要求（追加在项目采样内容之后）') as HTMLTextAreaElement
    fireEvent.change(extraArea, { target: { value: '摘要不超过 30 字' } })

    fireEvent.click(screen.getByRole('button', { name: '保存提示词' }))

    await waitFor(() => {
      const updateCall = fetchSpy.mock.calls.find(([url]) =>
        String(url).includes('projects.ai.prompts.update'),
      )
      expect(updateCall).toBeTruthy()
      expect(JSON.parse(String((updateCall?.[1] as RequestInit | undefined)?.body))).toMatchObject({
        systemPrompt: '自定义系统指令：只输出 JSON',
        userPromptExtra: '摘要不超过 30 字',
      })
    })

    await waitFor(() => {
      expect(document.querySelector('[data-lf-ai-prompt-saved]')).toBeTruthy()
      expect(document.querySelector('[data-lf-ai-prompt-system]')).toBeNull()
    })

    // 「恢复默认」后保存按空串提交，Host 侧回落到内置系统指令
    fireEvent.click(screen.getByRole('button', { name: '编辑提示词' }))
    fireEvent.click(await screen.findByRole('button', { name: '恢复默认' }))
    fireEvent.click(screen.getByRole('button', { name: '保存提示词' }))

    await waitFor(() => {
      const calls = fetchSpy.mock.calls.filter(([url]) =>
        String(url).includes('projects.ai.prompts.update'),
      )
      const lastBody = JSON.parse(
        String((calls.at(-1)?.[1] as RequestInit | undefined)?.body),
      ) as { systemPrompt?: string }
      expect(calls.length).toBeGreaterThanOrEqual(2)
      expect(lastBody.systemPrompt).toBe('')
    })

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  })

  it('scopes project cards by library and preserves the scope after returning from a project', async () => {
    fetchSpy.mockImplementation(async (url: string) => {
      const action = decodeURIComponent(String(url).split('/lf/rpc/')[1] ?? '')
      if (action === 'projects.libraries.list') {
        return new Response(JSON.stringify({ ok: true, data: multiLibraryIndex }), {
          status: 200,
        })
      }
      if (action === 'projects.detail.get') {
        return new Response(JSON.stringify({ ok: true, data: sampleDetail }), { status: 200 })
      }
      if (action === 'projects.ai.status') {
        return new Response(
          JSON.stringify({ ok: true, data: { available: false, defaultRoute: null, models: [] } }),
          { status: 200 },
        )
      }
      if (action === 'tasks.list') {
        return new Response(JSON.stringify({ ok: true, data: { tasks: [] } }), { status: 200 })
      }
      return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 })
    })

    const { container } = renderProjects({ inspector: false, status: false })

    await waitFor(() => {
      expect(container.querySelector('[data-lf-project-card="prj_1"]')).toBeTruthy()
      expect(container.querySelector('[data-lf-project-card="prj_2"]')).toBeTruthy()
    })

    fireEvent.click(container.querySelector('[data-lf-project-library="lib_1"]') as HTMLButtonElement)
    await waitFor(() => {
      expect(container.querySelector('[data-lf-project-card="prj_1"]')).toBeTruthy()
      expect(container.querySelector('[data-lf-project-card="prj_2"]')).toBeNull()
    })

    fireEvent.click(container.querySelector('[data-lf-project-card="prj_1"]') as HTMLButtonElement)
    await waitFor(() => {
      expect(screen.getByText('hero.jpg')).toBeTruthy()
    })

    fireEvent.click(screen.getAllByRole('button', { name: '返回项目卡片' })[0]!)
    await waitFor(() => {
      expect(container.querySelector('[data-lf-project-card="prj_1"]')).toBeTruthy()
    })
    expect(container.querySelector('[data-lf-project-card="prj_2"]')).toBeNull()

    fireEvent.click(
      container.querySelector('[data-lf-project-library="__all__"]') as HTMLButtonElement,
    )
    await waitFor(() => {
      expect(container.querySelector('[data-lf-project-card="prj_2"]')).toBeTruthy()
    })
  })

  it('attaches scroll listener after late mount and renders items below the initial viewport on scroll', async () => {
    const manyFiles = Array.from({ length: 60 }, (_, idx) => ({
      relPath: `renders/item-${String(idx + 1).padStart(2, '0')}.jpg`,
      folderRelPath: 'renders',
      name: `item-${String(idx + 1).padStart(2, '0')}.jpg`,
      ext: '.jpg',
      category: 'image' as const,
      mime: 'image/jpeg',
      thumbSupported: true,
      size: 1024,
      mtimeMs: 1700000000000,
      fingerprint: `1024:${idx}`,
      thumbKey: `tk_${idx}`,
    }))

    const largeDetail: ProjectDetailResult = {
      summary: { ...sampleDetail.summary, fileCount: 60 },
      manifest: {
        ...sampleDetail.manifest,
        stats: { fileCount: 60, folderCount: 1, totalBytes: 61440, categories: { image: 60 } },
        groups: [
          {
            relPath: 'renders',
            name: 'renders',
            depth: 1,
            fileCount: 60,
            totalBytes: 61440,
            files: manyFiles,
          },
        ],
      },
    }

    fetchSpy.mockImplementation(async (url: string) => {
      const action = decodeURIComponent(String(url).split('/lf/rpc/')[1] ?? '')
      if (action === 'projects.libraries.list') {
        return new Response(JSON.stringify({ ok: true, data: sampleIndex }), { status: 200 })
      }
      if (action === 'projects.detail.get') {
        return new Response(JSON.stringify({ ok: true, data: largeDetail }), { status: 200 })
      }
      if (action === 'tasks.list') {
        return new Response(JSON.stringify({ ok: true, data: { tasks: [] } }), { status: 200 })
      }
      if (action === 'projects.ai.status') {
        return new Response(
          JSON.stringify({ ok: true, data: { available: false, defaultRoute: null, models: [] } }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 })
    })

    const { container } = renderProjects({ left: false, inspector: false, status: false })

    await waitFor(() => {
      expect(container.querySelector('[data-lf-project-card="prj_1"]')).toBeTruthy()
    })
    fireEvent.click(container.querySelector('[data-lf-project-card="prj_1"]') as HTMLButtonElement)

    await waitFor(() => {
      expect(screen.getByText('item-01.jpg')).toBeTruthy()
    })
    // Item 60 is far below initial viewport + overscan
    expect(screen.queryByText('item-60.jpg')).toBeNull()

    const scroller = container.querySelector('[data-lf-projects-scroll-container]') as HTMLDivElement
    expect(scroller).toBeTruthy()

    act(() => {
      scroller.scrollTop = 2400
      fireEvent.scroll(scroller)
    })

    await waitFor(() => {
      expect(screen.getByText('item-60.jpg')).toBeTruthy()
    })
  })

  it('refreshes only targeted project summaries and changed file thumbnails without full list reload', async () => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        private readonly cb: IntersectionObserverCallback
        constructor(cb: IntersectionObserverCallback) {
          this.cb = cb
        }
        observe(target: Element): void {
          this.cb([{ isIntersecting: true, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
        }
        unobserve(): void {}
        disconnect(): void {}
        takeRecords(): IntersectionObserverEntry[] {
          return []
        }
        readonly root = null
        readonly rootMargin = ''
        readonly thresholds = []
      },
    )

    const updatedSecondSummary = {
      ...multiLibraryIndex.projects[1]!,
      fileCount: 99,
      hasChanges: true,
      changeSummary: { added: 3, modified: 0, removed: 0 },
    }
    let listCalls = 0
    let projectGetCalls = 0
    let detailCalls = 0

    fetchSpy.mockImplementation(async (url: string, init?: RequestInit) => {
      const action = decodeURIComponent(String(url).split('/lf/rpc/')[1] ?? '')
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      if (action === 'projects.libraries.list') {
        listCalls += 1
        return new Response(JSON.stringify({ ok: true, data: multiLibraryIndex }), { status: 200 })
      }
      if (action === 'projects.project.get') {
        projectGetCalls += 1
        return new Response(
          JSON.stringify({
            ok: true,
            data: { summary: body.projectId === 'prj_2' ? updatedSecondSummary : null },
          }),
          { status: 200 },
        )
      }
      if (action === 'projects.detail.get') {
        detailCalls += 1
        return new Response(JSON.stringify({ ok: true, data: sampleDetail }), { status: 200 })
      }
      if (action === 'projects.ai.status') {
        return new Response(
          JSON.stringify({ ok: true, data: { available: false, defaultRoute: null, models: [] } }),
          { status: 200 },
        )
      }
      if (action === 'tasks.list') {
        return new Response(JSON.stringify({ ok: true, data: { tasks: [] } }), { status: 200 })
      }
      return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 })
    })

    const { container } = renderProjects({ inspector: false })

    await waitFor(() => {
      expect(container.querySelector('[data-lf-project-card="prj_2"]')).toBeTruthy()
    })
    expect(listCalls).toBe(1)

    // 1. Targeted project invalidate fetches ONLY projects.project.get (never projects.libraries.list)
    act(() => {
      dispatchFolioInvalidate({ scope: 'projects', target: 'prj_2', ts: Date.now() })
    })
    await waitFor(() => {
      expect(projectGetCalls).toBe(1)
      expect(container.querySelector('[data-lf-project-card="prj_2"]')?.textContent).toContain('99 项')
    })
    expect(listCalls).toBe(1)

    // 2. Enter prj_1 and dispatch per-file thumbs:updated for hero.jpg only
    fireEvent.click(container.querySelector('[data-lf-project-card="prj_1"]') as HTMLButtonElement)
    await waitFor(() => {
      expect(container.querySelector('[data-lf-project-card="renders/hero.jpg"]')).toBeTruthy()
      expect(container.querySelector('[data-lf-project-card="renders/brief.pdf"]')).toBeTruthy()
    })
    const initialDetailCalls = detailCalls

    const briefImgBefore = container.querySelector(
      '[data-lf-project-card="renders/brief.pdf"] img',
    ) as HTMLImageElement | null
    const briefSrcBefore = briefImgBefore?.getAttribute('src') ?? ''
    expect(briefSrcBefore).not.toContain('rev=')

    act(() => {
      dispatchFolioTopic({
        topic: 'thumbs:updated',
        ts: Date.now(),
        payload: { projectId: 'prj_1', relPaths: ['renders/hero.jpg'] },
      })
    })

    await waitFor(() => {
      const heroImgAfter = container.querySelector(
        '[data-lf-project-card="renders/hero.jpg"] img',
      ) as HTMLImageElement | null
      expect(heroImgAfter?.getAttribute('src')).toContain('rev=')
    })
    const briefImgAfter = container.querySelector(
      '[data-lf-project-card="renders/brief.pdf"] img',
    ) as HTMLImageElement | null
    expect(briefImgAfter?.getAttribute('src')).toBe(briefSrcBefore)
    expect(listCalls).toBe(1)
    expect(detailCalls).toBe(initialDetailCalls)
  })
})
