// @vitest-environment happy-dom
/**
 * 进行中项目工作区：下拉恢复、项目树、失效提示、移除不碰磁盘。
 *
 * 这里刻意**不**断言四区骨架——那是 `base-files-ui` 的 `frame-app.test.tsx` 的职责。
 * 本文件只钉住这个工作区自己那段：左栏。
 */
import * as React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { FolioUiHost } from '@folio/base-ui-kit/client'
import type { WorkspaceViewProps } from '@folio/base-contract'
import { FrameWorkbench } from '../../../base-frame-ui/src/frame/FrameWorkbench.js'
import { createFolioFrameService } from '../../../base-frame-ui/src/frame/service.js'
import {
  installFilesHarness,
  rpcCalls,
  teardownFilesHarness,
} from '../../../base-files-ui/src/__tests__/helpers/files-harness.js'
import { createActiveProjectsApp } from '../client.js'
import { createActiveProjectsFilesExtension } from '../files-extension.js'
import { createFolioFilesUiService, setFilesUiService } from '@folio/base-files-ui/client'

const PROJECT_A = 'c:\\work\\2024-客户a'
const PROJECT_B = 'c:\\work\\2024-客户b'

interface StubProject {
  path: string
  displayName: string
  addedAt: number
  lastOpenedAt: number
  missing?: boolean
  missingReason?: string
}

function installActiveStubs(initial: {
  projects: StubProject[]
  lastSelectedPath: string | null
  tree: Record<string, Array<{ name: string; path: string; hasSubdirs: boolean }>>
}): { projects: StubProject[]; lastSelected: string | null; removed: string[] } {
  const state = {
    projects: initial.projects.map(project => ({ ...project })),
    lastSelected: initial.lastSelectedPath,
    removed: [] as string[],
  }

  const baseFetch = globalThis.fetch as (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const actionId = decodeURIComponent(url.split('/lf/rpc/')[1] ?? '')
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}

      rpcCalls.push({ actionId, input: body })
      const okJson = (data: unknown): Response =>
        new Response(JSON.stringify({ ok: true, data }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })

      if (actionId === 'active.projects.list') {
        return okJson({
          projects: state.projects.map(project => ({
            ...project,
            missing: project.missing ?? false,
            ...(project.missingReason === undefined ? {} : { missingReason: project.missingReason }),
          })),
          lastSelectedPath: state.lastSelected,
          anyCheckTimedOut: false,
        })
      }
      if (actionId === 'active.projects.select') {
        state.lastSelected = (body.path as string | null) ?? null
        return okJson({ lastSelectedPath: state.lastSelected })
      }
      if (actionId === 'active.projects.rename') {
        state.projects = state.projects.map(project =>
          project.path === body.path
            ? { ...project, displayName: String(body.displayName) }
            : project,
        )
        return okJson({})
      }
      if (actionId === 'active.projects.remove') {
        state.removed.push(String(body.path))
        state.projects = state.projects.filter(project => project.path !== body.path)
        return okJson({ removed: true })
      }
      if (actionId === 'active.projects.pickFolder') {
        return okJson({ supported: true, cancelled: false, folderPath: 'c:\\work\\new' })
      }
      if (actionId === 'active.projects.add') {
        state.projects = [
          ...state.projects,
          {
            path: String(body.path),
            displayName: 'new',
            addedAt: 1,
            lastOpenedAt: 1,
          },
        ]
        return okJson({})
      }
      if (actionId === 'files.tree') {
        return okJson({ path: body.path, children: initial.tree[String(body.path)] ?? [] })
      }

      return baseFetch(input, init)
    }),
  )

  return state
}

function mountActiveWorkspace(): void {
  const service = createFolioFrameService({ View: FrameWorkbench })
  service.registerApp(createActiveProjectsApp())
  render(
    <>
      <FolioUiHost />
      <service.WorkspaceHost
        {...({ workspaceId: 'active-projects' } as WorkspaceViewProps)}
      />
    </>,
  )
}

