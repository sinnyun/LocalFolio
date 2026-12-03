// @vitest-environment happy-dom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FolioUiHost } from '@folio/base-ui-kit/client'
import type { ProjectCanvasView } from '@folio/base-contract/project-canvas'
import { ProjectCanvasProvider } from '../context.js'
import { ReferenceCard, StackCard } from '../cards.js'
import { buildProjectCanvasGraph, ProjectCanvasMain } from '../graph.js'
import { FolderTray } from '../folder-tray.js'
import { buildForkPath } from '../fork-edge.js'
import { computeStageLayoutMeta, STAGE_VISIBLE_LIMIT } from '../stage-layout.js'
import { CARD_TRANSFER } from '../model.js'
import { ProjectCanvasBranches, ProjectCanvasStack, ProjectCanvasStatus } from '../panels.js'
import { StackTray } from '../stack-tray.js'

const rootPath = 'C:/projects/导视设计'
const view: ProjectCanvasView = {
  projectId: 'signs',
  archived: false,
  files: [
    { relPath: '参考/纸张.jpg', thumbKey: 'paper', thumbnailUrl: '/lf/projects/canvas-thumb?tk=paper' },
    { relPath: '设计/主图.ai' },
    { relPath: '设计/主图-v2.png', thumbKey: 'v2', thumbnailUrl: '/lf/projects/canvas-thumb?tk=v2' },
    { relPath: '审阅/全套合集.pdf', thumbKey: 'pdf', thumbnailUrl: '/lf/projects/canvas-thumb?tk=pdf' },
  ],
  document: {
    version: 1,
    revision: 1,
    activeBranchId: 'main',
    branches: [
      { id: 'main', name: '原版', sourceStageId: null, archived: false },
      { id: 'revision', name: '追加设计', sourceStageId: 'draft', archived: false },
    ],
    stages: [
      { id: 'concept', branchId: 'main', name: '确定主背景', status: 'done', note: '' },
      { id: 'draft', branchId: 'main', name: '设计阶段', status: 'active', note: '准备主图' },
      { id: 'extra', branchId: 'revision', name: '新增稿件', status: 'active', note: '' },
    ],
    assets: [{ id: 'paper', relPath: '参考/纸张.jpg', kind: 'file', category: '参考图' }],
    references: [
      { id: 'old-paper', assetId: 'paper', stageId: 'concept', current: false, visible: true },
      { id: 'current-paper', assetId: 'paper', stageId: 'draft', current: true, visible: true },
    ],
    history: [],
  },
}

