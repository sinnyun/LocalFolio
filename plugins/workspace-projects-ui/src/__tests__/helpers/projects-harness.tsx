/**
 * workspace-projects-ui 场景测试的共享装配样板。
 *
 * 文件名不以 `.test.tsx` 结尾，vitest 的 `plugins/*\/src/**\/*.test.tsx` 收集规则不会误收本文件。
 * 场景文件在 `beforeEach(installProjectsHarness)` / `afterEach(teardownProjectsHarness)` 里接线；
 * 需要不同 RPC 返回值的用例直接对共享的 `fetchSpy` 调 `mockImplementation`（与原文件一致）。
 */
import { vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type { FrameController, FolioInteractionsService } from '@folio/base-contract'
import { ProjectsInspector } from '../../components/ProjectsInspector.js'
import { ProjectsLeft } from '../../components/ProjectsLeft.js'
import { ProjectsMain } from '../../components/ProjectsMain.js'
import { ProjectsStatus } from '../../components/ProjectsStatus.js'
import { ProjectsProvider } from '../../context.js'
import type {
  AiPromptConfig,
  AiStatusResult,
  LibraryIndex,
  ProjectAiSamplePreview,
  ProjectDetailResult,
  TaskSnapshot,
} from '../../types.js'

/** 不做布局记忆的最小 frame 控制器替身：所有写方法都是 no-op。 */
export const mockFrame: FrameController = {
  appId: 'projects.library',
  layout: { leftCollapsed: false, leftWidth: 280, rightCollapsed: false, rightWidth: 320 },
  listApps: () => [],
  activateApp: () => {},
  setLeftCollapsed: () => {},
  setRightCollapsed: () => {},
  toggleLeft: () => {},
  toggleRight: () => {},
  setLeftWidth: () => {},
  setRightWidth: () => {},
  resetLayout: () => {},
}

/** 单库单项目的基线索引，概览、详情与 AI 用例共用。 */
export const sampleIndex: LibraryIndex = {
  version: 1,
  libraries: [
    {
      id: 'lib_1',
      name: '2026 归档库',
      rootPath: 'D:\\Archives\\2026',
      addedAt: 1700000000000,
      lastScannedAt: 1700000001000,
      projectCount: 1,
    },
  ],
  projects: [
    {
      id: 'prj_1',
      libraryId: 'lib_1',
      name: 'Brand Campaign',
      path: 'D:\\Archives\\2026\\Brand Campaign',
      coverRelPath: 'renders/hero.jpg',
      coverFingerprint: '1024:1700000000',
      coverThumbKey: 'abc123def456',
      tags: ['KV'],
      summary: '主视觉归档',
      projectType: '平面设计',
      fileCount: 2,
      folderCount: 1,
      totalBytes: 3072,
      lastScannedAt: 1700000001000,
      aiExtractedAt: null,
      hasChanges: true,
      changeSummary: { added: 1, modified: 0, removed: 0 },
      missing: false,
      metaWritable: true,
      archived: false,
      archiveBytes: null,
      archiveFileName: null,
      extractedUnmodified: 0,
    },
  ],
}

/** 两个库、各一个项目：库作用域与定向失效用例用它验证「只刷新目标」。 */
export const multiLibraryIndex: LibraryIndex = {
  version: 1,
  libraries: [
    sampleIndex.libraries[0]!,
    {
      id: 'lib_2',
      name: '2025 归档库',
      rootPath: 'D:\\Archives\\2025',
      addedAt: 1700000000000,
      lastScannedAt: 1700000002000,
      projectCount: 1,
    },
  ],
  projects: [
    sampleIndex.projects[0]!,
    {
      ...sampleIndex.projects[0]!,
      id: 'prj_2',
      libraryId: 'lib_2',
      name: 'Second Campaign',
      path: 'D:\\Archives\\2025\\Second Campaign',
      tags: ['KV', '旧档'],
    },
  ],
}

/** `prj_1` 的详情：一个分组、两个文件，覆盖图片与文档两类。 */
export const sampleDetail: ProjectDetailResult = {
  summary: sampleIndex.projects[0]!,
  manifest: {
    version: 1,
    projectId: 'prj_1',
    name: 'Brand Campaign',
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
    lastScannedAt: 1700000001000,
    coverRelPath: 'renders/hero.jpg',
    coverThumbFile: '120-abc123def456.jpg',
    summary: '主视觉归档',
    projectType: '平面设计',
    tags: ['KV'],
    aiExtractedAt: null,
    aiLastTrace: null,
    archive: null,
    stats: {
      fileCount: 2,
      folderCount: 1,
      totalBytes: 3072,
      categories: { image: 1, document: 1 },
    },
    fingerprintDigest: 'digest',
    groups: [
      {
        relPath: 'renders',
        name: 'renders',
        depth: 1,
        fileCount: 2,
        totalBytes: 3072,
        files: [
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
            fingerprint: '2048:1700000000000',
            thumbKey: 'abc123def456',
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
            mtimeMs: 1700000000000,
            fingerprint: '1024:1700000000000',
            thumbKey: 'fff000111222',
          },
        ],
      },
    ],
  },
}

