import fsp from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import workbench from '../../bundles/workbench-suite/package.json'
import { startWorkspace } from './harness.js'

const coreActions = {
  files: 'files.list',
  'active-projects': 'active.projects.list',
  'project-canvas': 'projectCanvas.get',
  canvas: 'canvas.boards.list',
  materials: 'materials.catalog.get',
  projects: 'projects.libraries.list',
  monitor: 'tasks.list',
  search: 'search.settings.update',
  tracedraw: 'tracedraw.catalog.get',
} as const

it('covers every product workspace in the suite', () => {
  const workspaceClients = Object.keys(workbench.dependencies)
    .filter(id => /^@folio\/workspace-.+-ui$/.test(id))
    .map(id => id === '@folio/workspace-active-ui' ? 'active-projects' : id.slice(17, -3))
  expect(Object.keys(coreActions).sort()).toEqual(workspaceClients.sort())
})

for (const [workspace, action] of Object.entries(coreActions)) {
  it(`${workspace} starts and serves its core action with only declared dependencies`, async () => {
    const { ctx, dir, enabled } = await startWorkspace(workspace)
    const workspaces = ctx.folioShell.listWorkspaces()
    expect(workspaces.map(item => item.id)).toEqual([workspace])
    expect(enabled().filter(id => /^(feature-|test-)|^bridge-frame-test-ui$/.test(id))).toEqual([])
    const owner = `workspace-${workspace === 'active-projects' ? 'active' : workspace}-`
    const sharedHosts = workspace === 'project-canvas'
      ? ['workspace-active-host', 'workspace-projects-host']
      : []
    expect(enabled().filter(id => id.startsWith('workspace-') && !id.startsWith(owner))).toEqual(sharedHosts)
    if (workspace === 'search') {
      expect(workspaces[0]?.MainView).toBeTypeOf('function')
      expect(ctx.get('folioFrame')).toBeUndefined()
    } else {
      expect(workspaces[0]?.MainView).toBe(ctx.folioFrame.WorkspaceHost)
      expect(ctx.folioFrame.listApps().map(app => app.workspaceId)).toEqual([workspace])
    }

    if (workspace === 'project-canvas') {
      await ctx.folioRuntime.executeAction('active.projects.add', { path: dir })
    }
    const input = workspace === 'project-canvas'
      ? { rootPath: dir }
      : workspace === 'files'
      ? { path: dir }
      : workspace === 'search'
        ? { limit: 20 }
        : {}
    await expect(ctx.folioRuntime.executeAction(action, input)).resolves.toBeTruthy()
    for (const [other, otherAction] of Object.entries(coreActions)) {
      // These two actions belong to capabilities shared with the named workspace.
      if (other === workspace || other === 'files' || other === 'monitor') continue
      if (workspace === 'project-canvas' && (other === 'active-projects' || other === 'projects')) continue
      expect(ctx.folioRuntime.getAction(otherAction), other).toBeUndefined()
    }
  })
}

for (const workspace of ['files', 'active-projects']) {
  it(`${workspace} uses the shared file views and obtains directory contents from base-files-host`, async () => {
    const { ctx, dir, enabled, disable, enable } = await startWorkspace(workspace)
    const { createFilesFrameApp } = await import('../../plugins/base-files-ui/src/client.js')
    const shared = createFilesFrameApp({ workspaceId: 'contract-reference' })
    const [app] = ctx.folioFrame.listApps()
    expect(app?.Main).toBe(shared.Main)
    expect(app?.Right).toBe(shared.Right)
    expect(app?.Status).toBe(shared.Status)
    if (workspace === 'files') expect(app?.Left).toBe(shared.Left)
    else expect(app?.Left).not.toBe(shared.Left)
    expect(enabled()).toContain('base-files-ui')
    expect(enabled()).toContain('base-files-host')

    await fsp.writeFile(path.join(dir, 'shared-listing.txt'), 'workspace fixture')
    const list = () => ctx.folioRuntime.executeAction('files.list', { path: dir })
    const expected = { entries: expect.arrayContaining([expect.objectContaining({ name: 'shared-listing.txt' })]) }
    await expect(list()).resolves.toMatchObject(expected)
    await disable(['base-files-host'])
    expect(ctx.folioRuntime.getAction('files.list')).toBeUndefined()
    if (workspace === 'active-projects') {
      await expect(ctx.folioRuntime.executeAction(coreActions[workspace], {})).resolves.toBeTruthy()
    }
    await enable('base-files-host')
    await expect(list()).resolves.toMatchObject(expected)
  })
}

