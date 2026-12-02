// @vitest-environment happy-dom
import fsp from 'node:fs/promises'
import path from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { startWorkspace } from './harness.js'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function renderWorkspace(ctx: Awaited<ReturnType<typeof startWorkspace>>['ctx'], workspaceId: string) {
  ctx.provide('connection', { requestRejection: () => undefined })
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input, 'http://localfolio.test')
    if (url.origin !== 'http://localfolio.test' || !url.pathname.startsWith('/lf/')) {
      throw new Error(`Unexpected workspace request: ${url}`)
    }
    return ctx.folioRuntime.rpc.fetch(new Request(url, init))
  })

  const workspaces = ctx.folioShell.listWorkspaces()
  const MainView = workspaces.find(workspace => workspace.id === workspaceId)?.MainView
  if (!MainView) throw new Error(`Workspace did not register a view: ${workspaceId}`)
  return render(
    <MainView
      workspaceId={workspaceId}
      workspaces={workspaces}
      consumePendingTarget={() => undefined}
      navigateTo={() => {}}
      openFile={() => {}}
      openFloatingPanel={() => {}}
      closeFloatingPanel={() => {}}
    />,
  )
}

it('files renders a local file through the assembled workspace and RPC', async () => {
  const { ctx, dir } = await startWorkspace('files')
  await fsp.writeFile(path.join(dir, 'isolated-workspace.txt'), 'fixture')
  window.localStorage.setItem('folio.files.ui.v1', JSON.stringify({ leftPath: dir, viewMode: 'list' }))
  renderWorkspace(ctx, 'files')
  expect(await screen.findByText('isolated-workspace.txt')).toBeTruthy()
})

it('projects renders its empty library without archive or Eagle', async () => {
  const { ctx } = await startWorkspace('projects')
  renderWorkspace(ctx, 'projects')
  expect(await screen.findByText('尚未导入项目库')).toBeTruthy()
})