/** 所有用例共享的 fetch 替身；用例按需 `mockImplementation` 覆盖返回值。 */
export const fetchSpy = vi.fn()

/**
 * 每个用例前清空存储、重置 fetch 替身，并装上「全量 action」默认返回：
 * 库列表、AI 状态/提取/采样/批量、详情、同步、元数据更新、任务列表与暂停。
 */
export function installProjectsHarness(): void {
  fetchSpy.mockReset()
  window.localStorage.clear()
  fetchSpy.mockImplementation(async (url: string, init?: RequestInit) => {
    const action = decodeURIComponent(String(url).split('/lf/rpc/')[1] ?? '')
    const body = init?.body ? JSON.parse(String(init.body)) : {}
    if (action === 'projects.libraries.list') {
      return new Response(JSON.stringify({ ok: true, data: sampleIndex }), { status: 200 })
    }
    if (action === 'projects.ai.status') {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            available: true,
            defaultRoute: { provider: 'deepseek-official', model: 'deepseek-v4-flash' },
            models: [
              {
                provider: 'deepseek-official',
                model: 'deepseek-v4-flash',
                name: 'DeepSeek V4 Flash',
              },
            ],
          } satisfies AiStatusResult,
        }),
        { status: 200 },
      )
    }
    if (action === 'projects.ai.extract') {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            detail: {
              ...sampleDetail,
              manifest: {
                ...sampleDetail.manifest,
                projectType: '品牌主视觉',
                tags: ['KV', 'AI整理'],
                aiExtractedAt: 1700000009999,
                aiLastTrace: {
                  extractedAt: 1700000009999,
                  provider: 'deepseek-official',
                  model: 'deepseek-v4-flash',
                  status: 'success',
                  error: null,
                  systemPrompt: 'System prompt rules',
                  userPrompt: '项目名称: Brand Campaign\n采样目录内容',
                  sampledFiles: ['renders/brief.pdf'],
                  coverCandidates: ['renders/hero.jpg'],
                  rawResponse: '{"projectType":"品牌主视觉","tags":["KV","AI整理"],"summary":"AI 提取的主视觉项目摘要"}',
                  parsedOutput: {
                    projectType: '品牌主视觉',
                    tags: ['KV', 'AI整理'],
                    summary: 'AI 提取的主视觉项目摘要',
                    recommendedCoverRelPath: 'renders/hero.jpg',
                  },
                },
              },
            },
            extracted: {
              projectType: '品牌主视觉',
              tags: ['KV', 'AI整理'],
              summary: 'AI 提取的主视觉项目摘要',
              recommendedCoverRelPath: 'renders/hero.jpg',
            },
          },
        }),
        { status: 200 },
      )
    }
    if (action === 'projects.ai.prompts.get') {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            systemPrompt: 'System prompt rules',
            defaultSystemPrompt: 'System prompt rules',
            systemPromptCustom: false,
            userPromptExtra: '',
            updatedAt: null,
          } satisfies AiPromptConfig,
        }),
        { status: 200 },
      )
    }
    if (action === 'projects.ai.prompts.update') {
      const systemPrompt = typeof body.systemPrompt === 'string' ? body.systemPrompt.trim() : ''
      const userPromptExtra =
        typeof body.userPromptExtra === 'string' ? body.userPromptExtra.trim() : ''
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            systemPrompt: systemPrompt || 'System prompt rules',
            defaultSystemPrompt: 'System prompt rules',
            systemPromptCustom: systemPrompt.length > 0,
            userPromptExtra,
            updatedAt: 1700000010000,
          } satisfies AiPromptConfig,
        }),
        { status: 200 },
      )
    }
    if (action === 'projects.ai.previewSample') {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            sample: {
              projectName: 'Brand Campaign',
              fileCount: 2,
              folderCount: 1,
              totalBytes: 3072,
              categories: { image: 1, document: 1 },
              topExtensions: [{ ext: '.jpg', count: 1 }],
              treeLines: ['renders/ (2 files)'],
              textSnippets: [],
              coverCandidates: ['renders/hero.jpg'],
            },
            systemPrompt: 'System prompt rules',
            userPrompt: '实时采样: Brand Campaign',
          } satisfies ProjectAiSamplePreview,
        }),
        { status: 200 },
      )
    }
    if (action === 'projects.ai.extractBatch') {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            total: 1,
            task: {
              id: 'task_ai_batch',
              scope: 'projects',
              queue: 'projects-ai',
              title: 'AI 批量提取 (1 个项目)',
              status: 'running',
              progress: { current: 0, total: 1, message: '准备中' },
              pausable: true,
              cancellable: true,
              createdAt: 1,
              startedAt: 1,
              updatedAt: 1,
              finishedAt: null,
              error: null,
            } satisfies TaskSnapshot,
          },
        }),
        { status: 200 },
      )
    }
    if (action === 'projects.batch.tag') {
      return new Response(JSON.stringify({ ok: true, data: { updatedCount: 1 } }), { status: 200 })
    }
    if (action === 'projects.detail.get') {
      return new Response(JSON.stringify({ ok: true, data: sampleDetail }), { status: 200 })
    }
    if (action === 'tasks.list') {
      return new Response(JSON.stringify({ ok: true, data: { tasks: [] } }), { status: 200 })
    }
    if (action === 'projects.sync') {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            ...sampleDetail,
            summary: {
              ...sampleDetail.summary,
              hasChanges: false,
              changeSummary: { added: 0, modified: 0, removed: 0 },
            },
          },
        }),
        { status: 200 },
      )
    }
    if (action === 'projects.meta.update') {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            ...sampleDetail,
            manifest: { ...sampleDetail.manifest, ...body },
          },
        }),
        { status: 200 },
      )
    }
    if (action === 'tasks.pause') {
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            id: body.id,
            scope: 'projects',
            queue: 'projects-scan',
            title: '扫描库',
            status: 'paused',
            progress: { current: 1, total: 2, message: '暂停中' },
            pausable: true,
            cancellable: true,
            createdAt: 1,
            startedAt: 1,
            updatedAt: 2,
            finishedAt: null,
            error: null,
          } satisfies TaskSnapshot,
        }),
        { status: 200 },
      )
    }
    return new Response(JSON.stringify({ ok: true, data: {} }), { status: 200 })
  })
  vi.stubGlobal('fetch', fetchSpy)
}