for (const workspace of ['materials', 'tracedraw'] as const) {
  it(`${workspace} reads the shared global catalog and keeps same-ID projects isolated`, async () => {
    const { ctx, enabled, disable, enable } = await startWorkspace(workspace)
    const other = workspace === 'materials' ? 'tracedraw' : 'materials'
    const otherCatalog = ctx.folioMaterialCatalog.forWorkspace(other)
    const projectId = 'same-project-id'
    await otherCatalog.upsertOption({ scope: 'default', category: 'material', value: 'shared option' })
    await otherCatalog.upsertOption({ scope: 'project', projectId, category: 'material', value: 'other workspace option' })
    const read = () => ctx.folioRuntime.executeAction(coreActions[workspace], { projectId })
    await expect(read()).resolves.toMatchObject({
      defaultOptions: expect.arrayContaining([expect.objectContaining({ value: 'shared option' })]),
      projectOptions: [],
    })
    expect(enabled()).toContain('base-material-forms-ui')
    expect(ctx.folioMaterialForms.Form).toBeTypeOf('function')
    await disable(['base-material-forms-ui'])
    expect(ctx.folioShell.listWorkspaces()).toEqual([])
    await enable('base-material-forms-ui')
    expect(ctx.folioShell.listWorkspaces().map(item => item.id)).toEqual([workspace])
    await disable(['base-material-forms-host'])
    expect(ctx.folioRuntime.getAction(coreActions[workspace])).toBeUndefined()
    await enable('base-material-forms-host')
    await expect(read()).resolves.toMatchObject({
      defaultOptions: expect.arrayContaining([expect.objectContaining({ value: 'shared option' })]),
    })
  })
}

it('tracedraw loads the shared table editor, generates one page and retries a failed open', async () => {
  const { ctx, enabled } = await startWorkspace('tracedraw')
  expect(enabled()).toContain('base-table-editor-ui')
  expect(ctx.folioTableEditor.Editor).toBeTypeOf('function')
  const styleId = 'TPL_MATERIAL_经典蓝'
  const layout = { columns: 2, gapX: 5, gapY: 7, margin: 10 }
  const preview = await ctx.folioRuntime.executeAction('tracedraw.batch.preview', { styleId, count: 3, layout }) as { revision: string }
  expect(preview).toMatchObject({
    width: 865,
    height: 621,
    positions: [{ x: 10, y: 10 }, { x: 435, y: 10 }, { x: 10, y: 314 }],
  })

  Object.assign(ctx.get('mcpManager')!, { list: () => [{ name: 'folio-tracedraw', status: { state: 'connected' } }] })
  let openedPath = ''
  const execute = vi.fn().mockResolvedValueOnce({
    results: [{ result: { isError: true, error: { message: '模拟首次打开失败' } } }],
  }).mockImplementation(async ({ calls }) => {
    expect(calls[0].name).toBe('mcp__folio-tracedraw__open')
    openedPath = JSON.parse(calls[0].arguments).path
    return { results: [{ result: { isError: false, value: { content: [] } } }] }
  })
  Object.assign(ctx.get('tools')!, { execute })

  const task = await ctx.folioRuntime.executeAction('tracedraw.batch.generate', {
    styleId, layout, revision: preview.revision,
    records: [1, 2, 3].map(rowNumber => ({ rowNumber, values: { $标题: `物料 ${rowNumber}` } })),
  }) as { id: string }
  await vi.waitFor(() => expect(ctx.folioTasks.getTask(task.id)).toMatchObject({
    status: 'failed',
    error: '模拟首次打开失败',
  }), { timeout: 5000 })
  const retry = await ctx.folioTasks.retryTaskItems(task.id)
  expect(retry.task?.retryOf).toBe(task.id)
  await vi.waitFor(() => expect(ctx.folioTasks.getTask(retry.task!.id)).toMatchObject({ status: 'completed', error: null }), { timeout: 5000 })
  expect(execute).toHaveBeenCalledTimes(2)
  const document = JSON.parse(gunzipSync(await fsp.readFile(openedPath)).toString('utf8'))
  expect(document.pages).toHaveLength(1)
  expect(document.pages[0].layers[0].shapes).toHaveLength(3)
})

