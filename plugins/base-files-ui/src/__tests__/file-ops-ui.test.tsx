// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import {
  FallbackContextMenuHost,
  createFallbackMenuStore,
  createFolioInteractionsService,
} from '../../../bridge-dsh-interactions-ui/src/client.js'
import {
  findByDataAttr,
  installFilesHarness,
  mountWorkspace,
  rpcCalls,
  teardownFilesHarness,
} from './helpers/files-harness.js'

function paneSection(): HTMLElement {
  return document.querySelector('[data-lf-files-pane="left"]') as HTMLElement
}

async function waitForEntry(path: string): Promise<HTMLElement> {
  return waitFor(() => {
    const element = findByDataAttr('data-lf-file-item', path)
    expect(element).not.toBeNull()
    return element!
  })
}

describe('@folio/workspace-files-ui file operations', () => {
  beforeEach(installFilesHarness)
  afterEach(teardownFilesHarness)

  it('supports ctrl/shift multi-select, select-all, and a batch delete with confirmation', async () => {
    mountWorkspace()
    const hero = await waitForEntry('C:\\Data\\hero.png')
    const readme = await waitForEntry('C:\\Data\\readme.md')

    fireEvent.click(hero)
    fireEvent.click(readme, { ctrlKey: true })
    await waitFor(() => {
      expect(
        document.querySelector('[data-lf-inspector-multi]')?.getAttribute('data-lf-inspector-multi'),
      ).toBe('2')
      expect(document.querySelector('[data-lf-files-selection-summary]')?.textContent).toContain(
        '已选 2 项',
      )
    })

    fireEvent.keyDown(paneSection(), { key: 'a', ctrlKey: true })
    await waitFor(() => {
      expect(
        document.querySelector('[data-lf-inspector-multi]')?.getAttribute('data-lf-inspector-multi'),
      ).toBe('3')
    })

    fireEvent.keyDown(paneSection(), { key: 'Delete' })
    await waitFor(() => {
      expect(document.querySelector('[data-lf-file-ops-dialog="delete"]')).not.toBeNull()
    })
    fireEvent.click(document.querySelector('[data-lf-ops-delete-confirm]')!)
    await waitFor(() => {
      expect(
        rpcCalls.some(
          call =>
            call.actionId === 'files.ops.recycle' &&
            Array.isArray((call.input as { paths?: string[] }).paths) &&
            (call.input as { paths: string[] }).paths.length === 3,
        ),
      ).toBe(true)
    })
  })

  it('renames with F2 and creates folders with Ctrl+Shift+N through real dialogs', async () => {
    mountWorkspace()
    const hero = await waitForEntry('C:\\Data\\hero.png')
    fireEvent.click(hero)

    fireEvent.keyDown(paneSection(), { key: 'F2' })
    await waitFor(() => {
      expect(document.querySelector('[data-lf-file-ops-dialog="name"]')).not.toBeNull()
    })
    const nameInput = document.querySelector('[data-lf-ops-name-input]') as HTMLInputElement
    expect(nameInput.value).toBe('hero.png')
    fireEvent.change(nameInput, { target: { value: 'cover.png' } })
    fireEvent.click(document.querySelector('[data-lf-ops-name-submit]')!)
    await waitFor(() => {
      expect(
        rpcCalls.some(
          call =>
            call.actionId === 'files.ops.rename' &&
            (call.input as { newName?: string }).newName === 'cover.png',
        ),
      ).toBe(true)
    })

    fireEvent.keyDown(paneSection(), { key: 'n', ctrlKey: true, shiftKey: true })
    await waitFor(() => {
      expect(document.querySelector('[data-lf-file-ops-dialog="name"]')).not.toBeNull()
    })
    const folderInput = document.querySelector('[data-lf-ops-name-input]') as HTMLInputElement
    fireEvent.change(folderInput, { target: { value: '新建目录' } })
    fireEvent.click(document.querySelector('[data-lf-ops-name-submit]')!)
    await waitFor(() => {
      expect(
        rpcCalls.some(
          call =>
            call.actionId === 'files.ops.createFolder' &&
            (call.input as { name?: string }).name === '新建目录',
        ),
      ).toBe(true)
    })
  })

  it('batch-renames the selection with a template preview', async () => {
    mountWorkspace()
    const hero = await waitForEntry('C:\\Data\\hero.png')
    const readme = await waitForEntry('C:\\Data\\readme.md')
    fireEvent.click(hero)
    fireEvent.click(readme, { ctrlKey: true })

    fireEvent.click(screen.getByRole('button', { name: '批量重命名' }))
    await waitFor(() => {
      expect(document.querySelector('[data-lf-file-ops-dialog="batch-rename"]')).not.toBeNull()
    })
    const pattern = document.querySelector('[data-lf-ops-batch-pattern]') as HTMLInputElement
    fireEvent.change(pattern, { target: { value: 'shot-{nn}.{ext}' } })
    fireEvent.click(document.querySelector('[data-lf-ops-batch-rename-submit]')!)
    await waitFor(() => {
      expect(
        rpcCalls.some(
          call =>
            call.actionId === 'files.ops.batchRename' &&
            (call.input as { pattern?: string }).pattern === 'shot-{nn}.{ext}',
        ),
      ).toBe(true)
    })
  })

  it('searches the current folder recursively and renders a search pane', async () => {
    mountWorkspace()
    await waitForEntry('C:\\Data\\hero.png')

    fireEvent.click(document.querySelector('[data-lf-files-search="left"]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-file-ops-dialog="search"]')).not.toBeNull()
    })
    const input = document.querySelector('[data-lf-ops-search-input]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'nested' } })
    fireEvent.click(document.querySelector('[data-lf-ops-search-submit]')!)

    await waitFor(() => {
      expect(
        rpcCalls.some(
          call =>
            call.actionId === 'files.search' &&
            (call.input as { query?: string }).query === 'nested' &&
            (call.input as { rootPath?: string }).rootPath === 'C:\\Data',
        ),
      ).toBe(true)
      expect(document.querySelector('[data-lf-pane-search-header="left"]')?.textContent).toContain(
        '搜索：nested',
      )
      expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\SubFolder\\nested.jpg')).not.toBeNull()
    })
  })

  it('opens the properties dialog, computes folder stats and hashes files', async () => {
    mountWorkspace()
    const subfolder = await waitForEntry('C:\\Data\\SubFolder')
    fireEvent.click(subfolder)
    fireEvent.click(document.querySelector('[data-lf-inspector-properties]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-file-ops-dialog="properties"]')).not.toBeNull()
    })
    fireEvent.click(document.querySelector('[data-lf-ops-folder-stats]')!)
    await waitFor(() => {
      expect(
        rpcCalls.some(
          call =>
            call.actionId === 'files.ops.properties' &&
            (call.input as { includeFolderStats?: boolean }).includeFolderStats === true,
        ),
      ).toBe(true)
      expect(document.querySelector('[data-lf-file-ops-dialog="properties"]')?.textContent).toContain(
        '2 个文件',
      )
    })
  })

  it('exposes copy/cut/delete/rename/properties and pane creation actions in the bridged menu', async () => {
    const fallbackMenu = createFallbackMenuStore()
    const interactions = createFolioInteractionsService({
      resolveContextMenus: () => undefined,
      resolveFileDrag: () => undefined,
      resolveFileActions: () => ({
        canSaveAs: false,
        save: vi.fn(async () => undefined),
        copyImage: vi.fn(async () => {}),
      }),
      fallbackMenu,
    })
    mountWorkspace(interactions, <FallbackContextMenuHost store={fallbackMenu} onError={() => {}} />)

    const hero = await waitForEntry('C:\\Data\\hero.png')
    fireEvent.contextMenu(hero, { clientX: 80, clientY: 80 })
    await waitFor(() => {
      expect(document.querySelector('[data-lf-fallback-menuitem="files.copy"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.cut"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.delete"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.rename"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.properties"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.terminal"]')).not.toBeNull()
    })

    fireEvent.click(document.querySelector('[data-lf-fallback-menuitem="files.copy"]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-fallback-menuitem="files.copy"]')).toBeNull()
    })

    fireEvent.contextMenu(paneSection(), { clientX: 20, clientY: 20 })
    await waitFor(() => {
      expect(document.querySelector('[data-lf-fallback-menuitem="files.pane.new-folder"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.pane.paste"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.pane.shell-menu"]')).not.toBeNull()
    })
    fireEvent.click(document.querySelector('[data-lf-fallback-menuitem="files.pane.shell-menu"]')!)
    await waitFor(() => {
      const shellCall = rpcCalls.find(call => call.actionId === 'files.shell.contextMenu')
      expect(shellCall?.input).toMatchObject({ path: 'C:\\Data', background: true })
    })

    fireEvent.contextMenu(paneSection(), { clientX: 20, clientY: 20 })
    await waitFor(() => {
      expect(document.querySelector('[data-lf-fallback-menuitem="files.pane.paste"]')).not.toBeNull()
    })
    fireEvent.click(document.querySelector('[data-lf-fallback-menuitem="files.pane.paste"]')!)
    await waitFor(() => {
      expect(rpcCalls.some(call => call.actionId === 'files.ops.planTransfer')).toBe(true)
    })
  })
})