export interface RenderProjectsOptions {
  /** 是否挂左侧栏（库列表 / 筛选 / 批量入口）。 */
  left?: boolean
  /** 是否挂右侧检查器（详情、AI 面板）。 */
  inspector?: boolean
  /** 是否挂底部状态栏（任务进度）。 */
  status?: boolean
  /** 桥接层替身；不传时界面认为宿主没有原生交互能力。 */
  getInteractions?: () => FolioInteractionsService | undefined
}

/** 按需挂载四区组件，返回 testing-library 的 `container` 供 `data-lf-*` 查询。 */
export function renderProjects(options: RenderProjectsOptions = {}) {
  const { left = true, inspector = true, status = true, getInteractions } = options
  const { container } = render(
    <ProjectsProvider appId="projects.library" frame={mockFrame} getInteractions={getInteractions}>
      <div className="flex h-[720px] w-[1200px]">
        {left ? <ProjectsLeft appId="projects.library" frame={mockFrame} /> : null}
        <ProjectsMain appId="projects.library" frame={mockFrame} />
        {inspector ? <ProjectsInspector appId="projects.library" frame={mockFrame} /> : null}
      </div>
      {status ? <ProjectsStatus appId="projects.library" frame={mockFrame} /> : null}
    </ProjectsProvider>,
  )
  return { container }
}

/** 用例后清理 DOM 与 `vi.stubGlobal` 装的全局替身。 */
export function teardownProjectsHarness(): void {
  cleanup()
  vi.unstubAllGlobals()
}