describe('projects optional extensions', () => {
  for (const [feature, extension, action] of [
    ['feature-archive-ui', 'feature-archive', 'archive.tool.status'],
    ['feature-thumbs-eagle-ui', 'feature-thumbs-eagle', 'thumbs.eagle.status'],
  ] as const) {
    it(`attaches and removes ${feature} without interrupting Project Library`, async () => {
      const { ctx, enable, disable } = await startWorkspace('projects')
      expect(ctx.folioProjects.listExtensions()).toEqual([])
      expect(ctx.folioRuntime.getAction(action)).toBeUndefined()
      const added = await enable(feature)
      expect(ctx.folioProjects.listExtensions().map(item => item.id)).toEqual([extension])
      expect(ctx.folioRuntime.getAction(action)).toBeDefined()
      if (extension === 'feature-thumbs-eagle') {
        expect(ctx.folioThumbs.listProviders().map(item => item.id)).toContain('eagle')
        expect(ctx.folioRuntime.getAction('archive.tool.status')).toBeUndefined()
      }
      await disable(added)
      expect(ctx.folioProjects.listExtensions()).toEqual([])
      expect(ctx.folioRuntime.getAction(action)).toBeUndefined()
      expect(ctx.folioThumbs.listProviders().map(item => item.id)).not.toContain('eagle')
      await expect(ctx.folioRuntime.executeAction(coreActions.projects, {})).resolves.toMatchObject({
        libraries: [],
        projects: [],
      })
    })
  }
})

it('monitor reads the task submitted to the shared service without loading its producer workspace', async () => {
  const { ctx, disable } = await startWorkspace('monitor')
  const task = ctx.folioTasks.enqueue({
    scope: 'materials',
    title: 'Shared task fixture',
    run: async () => 'completed',
  })
  await task.done
  await expect(ctx.folioRuntime.executeAction(coreActions.monitor, { scope: 'materials' })).resolves.toMatchObject({
    tasks: [expect.objectContaining({ id: task.id, status: 'completed' })],
  })
  expect(ctx.folioRuntime.getAction(coreActions.materials)).toBeUndefined()
  await disable(['base-tasks-host'])
  expect(ctx.folioRuntime.getAction(coreActions.monitor)).toBeUndefined()
})

it('canvas removes the optional Eagle link provider while preserving board actions', async () => {
  const { ctx, enable, disable } = await startWorkspace('canvas')
  expect(ctx.folioCanvas.listLinkSources()).toEqual([])
  const added = await enable('feature-canvas-eagle-ui')
  expect(ctx.folioCanvas.listLinkSources().map(item => item.id)).toEqual(['canvas.eagle-links'])
  expect(ctx.folioRuntime.getAction('canvas.eagle.resolveById')).toBeDefined()
  await disable(added)
  expect(ctx.folioCanvas.listLinkSources()).toEqual([])
  expect(ctx.folioRuntime.getAction('canvas.eagle.resolveById')).toBeUndefined()
  await expect(ctx.folioRuntime.executeAction(coreActions.canvas, {})).resolves.toBeTruthy()
})
