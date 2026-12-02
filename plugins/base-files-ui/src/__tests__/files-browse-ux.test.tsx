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

function viewport(): HTMLElement {
  return document.querySelector('[data-lf-files-viewport="left"]') as HTMLElement
}

function setRect(
  element: HTMLElement,
  rect: { left: number; top: number; width: number; height: number },
): void {
  element.getBoundingClientRect = () =>
    ({
      left: rect.left,
      top: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      width: rect.width,
      height: rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => rect,
    }) as DOMRect
}

describe('@folio/workspace-files-ui sidebar & pane browsing', () => {
  beforeEach(installFilesHarness)
  afterEach(teardownFilesHarness)

  it('collapses and expands every sidebar section, remembering the state locally', async () => {
    mountWorkspace()
    await waitFor(() => {
      expect(findByDataAttr('data-lf-quick-folder', 'C:\\Data')).not.toBeNull()
    })

    fireEvent.click(document.querySelector('[data-lf-sidebar-section-toggle="quick-folders"]')!)
    await waitFor(() => {
      expect(findByDataAttr('data-lf-quick-folder', 'C:\\Data')).toBeNull()
    })
    const stored = JSON.parse(
      window.localStorage.getItem('folio.files.sidebar.sections.v1') ?? '{}',
    ) as Record<string, boolean>
    expect(stored['quick-folders']).toBe(false)

    fireEvent.click(document.querySelector('[data-lf-sidebar-section-toggle="quick-folders"]')!)
    await waitFor(() => {
      expect(findByDataAttr('data-lf-quick-folder', 'C:\\Data')).not.toBeNull()
    })

    // 收藏夹 / 标签 / 驱动器 / 文件树同样有独立的折叠标题。
    for (const sectionId of ['favorites', 'tags', 'drives', 'tree']) {
      expect(
        document.querySelector(`[data-lf-sidebar-section-toggle="${sectionId}"]`),
      ).not.toBeNull()
    }
  })

  it('adds, edits, and removes quick folders from the manager dialog', async () => {
    mountWorkspace()
    await waitFor(() => {
      expect(findByDataAttr('data-lf-quick-folder', 'C:\\Data')).not.toBeNull()
    })

    fireEvent.click(document.querySelector('[data-lf-quick-manage]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-quick-folders-dialog]')).not.toBeNull()
    })

    // 新增
    fireEvent.change(document.querySelector('[data-lf-quick-folder-add-name]')!, {
      target: { value: '素材库' },
    })
    fireEvent.change(document.querySelector('[data-lf-quick-folder-add-path]')!, {
      target: { value: 'D:\\素材库' },
    })
    fireEvent.click(document.querySelector('[data-lf-quick-folder-add]')!)
    await waitFor(() => {
      expect(
        rpcCalls.some(
          call =>
            call.actionId === 'files.prefs.quick.add' &&
            (call.input as { path?: string }).path === 'D:\\素材库',
        ),
      ).toBe(true)
      expect(document.body.textContent).toContain('D:\\素材库')
    })

    // 编辑系统项的显示名称与路径
    fireEvent.click(document.querySelector('[data-lf-quick-folder-edit="home"]')!)
    const nameInput = document.querySelector(
      '[data-lf-quick-folder-edit-name="home"]',
    ) as HTMLInputElement
    const pathInput = document.querySelector(
      '[data-lf-quick-folder-edit-path="home"]',
    ) as HTMLInputElement
    fireEvent.change(nameInput, { target: { value: '工作根目录' } })
    fireEvent.change(pathInput, { target: { value: 'C:\\Data\\SubFolder' } })
    fireEvent.click(document.querySelector('[data-lf-quick-folder-save="home"]')!)
    await waitFor(() => {
      expect(
        rpcCalls.some(
          call =>
            call.actionId === 'files.prefs.quick.update' &&
            (call.input as { id?: string }).id === 'home',
        ),
      ).toBe(true)
      const row = document.querySelector('[data-lf-quick-folder-row="home"]')
      expect(row?.textContent).toContain('工作根目录')
      expect(row?.textContent).toContain('C:\\Data\\SubFolder')
    })

    // 删除自定义项
    const customRow = document.querySelector('[data-lf-quick-folder-row^="custom:"]')
    const customId = customRow?.getAttribute('data-lf-quick-folder-row') ?? ''
    fireEvent.click(document.querySelector(`[data-lf-quick-folder-remove="${customId}"]`)!)
    await waitFor(() => {
      expect(document.querySelector(`[data-lf-quick-folder-row="${customId}"]`)).toBeNull()
    })

    fireEvent.click(screen.getByRole('button', { name: '完成' }))
    await waitFor(() => {
      expect(document.querySelector('[data-lf-quick-folders-dialog]')).toBeNull()
    })
  })

  it('hides and restores network drives from the drives section header', async () => {
    mountWorkspace()
    await waitFor(() => {
      expect(findByDataAttr('data-lf-drive', 'W:')).not.toBeNull()
    })

    fireEvent.click(document.querySelector('[data-lf-drive-network-toggle]')!)
    await waitFor(() => {
      expect(findByDataAttr('data-lf-drive', 'W:')).toBeNull()
      expect(document.body.textContent).toContain('已隐藏 1 个网络驱动器')
    })
    expect(
      rpcCalls.some(
        call =>
          call.actionId === 'files.prefs.networkDrives' &&
          (call.input as { hidden?: boolean }).hidden === true,
      ),
    ).toBe(true)

    fireEvent.click(document.querySelector('[data-lf-drive-network-toggle]')!)
    await waitFor(() => {
      expect(findByDataAttr('data-lf-drive', 'W:')).not.toBeNull()
    })
  })

  it('navigates to the parent folder when double-clicking blank space in the file view', async () => {
    mountWorkspace()
    await waitFor(() => {
      expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')).not.toBeNull()
    })

    fireEvent.doubleClick(viewport(), { clientX: 600, clientY: 400 })

    await waitFor(() => {
      expect(
        rpcCalls.some(
          call =>
            call.actionId === 'files.list' &&
            (call.input as { path?: string }).path === 'C:\\',
        ),
      ).toBe(true)
    })
  })

  it('restores a selection on back and reveals the child on going up', async () => {
    mountWorkspace()
    const heroPath = 'C:\\Data\\hero.png'
    const childPath = 'C:\\Data\\SubFolder'
    const hero = await waitFor(() => {
      const item = findByDataAttr('data-lf-file-item', heroPath)
      expect(item).not.toBeNull()
      return item!
    })
    fireEvent.click(hero)
    fireEvent.doubleClick(findByDataAttr('data-lf-file-item', childPath)!)
    await waitFor(() => {
      expect(findByDataAttr('data-lf-file-item', heroPath)).toBeNull()
    })

    fireEvent.keyDown(paneSection(), { key: 'ArrowLeft', altKey: true })
    await waitFor(() => {
      expect(findByDataAttr('data-lf-file-item', heroPath)?.getAttribute('data-selected')).toBe('true')
    })

    fireEvent.doubleClick(findByDataAttr('data-lf-file-item', childPath)!)
    await waitFor(() => expect(findByDataAttr('data-lf-file-item', heroPath)).toBeNull())
    fireEvent.keyDown(paneSection(), { key: 'ArrowUp', altKey: true })
    await waitFor(() => {
      expect(findByDataAttr('data-lf-file-item', childPath)?.getAttribute('data-selected')).toBe('true')
    })
  })

  it('previews a file with Space and steps to the next item from the dialog', async () => {
    mountWorkspace()
    const hero = await waitFor(() => {
      const item = findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')
      expect(item).not.toBeNull()
      return item!
    })
    fireEvent.click(hero)
    fireEvent.keyDown(hero, { key: ' ' })
    const dialog = await screen.findByRole('dialog', { name: 'hero.png' })
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    await screen.findByRole('dialog', { name: 'readme.md' })
  })

  it('pins the current directory and keeps staged items after navigation', async () => {
    mountWorkspace()
    const hero = await waitFor(() => {
      const item = findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')
      expect(item).not.toBeNull()
      return item!
    })
    fireEvent.click(screen.getByRole('button', { name: '固定当前目录标签' }))
    const tab = await screen.findByRole('button', { name: 'Data' })
    expect(tab.getAttribute('aria-current')).toBe('location')

    fireEvent.click(hero)
    fireEvent.click(screen.getByRole('button', { name: '加入暂存' }))
    fireEvent.doubleClick(findByDataAttr('data-lf-file-item', 'C:\\Data\\SubFolder')!)
    await waitFor(() => {
      expect(tab.getAttribute('aria-current')).toBeNull()
      expect(screen.getByRole('button', { name: '移出暂存 hero.png' })).toBeTruthy()
    })

    fireEvent.click(tab)
    await waitFor(() => expect(tab.getAttribute('aria-current')).toBe('location'))
  })

  it('multi-selects visible entries with a marquee dragged on blank space', async () => {
    mountWorkspace()
    const folder = await waitFor(() => {
      const element = findByDataAttr('data-lf-file-item', 'C:\\Data\\SubFolder')
      expect(element).not.toBeNull()
      return element!
    })
    const hero = findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')!
    const readme = findByDataAttr('data-lf-file-item', 'C:\\Data\\readme.md')!

    const pane = paneSection()
    const scroll = viewport()
    setRect(pane, { left: 0, top: 0, width: 900, height: 600 })
    setRect(scroll, { left: 0, top: 50, width: 900, height: 550 })
    Object.defineProperty(scroll, 'clientWidth', { value: 900, configurable: true })
    Object.defineProperty(scroll, 'clientHeight', { value: 550, configurable: true })
    setRect(folder, { left: 10, top: 60, width: 100, height: 120 })
    setRect(hero, { left: 120, top: 60, width: 100, height: 120 })
    setRect(readme, { left: 230, top: 60, width: 100, height: 120 })

    fireEvent.pointerDown(scroll, { button: 0, clientX: 5, clientY: 55 })
    fireEvent.pointerMove(pane, { clientX: 150, clientY: 200 })
    fireEvent.pointerUp(pane, { clientX: 150, clientY: 200 })

    await waitFor(() => {
      expect(hero.getAttribute('data-selected')).toBe('true')
      expect(folder.getAttribute('data-selected')).toBe('true')
      expect(readme.getAttribute('data-selected')).toBeNull()
    })
  })

  it('passes every selected path to the native Windows context menu', async () => {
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

    const hero = await waitFor(() => {
      const element = findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')
      expect(element).not.toBeNull()
      return element!
    })
    const readme = findByDataAttr('data-lf-file-item', 'C:\\Data\\readme.md')!

    fireEvent.click(hero)
    fireEvent.click(readme, { ctrlKey: true })
    await waitFor(() => {
      expect(hero.getAttribute('data-selected')).toBe('true')
      expect(readme.getAttribute('data-selected')).toBe('true')
    })

    fireEvent.contextMenu(hero, { clientX: 120, clientY: 96 })
    const shellItem = await waitFor(() => {
      const element = document.querySelector(
        '[data-lf-fallback-menuitem="files.shell-menu"]',
      ) as HTMLButtonElement | null
      expect(element).not.toBeNull()
      return element!
    })
    expect(shellItem.disabled).toBe(false)
    expect(shellItem.textContent).toContain('2 项')

    fireEvent.click(shellItem)
    await waitFor(() => {
      const shellCall = rpcCalls.find(call => call.actionId === 'files.shell.contextMenu')
      expect(shellCall?.input).toMatchObject({
        path: 'C:\\Data\\hero.png',
        paths: ['C:\\Data\\hero.png', 'C:\\Data\\readme.md'],
      })
    })
  })
})