function stubResizeObserver() {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('项目画布 V2', () => {
  it('按路线 A 投影水平泳道、暂存区、紧凑折叠阶段与 3 类连线', () => {
    const doc: ProjectCanvasView['document'] = {
      ...view.document,
      assets: [
        ...view.document.assets,
        { id: 'art', relPath: '设计/主图.ai', kind: 'file', category: '未分类' },
        { id: 'v2', relPath: '设计/主图-v2.png', kind: 'file', category: '未分类' },
        { id: 'loose', relPath: '其它.png', kind: 'file', category: '未分类' },
      ],
      references: [
        { ...view.document.references[0]! },
        { id: 'current-art', assetId: 'art', stageId: 'draft', current: true, visible: true, role: 'source' },
        { id: 'current-v2', assetId: 'v2', stageId: 'draft', current: true, visible: true, role: 'review' },
        { id: 'loose-ref', assetId: 'loose', stageId: null, branchId: 'main', current: true, visible: true },
      ],
      stacks: [
        {
          id: 'stack-1',
          kind: 'design',
          branchId: 'main',
          stageId: 'draft',
          title: '主图物料',
          primaryRefId: 'current-v2',
          memberRefIds: ['current-art', 'current-v2'],
        },
      ],
      links: [
        {
          id: 'rel-1',
          branchId: 'main',
          source: { kind: 'asset', id: 'loose' },
          target: { kind: 'stack', id: 'stack-1' },
        },
      ],
    }

    const graph = buildProjectCanvasGraph(doc)
    expect(graph.nodes.filter(n => n.type === 'lane').map(n => n.id)).toEqual(['lane:main', 'lane:revision'])
    expect(graph.nodes.filter(n => n.type === 'staging').map(n => n.id)).toEqual(['staging:shared'])
    expect(graph.nodes.find(n => n.id === 'reference:loose-ref')?.parentId).toBe('staging:shared')
    expect(graph.nodes.find(n => n.id === 'stack:stack-1')?.parentId).toBe('draft')

    // 从中间阶段派生（设计阶段 -> 定稿文件），派生泳道起始阶段与来源阶段列 X 坐标对齐且同名阶段颜色固定一致
    const forkAlignedDoc: ProjectCanvasView['document'] = {
      ...doc,
      branches: [
        { id: 'main', name: '原版', sourceStageId: null, archived: false },
        { id: 'mid-fork', name: '中间派生', sourceStageId: 'draft', archived: false },
      ],
      stages: [
        { id: 'concept', branchId: 'main', name: '确定主背景', status: 'done', note: '' },
        { id: 'draft', branchId: 'main', name: '设计阶段 1', status: 'active', note: '' },
        { id: 'final', branchId: 'main', name: '定稿文件', status: 'pending', note: '' },
        { id: 'fork-draft', branchId: 'mid-fork', name: '设计阶段 1', status: 'active', note: '' },
        { id: 'fork-final', branchId: 'mid-fork', name: '定稿文件', status: 'pending', note: '' },
      ],
    }
    const alignedGraph = buildProjectCanvasGraph(forkAlignedDoc)
    const laneMain = alignedGraph.nodes.find(n => n.id === 'lane:main')!
    const laneMid = alignedGraph.nodes.find(n => n.id === 'lane:mid-fork')!
    const mainDraft = alignedGraph.nodes.find(n => n.id === 'draft')!
    const midDraft = alignedGraph.nodes.find(n => n.id === 'fork-draft')!
    expect(laneMain.position.x + mainDraft.position.x).toBe(laneMid.position.x + midDraft.position.x)
    expect(mainDraft.type === 'stage' && midDraft.type === 'stage' && mainDraft.data.color === midDraft.data.color).toBe(true)

    const stageConcept = graph.nodes.find(n => n.id === 'concept')!
    const stageDraft = graph.nodes.find(n => n.id === 'draft')!
    expect(stageDraft.position.x).toBeGreaterThan(stageConcept.position.x)
    expect(stageConcept.type === 'stage' && stageDraft.type === 'stage' && stageConcept.data.color !== stageDraft.data.color).toBe(true)

    expect(graph.edges.map(e => e.data?.kind)).toEqual(expect.arrayContaining(['stage', 'branch', 'link']))

    const folded = buildProjectCanvasGraph(doc, { foldedStages: new Set(['draft']) })
    expect(folded.nodes.find(n => n.id === 'draft')?.width).toBe(240)
    expect(folded.nodes.some(n => n.id === 'stack:stack-1')).toBe(false)
    expect(folded.edges).toContainEqual(expect.objectContaining({
      source: 'reference:loose-ref',
      target: 'draft',
      data: expect.objectContaining({ kind: 'link' }),
    }))
  })

  it('在画布内折叠阶段、显示已取消过滤，并在历史抽屉恢复已收回文件', async () => {
    stubResizeObserver()
    const calls: Array<{ action: string; input: Record<string, unknown> }> = []
    const hiddenAndCancelledView: ProjectCanvasView = {
      ...view,
      document: {
        ...view.document,
        assets: [
          ...view.document.assets,
          { id: 'art', relPath: '设计/主图.ai', kind: 'file', category: '未分类' },
        ],
        references: [
          { ...view.document.references[1]! },
          { id: 'hidden-art', assetId: 'art', stageId: 'draft', current: true, visible: false },
        ],
        stacks: [],
      },
    }
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const action = decodeURIComponent(String(url).split('/lf/rpc/').at(-1) ?? '')
      const input = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push({ action, input })
      const data = action === 'active.projects.list'
        ? { lastSelectedPath: rootPath, projects: [{ path: rootPath, displayName: '导视设计', missing: false }] }
        : hiddenAndCancelledView
      return new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } })
    }))

    const { container } = render(
      <ProjectCanvasProvider>
        <ProjectCanvasMain /><ProjectCanvasStack /><ProjectCanvasStatus />
      </ProjectCanvasProvider>,
    )

    const fold = await screen.findByRole('button', { name: '折叠阶段 设计阶段' })
    expect(container.querySelector('.pc-reference-node img')).toBeTruthy()
    fireEvent.click(fold)
    expect((await screen.findByRole('button', { name: '展开 设计阶段 的缩略图' })).querySelector('canvas')).toBeTruthy()
    expect(container.querySelector('.pc-reference-node')).toBeNull()

    // 打开历史抽屉并恢复已收回文件
    fireEvent.click(screen.getByRole('button', { name: /历史与已收回/ }))
    expect(await screen.findByText('已从画布收回')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '恢复到画布' }))
    await waitFor(() => {
      expect(calls).toContainEqual({
        action: 'projectCanvas.apply',
        input: {
          rootPath,
          expectedRevision: 1,
          command: { type: 'visible', referenceId: 'hidden-art', visible: true },
        },
      })
    })
  })

  it('支持拖入文件到已有卡片触发 mergeStack，拖到阶段或泳道放入对应阶段/暂存区', async () => {
    stubResizeObserver()
    const fetchMock = vi.fn(async (url: RequestInfo | URL, _init?: RequestInit) => {
      const action = decodeURIComponent(String(url).split('/lf/rpc/').at(-1) ?? '')
      const data = action === 'active.projects.list'
        ? { lastSelectedPath: rootPath, projects: [{ path: rootPath, displayName: '导视设计', missing: false }] }
        : view
      return new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <ProjectCanvasProvider>
        <ProjectCanvasMain />
      </ProjectCanvasProvider>,
    )

    const card = await screen.findByRole('button', { name: '纸张.jpg' })
    const mergeTarget = card.closest('[data-merge-id]')!
    const dataTransfer = {
      types: [CARD_TRANSFER],
      dropEffect: 'none',
      getData: () => JSON.stringify({ kind: 'file', relPath: '设计/主图.ai' }),
    }
    fireEvent.drop(mergeTarget, { dataTransfer, clientX: 200, clientY: 200 })
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => {
      if (!String(url).endsWith('projectCanvas.apply')) return false
      const body = JSON.parse(String(init?.body))
      return body.command.type === 'mergeStack' && body.command.target.id === 'current-paper'
    })).toBe(true))

    const staging = await screen.findByLabelText('全局暂存区')
    fireEvent.drop(staging, { dataTransfer, clientX: 60, clientY: 220 })
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => {
      if (!String(url).endsWith('projectCanvas.apply')) return false
      const body = JSON.parse(String(init?.body))
      return body.command.type === 'dropFiles' && body.command.stageId === null
    })).toBe(true))
  })

  it('展示物料集合卡片与托盘：切换主显示、打开主源文件、标记已同步，以及审阅合集定位物料', async () => {
    const stackView: ProjectCanvasView = {
      ...view,
      freshness: {
        'stack:design-1': { reason: 'needs-review-export', updatedAt: 5000, details: ['设计/主图.ai'] },
      },
      document: {
        ...view.document,
        assets: [
          ...view.document.assets,
          { id: 'art', relPath: '设计/主图.ai', kind: 'file', category: '未分类' },
          { id: 'v2', relPath: '设计/主图-v2.png', kind: 'file', category: '未分类' },
          { id: 'pdf', relPath: '审阅/全套合集.pdf', kind: 'file', category: '未分类' },
        ],
        references: [
          { id: 'ref-art', assetId: 'art', stageId: 'draft', current: true, visible: true, role: 'source' },
          { id: 'ref-v2', assetId: 'v2', stageId: 'draft', current: true, visible: true, role: 'review' },
          { id: 'ref-paper', assetId: 'paper', stageId: 'draft', current: true, visible: true, role: 'review' },
          { id: 'ref-pdf', assetId: 'pdf', stageId: 'draft', current: true, visible: true, role: 'review' },
        ],
        stacks: [
          {
            id: 'design-1',
            kind: 'design',
            branchId: 'main',
            stageId: 'draft',
            title: '主背景物料',
            primaryRefId: 'ref-v2',
            memberRefIds: ['ref-art', 'ref-v2'],
          },
          {
            id: 'bundle-1',
            kind: 'review-bundle',
            branchId: 'main',
            stageId: 'draft',
            title: '客户审阅合集',
            primaryRefId: 'ref-pdf',
            memberRefIds: ['ref-paper', 'ref-pdf'],
          },
        ],
        links: [
          {
            id: 'l-bundle',
            branchId: 'main',
            source: { kind: 'stack', id: 'design-1' },
            target: { kind: 'stack', id: 'bundle-1' },
          },
        ],
      },
    }

    const calls: Array<{ action: string; input: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const action = decodeURIComponent(String(url).split('/lf/rpc/').at(-1) ?? '')
      const input = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push({ action, input })
      const data = action === 'active.projects.list'
        ? { lastSelectedPath: rootPath, projects: [{ path: rootPath, displayName: '导视设计', missing: false }] }
        : stackView
      return new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } })
    }))

    const designStack = stackView.document.stacks![0]!
    const bundleStack = stackView.document.stacks![1]!
    const entriesByPath = new Map(stackView.files.map(file => [file.relPath, { ...file, kind: 'file' as const }]))

    render(
      <>
        <FolioUiHost />
        <ProjectCanvasProvider>
          <StackCard
            stack={designStack}
            primaryRef={stackView.document.references[1]!}
            primaryAsset={stackView.document.assets[2]!}
            members={[
              { reference: stackView.document.references[0]!, asset: stackView.document.assets[1]! },
              { reference: stackView.document.references[1]!, asset: stackView.document.assets[2]! },
            ]}
            stage={stackView.document.stages[1]}
            branchId="main"
            entry={entriesByPath.get('设计/主图-v2.png')}
            freshness={stackView.freshness?.['stack:design-1']}
            openTray={() => {}}
          />
          <StackTray
            stack={designStack}
            view={stackView}
            entriesByPath={entriesByPath}
            freshness={stackView.freshness?.['stack:design-1']}
            onClose={() => {}}
          />
          <StackTray
            stack={bundleStack}
            view={stackView}
            entriesByPath={entriesByPath}
            onClose={() => {}}
          />
        </ProjectCanvasProvider>
      </>,
    )

    expect(await screen.findByText('源1 审1')).toBeTruthy()
    expect(document.querySelector('.pc-stack-ribbon')?.textContent).toContain('物料集合')
    expect(screen.getAllByText('待更新审阅').length).toBeGreaterThan(0)
    expect(screen.getByText('包含的物料')).toBeTruthy()
    expect(screen.getAllByText('主背景物料').length).toBeGreaterThan(0)

    // 设源文件为主显示
    fireEvent.click(screen.getAllByRole('button', { name: '设为主显示' })[0]!)
    await waitFor(() => {
      expect(calls).toContainEqual({
        action: 'projectCanvas.apply',
        input: {
          rootPath,
          expectedRevision: 1,
          command: { type: 'setStackPrimary', stackId: 'design-1', referenceId: 'ref-art' },
        },
      })
    })

    // 一键打开主源文件
    fireEvent.click(screen.getByRole('button', { name: '打开主源文件 主图.ai' }))
    await waitFor(() => {
      expect(calls).toContainEqual({
        action: 'projectCanvas.file',
        input: { rootPath, relPath: '设计/主图.ai', operation: 'open' },
      })
    })

    // 标记已同步
    fireEvent.click(screen.getByRole('button', { name: '标记已同步' }))
    await waitFor(() => {
      expect(calls).toContainEqual({
        action: 'projectCanvas.apply',
        input: {
          rootPath,
          expectedRevision: 1,
          command: { type: 'updateStack', stackId: 'design-1', acknowledge: true },
        },
      })
    })
  })

  it('失联卡片展示可见的失联标记并可通过重新关联对话框提交 relink', async () => {
    const missingView: ProjectCanvasView = {
      ...view,
      files: [{ relPath: '设计/新主图.ai' }],
      document: {
        ...view.document,
        assets: [{ id: 'lost', relPath: '设计/旧主图.ai', kind: 'file', category: '未分类' }],
        references: [{ id: 'lost-ref', assetId: 'lost', stageId: 'draft', current: true, visible: true }],
      },
    }
    const calls: Array<{ action: string; input: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const action = decodeURIComponent(String(url).split('/lf/rpc/').at(-1) ?? '')
      const input = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push({ action, input })
      const data = action === 'active.projects.list'
        ? { lastSelectedPath: rootPath, projects: [{ path: rootPath, displayName: '导视设计', missing: false }] }
        : missingView
      return new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } })
    }))

    render(
      <>
        <FolioUiHost />
        <ProjectCanvasProvider>
          <ReferenceCard
            reference={missingView.document.references[0]!}
            asset={missingView.document.assets[0]!}
            stage={missingView.document.stages[1]!}
            entries={[{ relPath: '设计/新主图.ai', kind: 'file' }]}
          />
        </ProjectCanvasProvider>
      </>,
    )

    expect(await screen.findByText('文件已失联')).toBeTruthy()
    const ops = screen.getByRole('button', { name: '旧主图.ai 的操作' })
    fireEvent.pointerDown(ops, { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole('menuitem', { name: '重新关联…' }))
    const select = await screen.findByRole('combobox', { name: '替换路径' })
    fireEvent.change(select, { target: { value: '设计/新主图.ai' } })
    fireEvent.click(screen.getByRole('button', { name: '重新关联' }))
    await waitFor(() => {
      expect(calls).toContainEqual({
        action: 'projectCanvas.apply',
        input: {
          rootPath,
          expectedRevision: 1,
          command: { type: 'relink', assetId: 'lost', relPath: '设计/新主图.ai' },
        },
      })
    })
  })

  it('支持资料堆叠搜索与分类归档', async () => {
    const calls: Array<{ action: string; input: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const action = decodeURIComponent(String(url).split('/lf/rpc/').at(-1) ?? '')
      const input = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push({ action, input })
      const data = action === 'active.projects.list'
        ? { lastSelectedPath: rootPath, projects: [{ path: rootPath, displayName: '导视设计', missing: false }] }
        : view
      return new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } })
    }))

    render(
      <>
        <FolioUiHost />
        <ProjectCanvasProvider>
          <ProjectCanvasBranches /><ProjectCanvasStack />
        </ProjectCanvasProvider>
      </>,
    )

    // 默认仅展开首个目录（参考），其余目录折叠以节省大项目 DOM
    expect(await screen.findByText('纸张.jpg')).toBeTruthy()
    expect(screen.queryByText('主图.ai')).toBeNull()
    const search = screen.getByPlaceholderText('搜索文件或路径')
    fireEvent.change(search, { target: { value: '主图' } })
    expect(await screen.findByText('主图.ai')).toBeTruthy()
    fireEvent.change(search, { target: { value: '纸张' } })
    expect(screen.queryByText('主图.ai')).toBeNull()
    expect(screen.getByText('纸张.jpg')).toBeTruthy()

    const ops = screen.getByRole('button', { name: '纸张.jpg 的资料操作' })
    fireEvent.pointerDown(ops, { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole('menuitem', { name: '归为修改后资料' }))
    await waitFor(() => {
      expect(calls).toContainEqual({
        action: 'projectCanvas.apply',
        input: {
          rootPath,
          expectedRevision: 1,
          command: { type: 'categorize', kind: 'file', relPath: '参考/纸张.jpg', category: '修改后资料' },
        },
      })
    })
  })

  it('支持阶段多彩区分、删除阶段并迁回暂存区，以及选中卡片快速新建并关联文件', async () => {
    stubResizeObserver()
    const calls: Array<{ action: string; input: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const action = decodeURIComponent(String(url).split('/lf/rpc/').at(-1) ?? '')
      const input = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push({ action, input })
      const data = action === 'active.projects.list'
        ? { lastSelectedPath: rootPath, projects: [{ path: rootPath, displayName: '导视设计', missing: false }] }
        : view
      return new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } })
    }))

    render(
      <>
        <FolioUiHost />
        <ProjectCanvasProvider>
          <ProjectCanvasMain />
        </ProjectCanvasProvider>
      </>,
    )

    const conceptRegion = await screen.findByRole('region', { name: '确定主背景' })
    const draftRegion = screen.getByRole('region', { name: '设计阶段' })
    expect(conceptRegion.style.getPropertyValue('--pc-stage-color')).toBeTruthy()
    expect(draftRegion.style.getPropertyValue('--pc-stage-color')).not.toBe(
      conceptRegion.style.getPropertyValue('--pc-stage-color'),
    )

    // 单阶段分支禁用删除按钮；多阶段分支可删并确认
    const singleStageDelete = screen.getByRole('button', { name: '删除阶段 新增稿件' })
    expect(singleStageDelete).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: '删除阶段 设计阶段' }))
    fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
    await waitFor(() => {
      expect(calls).toContainEqual({
        action: 'projectCanvas.apply',
        input: { rootPath, expectedRevision: 1, command: { type: 'removeStage', stageId: 'draft' } },
      })
    })

    // 从选中文件卡片菜单打开「新建关联文件…」并创建关联文件
    const cardOps = screen.getByRole('button', { name: '纸张.jpg 的操作' })
    fireEvent.pointerDown(cardOps, { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole('menuitem', { name: '新建关联文件…' }))
    const fileInput = await screen.findByPlaceholderText('例如：易拉宝-v1.psd 或 修改说明.md')
    fireEvent.click(screen.getByRole('button', { name: '.md' }))
    expect((fileInput as HTMLInputElement).value).toBe('纸张-衍生.md')
    fireEvent.click(screen.getByRole('button', { name: '创建并关联' }))
    await waitFor(() => {
      expect(calls).toContainEqual({
        action: 'projectCanvas.createFile',
        input: expect.objectContaining({
          rootPath,
          expectedRevision: 1,
          relDir: '参考',
          fileName: '纸张-衍生.md',
          branchId: 'main',
          targetStageId: 'draft',
          source: { kind: 'reference', id: 'current-paper' },
          mode: 'link',
        }),
      })
    })
  })

  it('大项目优化：低缩放概览模式压平卡片节点，单阶段超 24 项自动溢出折叠并支持展开', () => {
    const manyAssets = Array.from({ length: STAGE_VISIBLE_LIMIT + 6 }, (_, i) => ({
      id: `a-${i}`,
      relPath: `物料/文件-${i}.png`,
      kind: 'file' as const,
      category: '未分类',
    }))
    const manyRefs = manyAssets.map((asset, i) => ({
      id: `r-${i}`,
      assetId: asset.id,
      stageId: 'draft',
      current: true,
      visible: true,
    }))
    const heavyDoc: ProjectCanvasView['document'] = {
      ...view.document,
      assets: manyAssets,
      references: manyRefs,
    }

    // 正常模式截断到 24 张卡，并附带 hiddenCount = 6
    const capped = buildProjectCanvasGraph(heavyDoc)
    expect(capped.nodes.filter(n => n.type === 'reference')).toHaveLength(STAGE_VISIBLE_LIMIT)
    const draftStage = capped.nodes.find(n => n.id === 'draft')!
    expect(draftStage.type === 'stage' && draftStage.data.hiddenCount).toBe(6)

    // 展开阶段后渲染全部 30 张卡
    const expanded = buildProjectCanvasGraph(heavyDoc, { expandedStages: new Set(['draft']) })
    expect(expanded.nodes.filter(n => n.type === 'reference')).toHaveLength(STAGE_VISIBLE_LIMIT + 6)

    // 概览模式（低缩放）压平所有卡片，只保留泳道/暂存区/阶段节点
    const overview = buildProjectCanvasGraph(heavyDoc, { overviewMode: true })
    expect(overview.nodes.filter(n => n.type === 'reference' || n.type === 'stack')).toHaveLength(0)
    const overviewStage = overview.nodes.find(n => n.id === 'draft')!
    expect(overviewStage.type === 'stage' && overviewStage.data.overview).toBe(true)
  })

  it('支持卡片尺寸切换、文件夹集合化与托盘整理、QuickLook 预览、托盘拖拽与右侧阶段颜色强调', async () => {
    stubResizeObserver()
    const folderView: ProjectCanvasView = {
      ...view,
      files: [
        ...view.files,
        { relPath: '素材目录/海报.psd' },
        { relPath: '素材目录/效果.jpg', thumbKey: 'fx', thumbnailUrl: '/lf/projects/canvas-thumb?tk=fx' },
      ],
      document: {
        ...view.document,
        assets: [
          ...view.document.assets,
          { id: 'folder-1', relPath: '素材目录', kind: 'folder', category: '未分类' },
        ],
        references: [
          { ...view.document.references[1]! },
          { id: 'folder-ref', assetId: 'folder-1', stageId: 'concept', current: true, visible: true },
        ],
      },
    }
    const calls: Array<{ action: string; input: Record<string, unknown> }> = []
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const action = decodeURIComponent(String(url).split('/lf/rpc/').at(-1) ?? '')
      const input = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push({ action, input })
      const data = action === 'active.projects.list'
        ? { lastSelectedPath: rootPath, projects: [{ path: rootPath, displayName: '导视设计', missing: false }] }
        : folderView
      return new Response(JSON.stringify({ ok: true, data }), { headers: { 'content-type': 'application/json' } })
    }))

    const { container } = render(
      <>
        <FolioUiHost />
        <ProjectCanvasProvider>
          <ProjectCanvasMain />
          <ProjectCanvasStack />
          <FolderTray
            folderRef={folderView.document.references[1]!}
            folderAsset={folderView.document.assets[1]!}
            branchId="main"
            stageId="concept"
            view={folderView}
            entries={[
              { relPath: '素材目录/海报.psd', kind: 'file' },
              { relPath: '素材目录/效果.jpg', kind: 'file' },
            ]}
            onClose={() => {}}
          />
        </ProjectCanvasProvider>
      </>,
    )

    // 卡片尺寸切换：默认 md -> 切换到 lg
    const canvas = (await screen.findByRole('region', { name: '确定主背景' })).closest('.pc-canvas')!
    expect(canvas.getAttribute('data-card-size')).toBe('md')
    fireEvent.click(screen.getByRole('button', { name: '大' }))
    expect(canvas.getAttribute('data-card-size')).toBe('lg')

    // 文件夹卡片使用集合化外观，显示文件夹标识条与子项数
    expect(document.querySelector('.pc-folder-card')).toBeTruthy()
    expect(document.querySelector('.pc-folder-ribbon')?.textContent).toContain('文件夹')

    // 文件夹托盘内子项可拖拽且支持 QuickLook 预览
    const trayItem = (await screen.findByText('效果.jpg')).closest('li')!
    expect(trayItem.getAttribute('draggable')).toBe('true')
    const setData = vi.fn()
    fireEvent.dragStart(trayItem, { dataTransfer: { effectAllowed: '', setData } })
    expect(setData).toHaveBeenCalledWith(CARD_TRANSFER, JSON.stringify({ kind: 'file', relPath: '素材目录/效果.jpg' }))

    // 双击普通文件卡片触发 QuickLook preview
    fireEvent.doubleClick(screen.getAllByRole('button', { name: '纸张.jpg' })[0]!)
    await waitFor(() => {
      expect(calls).toContainEqual({
        action: 'projectCanvas.file',
        input: { rootPath, relPath: '参考/纸张.jpg', operation: 'preview' },
      })
    })

    // 右侧项目文件栏在画布中的文件带对应阶段颜色强调
    const expectedDraftColor = computeStageLayoutMeta(folderView.document).colorByStageId.get('draft')!
    const highlightedArticle = container.querySelector<HTMLElement>('.pc-stack-file[data-on-canvas="true"]')
    expect(highlightedArticle?.style.getPropertyValue('--pc-file-stage-color')).toBe(expectedDraftColor)
  })

  it('支持跨分支文件关联线投影，且版本派生线与关联线 zIndex 高于泳道不被遮挡', () => {
    const crossDoc: ProjectCanvasView['document'] = {
      ...view.document,
      assets: [
        ...view.document.assets,
        { id: 'fork-art', relPath: '设计/主图.ai', kind: 'file', category: '未分类' },
      ],
      references: [
        { ...view.document.references[1]! },
        { id: 'fork-art-ref', assetId: 'fork-art', stageId: 'extra', current: true, visible: true },
      ],
      links: [
        {
          id: 'cross-1',
          branchId: 'main',
          targetBranchId: 'revision',
          source: { kind: 'asset', id: 'paper' },
          target: { kind: 'asset', id: 'fork-art' },
          label: '跨分支沿用',
        },
      ],
    }

    const graph = buildProjectCanvasGraph(crossDoc)
    const forkEdge = graph.edges.find(edge => edge.id === 'fork:revision')
    const crossEdge = graph.edges.find(edge => edge.id === 'rel-link:cross-1')
    expect(forkEdge?.type).toBe('fork')
    expect(forkEdge?.zIndex).toBeGreaterThanOrEqual(5)
    expect(forkEdge?.data).toMatchObject({
      kind: 'branch',
      branchId: 'revision',
      forkIndex: 0,
    })
    expect(forkEdge?.data?.targetLaneTopY).toEqual(expect.any(Number))
    expect(crossEdge).toMatchObject({
      source: 'reference:current-paper',
      target: 'reference:fork-art-ref',
      zIndex: 5,
      data: expect.objectContaining({
        branchId: 'main',
        targetBranchId: 'revision',
      }),
    })
  })

  it('builds fork edge paths through vertical stage gaps and inter-lane corridors', () => {
    const rightColPath = buildForkPath(500, 180, 544, 620, 0, 480)
    expect(rightColPath).toContain('M 500 180')
    expect(rightColPath).toContain('522')
    expect(rightColPath).toContain('L 544 620')

    const staggeredPath = buildForkPath(500, 180, 544, 620, 1, 480)
    expect(staggeredPath).toContain('516')

    const sameOrLeftColPath = buildForkPath(500, 180, 400, 620, 0, 480)
    expect(sameOrLeftColPath).toContain('522')
    expect(sameOrLeftColPath).toContain('464')
    expect(sameOrLeftColPath).toContain('378')
    expect(sameOrLeftColPath).toContain('L 400 620')
  })
})