describe('@folio/workspace-active-ui', () => {
  beforeEach(() => {
    installFilesHarness()
    document.body.innerHTML = ''
  })

  afterEach(() => {
    setFilesUiService(null)
    teardownFilesHarness()
  })

  it('shows the empty state and only offers "add folder" when nothing is marked', async () => {
    installActiveStubs({ projects: [], lastSelectedPath: null, tree: {} })
    mountActiveWorkspace()

    await waitFor(() => {
      expect(document.querySelector('[data-lf-active-switcher-trigger]')?.textContent).toContain(
        '选择一个项目',
      )
    })
    expect(screen.getByText('先在上方选择一个进行中项目。')).toBeTruthy()
  })

  it('restores the last selected project and expands the tree two levels deep', async () => {
    installActiveStubs({
      projects: [
        { path: PROJECT_A, displayName: '客户A', addedAt: 1, lastOpenedAt: 1 },
        { path: PROJECT_B, displayName: '客户B', addedAt: 2, lastOpenedAt: 2 },
      ],
      lastSelectedPath: PROJECT_A,
      tree: {
        [PROJECT_A]: [
          { name: '01-素材', path: 'c:\\work\\2024-客户a\\01-素材', hasSubdirs: true },
          { name: '02-输出', path: 'c:\\work\\2024-客户a\\02-输出', hasSubdirs: false },
        ],
        'c:\\work\\2024-客户a\\01-素材': [
          { name: '原图', path: 'c:\\work\\2024-客户a\\01-素材\\原图', hasSubdirs: false },
        ],
      },
    })
    mountActiveWorkspace()

    await waitFor(() => {
      expect(document.querySelector('[data-lf-active-switcher-trigger]')?.textContent).toContain('客户A')
    })

    // 默认展开两层：第一层两个子目录，第二层是「01-素材」里的「原图」。
    await waitFor(() => {
      expect(screen.getByText('01-素材')).toBeTruthy()
      expect(screen.getByText('原图')).toBeTruthy()
    })
    expect(screen.getByText('02-输出')).toBeTruthy()

    // 中区也跟着落到项目根。
    const navigated = rpcCalls.filter(call => call.actionId === 'files.list')
    expect(navigated.some(call => (call.input as { path?: string }).path === PROJECT_A)).toBe(true)
  })

  it('marks a missing folder in the dropdown without hijacking the selection', async () => {
    installActiveStubs({
      projects: [
        { path: PROJECT_A, displayName: '客户A', addedAt: 1, lastOpenedAt: 1 },
        { path: PROJECT_B, displayName: '客户B', addedAt: 2, lastOpenedAt: 2, missing: true, missingReason: 'not-found' },
      ],
      lastSelectedPath: PROJECT_A,
      tree: { [PROJECT_A]: [] },
    })
    mountActiveWorkspace()

    await waitFor(() => {
      expect(document.querySelector('[data-lf-active-switcher-trigger]')?.textContent).toContain('客户A')
    })

    fireEvent.pointerDown(document.querySelector('[data-lf-active-switcher-trigger]') as HTMLElement, {
      button: 0,
      ctrlKey: false,
    })
    await waitFor(() => {
      expect(screen.getByText('文件夹不见了')).toBeTruthy()
    })
  })

  it('removes a project from the list without touching the folder itself', async () => {
    const state = installActiveStubs({
      projects: [{ path: PROJECT_A, displayName: '客户A', addedAt: 1, lastOpenedAt: 1 }],
      lastSelectedPath: PROJECT_A,
      tree: { [PROJECT_A]: [] },
    })
    mountActiveWorkspace()

    await waitFor(() => {
      expect(document.querySelector('[data-lf-active-switcher-trigger]')?.textContent).toContain('客户A')
    })

    fireEvent.pointerDown(screen.getByLabelText('当前项目的操作'), { button: 0, ctrlKey: false })
    await waitFor(() => {
      expect(screen.getByText('从列表移除')).toBeTruthy()
    })
    fireEvent.click(screen.getByText('从列表移除'))

    await waitFor(() => {
      expect(screen.getByText('从列表移除？')).toBeTruthy()
    })
    fireEvent.click(document.querySelector('[data-lf-active-remove-confirm]') as HTMLElement)

    await waitFor(() => {
      expect(state.removed).toEqual([PROJECT_A])
    })
    // 移除只发了一个动作，没有任何磁盘操作类动作。
    const diskWrites = rpcCalls.filter(
      call =>
        call.actionId === 'files.ops.deletePermanent' ||
        call.actionId === 'files.ops.recycle' ||
        call.actionId === 'files.ops.rename',
    )
    expect(diskWrites).toHaveLength(0)
  })

  it('shows extension-provided toolbar buttons only inside its own workspace', async () => {
    const service = createFolioFilesUiService()
    setFilesUiService(service)
    service.registerExtension(createActiveProjectsFilesExtension('active-projects'))

    installActiveStubs({
      projects: [{ path: PROJECT_A, displayName: '客户A', addedAt: 1, lastOpenedAt: 1 }],
      lastSelectedPath: PROJECT_A,
      tree: { [PROJECT_A]: [] },
    })
    mountActiveWorkspace()

    await waitFor(() => {
      expect(document.querySelector('[data-lf-active-reveal]')).not.toBeNull()
      expect(document.querySelector('[data-lf-active-refresh]')).not.toBeNull()
    })

    // 同一个注册表在文件浏览器里也会被问一次，扩展按 workspaceId 决定不渲染。
    document.body.innerHTML = ''
    const filesService = createFolioFrameService({ View: FrameWorkbench })
    const { createFilesApp } = await import('@folio/base-files-ui/client')
    filesService.registerApp(createFilesApp())
    render(
      <>
        <FolioUiHost />
        <filesService.WorkspaceHost {...({ workspaceId: 'files' } as WorkspaceViewProps)} />
      </>,
    )
    await waitFor(() => {
      expect(document.querySelector('[data-lf-files-main]')).not.toBeNull()
    })
    expect(document.querySelector('[data-lf-active-reveal]')).toBeNull()
  })

  it('navigates the middle pane when a tree node is clicked', async () => {
    installActiveStubs({
      projects: [{ path: PROJECT_A, displayName: '客户A', addedAt: 1, lastOpenedAt: 1 }],
      lastSelectedPath: PROJECT_A,
      tree: {
        [PROJECT_A]: [{ name: '01-素材', path: 'c:\\work\\2024-客户a\\01-素材', hasSubdirs: false }],
      },
    })
    mountActiveWorkspace()

    const node = await waitFor(() => {
      const found = Array.from(
        document.querySelectorAll('[data-lf-active-tree-open]'),
      ).find(el => el.textContent?.includes('01-素材'))
      // 注意用 truthy 而不是 not.toBeNull()：`find` 找不到时返回 undefined，
      // `undefined !== null` 会让断言在第一次尝试就通过，waitFor 就不再重试了。
      expect(found).toBeTruthy()
      return found as HTMLElement
    })
    fireEvent.click(node)

    await waitFor(() => {
      const navigated = rpcCalls.filter(call => call.actionId === 'files.list')
      expect(
        navigated.some(
          call => (call.input as { path?: string }).path === 'c:\\work\\2024-客户a\\01-素材',
        ),
      ).toBe(true)
    })
  })
})
