// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { dispatchFolioTopic } from '@folio/base-contract/rpc'
import {
  FallbackContextMenuHost,
  createFallbackMenuStore,
  createFolioInteractionsService,
} from '../../../bridge-dsh-interactions-ui/src/client.js'
import type { DshFileDragLike } from '../../../bridge-dsh-interactions-ui/src/dsh-adapters.js'
import { filterEntries, formatBytes, groupEntries, sortEntries } from '../format.js'
import type { DirChildGroup, FileEntry, FileMetaRecord } from '../types.js'
import {
  NOW,
  findByDataAttr,
  installFilesHarness,
  makeEntry,
  mountWorkspace,
  rpcCalls,
  teardownFilesHarness,
  writeTextMock,
} from './helpers/files-harness.js'

describe('format & grouping helpers', () => {
  it('formats sizes, filters, sorts, and groups by time, type, name, rating, and parent-child', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1536)).toBe('1.5 KB')

    const entries: FileEntry[] = [
      makeEntry({ name: 'Photos', isDir: true, category: 'folder', mtimeMs: NOW }),
      makeEntry({
        name: 'sunset.png',
        ext: '.png',
        category: 'image',
        mime: 'image/png',
        size: 4096,
        mtimeMs: NOW - 86_400_000,
        thumbSupported: true,
      }),
      makeEntry({
        name: '2026-plan.md',
        ext: '.md',
        category: 'document',
        size: 512,
        mtimeMs: NOW - 3 * 86_400_000,
      }),
      makeEntry({
        name: '笔记.txt',
        ext: '.txt',
        category: 'document',
        size: 256,
        mtimeMs: NOW - 400 * 86_400_000,
      }),
    ]

    const metaMap: Record<string, FileMetaRecord> = {
      'c:\\data\\sunset.png': {
        path: 'C:\\Data\\sunset.png',
        rating: 5,
        tagIds: [],
        note: '',
        updatedAt: NOW,
      },
      'c:\\data\\2026-plan.md': {
        path: 'C:\\Data\\2026-plan.md',
        rating: 2,
        tagIds: [],
        note: '',
        updatedAt: NOW,
      },
    }

    expect(filterEntries(entries, 'sun', 'all').map(e => e.name)).toEqual(['sunset.png'])
    expect(filterEntries(entries, '', 'document').map(e => e.name)).toEqual([
      '2026-plan.md',
      '笔记.txt',
    ])
    expect(filterEntries(entries, '', 'all', metaMap, 4).map(e => e.name)).toEqual(['sunset.png'])
    expect(sortEntries(entries, 'size', 'desc').map(e => e.name)).toEqual([
      'Photos',
      'sunset.png',
      '2026-plan.md',
      '笔记.txt',
    ])
    expect(
      sortEntries(entries, 'rating', 'desc', false, metaMap)
        .slice(0, 2)
        .map(e => e.name),
    ).toEqual(['sunset.png', '2026-plan.md'])

    const byTime = groupEntries(entries, 'time', [], 'name', 'asc', '', 'all', new Date(NOW))
    expect(byTime.map(g => g.title)).toEqual(['今天', '昨天', '本周', '更早'])

    const byType = groupEntries(entries, 'type', [], 'name', 'asc', '', 'all', new Date(NOW))
    expect(byType.map(g => g.title)).toEqual(['文件夹', '图片', '文档'])

    const byName = groupEntries(entries, 'name', [], 'name', 'asc', '', 'all', new Date(NOW))
    expect(byName.map(g => g.title)).toEqual(['0-9', 'P', 'S', '中文与符号'])

    const childGroups: DirChildGroup[] = [
      {
        folderName: 'Photos',
        folderPath: 'C:\\Data\\Photos',
        entries: [
          makeEntry({
            name: 'inside.png',
            path: 'C:\\Data\\Photos\\inside.png',
            ext: '.png',
            category: 'image',
          }),
        ],
        totalChildren: 1,
        truncated: false,
      },
    ]
    const byParent = groupEntries(entries, 'parent', childGroups, 'name', 'asc', '', 'all', new Date(NOW))
    expect(byParent.map(g => g.title)).toEqual(['当前目录文件', 'Photos'])
    expect(byParent[1]?.entries.map(e => e.name)).toEqual(['inside.png'])

    // Tag mode parent grouping derives groups directly from aggregated entries
    const tagEntries = [
      makeEntry({ name: 'a.png', path: 'C:\\Work\\a.png', ext: '.png', category: 'image' }),
      makeEntry({ name: 'b.png', path: 'C:\\Archive\\b.png', ext: '.png', category: 'image' }),
    ]
    const byTagParent = groupEntries(
      tagEntries,
      'parent',
      [],
      'name',
      'asc',
      '',
      'all',
      new Date(NOW),
      undefined,
      0,
      'tag',
    )
    expect(byTagParent.map(g => g.title)).toEqual(['Archive', 'Work'])
  })
})

describe('@folio/workspace-files-ui integration', () => {
  beforeEach(installFilesHarness)
  afterEach(teardownFilesHarness)

  it('renders sidebar roots, tree expansion, dual-pane, view/filter/group controls, and right inspector actions', async () => {
    mountWorkspace()

    await waitFor(() => {
      expect(screen.getByText('hero.png')).toBeTruthy()
      expect(findByDataAttr('data-lf-quick-folder', 'C:\\Data')).not.toBeNull()
    })

    // Sidebar quick folders & drives
    expect(findByDataAttr('data-lf-drive', 'C:')?.textContent).toContain('60%')

    // Expand drive in file tree
    const treeToggle = findByDataAttr('data-lf-tree-toggle', 'C:\\') as HTMLButtonElement
    fireEvent.click(treeToggle)
    await waitFor(() => {
      expect(findByDataAttr('data-lf-tree-select', 'C:\\Data\\SubFolder')).not.toBeNull()
    })

    // Select hero.png and verify right inspector metadata, copy path, and explorer reveal
    fireEvent.click(findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-files-inspector]')?.textContent).toContain('1920 × 1080')
    })

    fireEvent.click(document.querySelector('[data-lf-inspector-copy-path]')!)
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith('C:\\Data\\hero.png')
    })

    fireEvent.click(document.querySelector('[data-lf-inspector-reveal]')!)
    await waitFor(() => {
      expect(rpcCalls.some(c => c.actionId === 'files.reveal')).toBe(true)
    })

    // Collapse & reopen right inspector using frame control
    fireEvent.click(document.querySelector('[data-lf-frame-collapse-right]')!)
    expect(document.querySelector('[data-lf-frame-right]')).toBeNull()
    fireEvent.click(document.querySelector('[data-lf-frame-right-rail]')!)
    expect(document.querySelector('[data-lf-frame-right]')).not.toBeNull()

    // Filter files in left pane
    const filterInput = document.querySelector('[data-lf-files-filter="left"]') as HTMLInputElement
    fireEvent.change(filterInput, { target: { value: 'readme' } })
    expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')).toBeNull()
    expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\readme.md')).not.toBeNull()
    fireEvent.change(filterInput, { target: { value: '' } })

    // Adjust the card-size slider and verify the tile geometry follows it
    const gridSlider = document.querySelector('[data-lf-files-grid-size="left"]') as HTMLInputElement
    fireEvent.change(gridSlider, { target: { value: '192' } })
    expect(gridSlider.value).toBe('192')
    const tile = document.querySelector('[data-lf-collection-item]') as HTMLElement
    expect(tile.style.width).toBe('223px')

    fireEvent.click(document.querySelector('[data-lf-files-view-list="left"]')!)
    expect(document.querySelector('[data-lf-files-list="left"]')).not.toBeNull()
    expect(document.querySelector('[data-lf-files-list-header="left"]')).not.toBeNull()
    fireEvent.click(document.querySelector('[data-lf-files-view-waterfall="left"]')!)
    expect(document.querySelector('[data-lf-files-waterfall="left"]')).not.toBeNull()
    fireEvent.click(document.querySelector('[data-lf-files-view-equal="left"]')!)
    expect(document.querySelector('[data-lf-files-equal="left"]')).not.toBeNull()
    fireEvent.click(document.querySelector('[data-lf-files-view-grid="left"]')!)

    // Editable path navigation + back/forward
    fireEvent.click(document.querySelector('[data-lf-files-edit-path="left"]')!)
    const pathInput = document.querySelector('[data-lf-files-path-input="left"]') as HTMLInputElement
    fireEvent.change(pathInput, { target: { value: 'C:\\Data\\SubFolder' } })
    fireEvent.submit(pathInput.closest('form')!)

    await waitFor(() => {
      expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\SubFolder\\nested.jpg')).not.toBeNull()
    })

    fireEvent.click(document.querySelector('[data-lf-files-back="left"]')!)
    await waitFor(() => {
      expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')).not.toBeNull()
    })
    fireEvent.click(document.querySelector('[data-lf-files-forward="left"]')!)
    await waitFor(() => {
      expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\SubFolder\\nested.jpg')).not.toBeNull()
    })

    // Up navigation back to C:\Data
    fireEvent.click(document.querySelector('[data-lf-files-up="left"]')!)
    await waitFor(() => {
      expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')).not.toBeNull()
    })

    // Toggle dual pane
    fireEvent.click(document.querySelector('[data-lf-files-dual-toggle]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-files-pane="right"]')).not.toBeNull()
    })
  })

  it('supports grouped folder favorites, inspector ratings/tags/notes, tag manager, and tag aggregation view', async () => {
    mountWorkspace()

    await waitFor(() => {
      expect(screen.getByText('hero.png')).toBeTruthy()
      expect(findByDataAttr('data-lf-sidebar-tag', 'tag_existing')).not.toBeNull()
    })

    // 1. Add current folder to Favorites from sidebar and manage groups in dialog
    fireEvent.click(document.querySelector('[data-lf-fav-add-current]')!)
    await waitFor(() => {
      expect(findByDataAttr('data-lf-favorite-item', 'C:\\Data')).not.toBeNull()
    })

    fireEvent.click(document.querySelector('[data-lf-fav-manage]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-favorites-dialog]')).not.toBeNull()
    })

    const newGrpInput = document.querySelector('[data-lf-fav-new-group-input]') as HTMLInputElement
    fireEvent.change(newGrpInput, { target: { value: '素材分组' } })
    fireEvent.click(document.querySelector('[data-lf-fav-new-group-submit]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-fav-group-select="grp_2"]')?.textContent).toBe(
        '素材分组',
      )
    })
    fireEvent.click(screen.getByRole('button', { name: '完成' }))

    // 2. Select hero.png and set star rating, quick-create tag, and save note in Right Inspector
    fireEvent.click(findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-inspector-meta]')).not.toBeNull()
    })

    fireEvent.click(document.querySelector('[data-lf-inspector-star="4"]')!)
    await waitFor(() => {
      expect(
        findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')?.querySelector(
          '[data-lf-entry-rating="4"]',
        ),
      ).not.toBeNull()
    })

    const tagInput = document.querySelector('[data-lf-inspector-tag-input]') as HTMLInputElement
    fireEvent.change(tagInput, { target: { value: '精选封面' } })
    fireEvent.click(document.querySelector('[data-lf-inspector-tag-quick-create]')!)

    await waitFor(() => {
      expect(findByDataAttr('data-lf-sidebar-tag', 'tag_2')?.textContent).toContain('精选封面')
    })

    const noteBox = document.querySelector('[data-lf-inspector-note]') as HTMLTextAreaElement
    fireEvent.change(noteBox, { target: { value: '首页轮播主图' } })
    fireEvent.blur(noteBox)

    await waitFor(() => {
      expect(
        rpcCalls.some(
          c =>
            c.actionId === 'files.meta.set' &&
            (c.input as { note?: string }).note === '首页轮播主图',
        ),
      ).toBe(true)
    })

    // 3. Open Tag Manager Dialog and create/delete a temporary tag
    fireEvent.click(document.querySelector('[data-lf-tags-manage]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-tag-manager-dialog]')).not.toBeNull()
    })

    const mgrInput = document.querySelector('[data-lf-tag-manager-new-name]') as HTMLInputElement
    fireEvent.change(mgrInput, { target: { value: '临时归档' } })
    fireEvent.click(document.querySelector('[data-lf-tag-manager-create]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-tag-manager-item="tag_3"]')).not.toBeNull()
    })

    fireEvent.click(document.querySelector('[data-lf-tag-delete="tag_3"]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-tag-manager-item="tag_3"]')).toBeNull()
    })
    fireEvent.click(screen.getByRole('button', { name: '完成' }))

    // 4. Click tag in Left Sidebar to open Tag Aggregation View in Center Pane, then navigate Back
    fireEvent.click(findByDataAttr('data-lf-sidebar-tag', 'tag_2')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-pane-tag-header="left"]')?.textContent).toContain(
        '精选封面',
      )
      expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')).not.toBeNull()
      expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\readme.md')).toBeNull()
    })

    fireEvent.click(document.querySelector('[data-lf-files-back="left"]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-files-breadcrumbs="left"]')).not.toBeNull()
      expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\readme.md')).not.toBeNull()
    })
  })

  it('supports bridged context menu actions and native file drag on entries', async () => {
    const fallbackMenu = createFallbackMenuStore()
    const startMock = vi.fn(() => false)
    const releaseMock = vi.fn()
    const prepareMock = vi.fn(async () => ({
      start: startMock,
      release: releaseMock,
    }))
    const fileDrag: DshFileDragLike = {
      actions: {
        prepare: prepareMock,
        reportFailure: vi.fn(),
      },
      read: () => undefined,
    }
    const copyImageMock = vi.fn(async () => {})
    const saveMock = vi.fn(async () => undefined)
    const interactions = createFolioInteractionsService({
      resolveContextMenus: () => undefined,
      resolveFileDrag: () => fileDrag,
      resolveFileActions: () => ({
        canSaveAs: true,
        save: saveMock,
        copyImage: copyImageMock,
      }),
      fallbackMenu,
    })

    mountWorkspace(
      interactions,
      <FallbackContextMenuHost store={fallbackMenu} onError={() => {}} />,
    )

    const heroItem = await waitFor(() => {
      const el = findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')
      expect(el).not.toBeNull()
      return el!
    })

    // 1. Native context menu contribution + fallback menu + DSH fileActions bridge
    fireEvent.contextMenu(heroItem, { clientX: 120, clientY: 96 })
    await waitFor(() => {
      expect(document.querySelector('[data-lf-fallback-menuitem="files.preview"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.rating"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.tags"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.copy-image"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.download"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.save-as"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.copy-path"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.reveal"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.shell-menu"]')).not.toBeNull()
      expect(
        (document.querySelector('[data-lf-fallback-menuitem="files.shell-menu"]') as HTMLButtonElement)
          .disabled,
      ).toBe(false)
    })

    fireEvent.click(document.querySelector('[data-lf-fallback-menuitem="files.copy-image"]')!)
    await waitFor(() => {
      expect(copyImageMock).toHaveBeenCalledWith({
        url: `/lf/files/media?path=C%3A%5CData%5Chero.png&v=${NOW}`,
        name: 'hero.png',
        mediaType: 'image/png',
      })
    })

    // Native Windows shell context menu opens through the host action.
    fireEvent.contextMenu(heroItem, { clientX: 120, clientY: 96 })
    await waitFor(() => {
      expect(document.querySelector('[data-lf-fallback-menuitem="files.shell-menu"]')).not.toBeNull()
    })
    fireEvent.click(document.querySelector('[data-lf-fallback-menuitem="files.shell-menu"]')!)
    await waitFor(() => {
      const shellCall = rpcCalls.find(call => call.actionId === 'files.shell.contextMenu')
      expect(shellCall).toBeTruthy()
      expect(shellCall?.input).toMatchObject({ path: 'C:\\Data\\hero.png' })
    })

    // Rating submenu action triggers meta update
    fireEvent.contextMenu(heroItem, { clientX: 120, clientY: 96 })
    await waitFor(() => {
      expect(document.querySelector('[data-lf-fallback-menuitem="files.rating"]')).not.toBeNull()
    })
    fireEvent.click(document.querySelector('[data-lf-fallback-menuitem="files.rating"]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-fallback-menuitem="files.rating.5"]')).not.toBeNull()
    })
    fireEvent.click(document.querySelector('[data-lf-fallback-menuitem="files.rating.5"]')!)
    await waitFor(() => {
      expect(rpcCalls.some(c => c.actionId === 'files.meta.set')).toBe(true)
    })

    // 2. Native file drag: pointerDown prepares DSH session; Desktop start()===false prevents HTML5 fallback drag
    expect(heroItem.getAttribute('draggable')).toBe('true')
    fireEvent.pointerDown(heroItem)
    await waitFor(() => {
      expect(prepareMock).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'url',
          url: `/lf/files/download?path=C%3A%5CData%5Chero.png&v=${NOW}`,
          name: 'hero.png',
          mediaType: 'image/png',
        }),
        expect.any(AbortSignal),
      )
    })

    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true })
    Object.defineProperty(dragStart, 'dataTransfer', {
      value: {
        setData: vi.fn(),
        effectAllowed: 'all',
        dropEffect: 'none',
      },
    })
    heroItem.dispatchEvent(dragStart)
    expect(startMock).toHaveBeenCalledTimes(1)
    expect(dragStart.defaultPrevented).toBe(true)

    fireEvent.dragEnd(heroItem)
    // 句柄先留着给「连续拖第二次」，不是拖完立刻释放；卸载时才回收。
    expect(releaseMock).not.toHaveBeenCalled()
    cleanup()
    expect(releaseMock).toHaveBeenCalledTimes(1)
  })

  it('treats archive-only project entries as read-only and materializes them before copy', async () => {
    installFilesHarness({ archiveEntry: true })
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
    mountWorkspace(
      interactions,
      <FallbackContextMenuHost store={fallbackMenu} onError={() => {}} />,
    )

    const archived = await waitFor(() => {
      const el = findByDataAttr('data-lf-file-item', 'C:\\Data\\archived.psd')
      expect(el).not.toBeNull()
      return el!
    })
    expect(archived.querySelector('[data-lf-entry-archive]')).not.toBeNull()

    // 缩略图走项目库路由：归档内条目没有磁盘实体，只有项目侧缓存缩略图。
    const thumbHost = findByDataAttr('data-lf-file-thumb', 'C:\\Data\\archived.psd')
    const thumbSrc = thumbHost?.querySelector('img')?.getAttribute('src') ?? ''
    expect(thumbSrc).toContain('/lf/projects/thumb?')
    expect(thumbSrc).toContain('projectId=prj_archive')

    fireEvent.contextMenu(archived, { clientX: 100, clientY: 100 })
    await waitFor(() => {
      expect(document.querySelector('[data-lf-fallback-menuitem="files.copy"]')).not.toBeNull()
      expect(document.querySelector('[data-lf-fallback-menuitem="files.delete"]')).not.toBeNull()
    })
    const menuItem = (id: string): HTMLButtonElement =>
      document.querySelector(`[data-lf-fallback-menuitem="${id}"]`) as HTMLButtonElement

    expect(menuItem('files.delete').disabled).toBe(true)
    expect(menuItem('files.rename').disabled).toBe(true)
    expect(menuItem('files.cut').disabled).toBe(true)
    expect(menuItem('files.move-to').disabled).toBe(true)
    expect(menuItem('files.shell-menu').disabled).toBe(true)
    expect(menuItem('files.copy').disabled).toBe(false)
    expect(menuItem('files.copy-to').disabled).toBe(false)

    fireEvent.click(menuItem('files.copy'))
    await waitFor(() => {
      expect(rpcCalls.some(call => call.actionId === 'files.project.materialize')).toBe(true)
    })
    const materializeCall = rpcCalls.find(
      call => call.actionId === 'files.project.materialize',
    )!
    expect((materializeCall.input as { paths: string[] }).paths).toEqual([
      'C:\\Data\\archived.psd',
    ])
  })

  it('patches only changed entries on files:changed, bumps single thumb revision, and skips list refetch on meta.set', async () => {
    const heroUpdated: FileEntry = makeEntry({
      name: 'hero.png',
      path: 'C:\\Data\\hero.png',
      ext: '.png',
      category: 'image',
      mime: 'image/png',
      size: 4096,
      mtimeMs: NOW + 5000,
      thumbSupported: true,
    })

    const origFetch = globalThis.fetch
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const actionId = decodeURIComponent(url.split('/lf/rpc/')[1] ?? '')
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
        if (actionId === 'files.entries.stat') {
          rpcCalls.push({ actionId, input: body })
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                entries: {
                  'C:\\Data\\hero.png': heroUpdated,
                  'C:\\Data\\readme.md': null,
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return origFetch(input, init)
      }),
    )

    mountWorkspace()

    await waitFor(() => {
      expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')).not.toBeNull()
      expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\readme.md')).not.toBeNull()
    })

    const listCallsBefore = rpcCalls.filter(c => c.actionId === 'files.list').length
    const metaGetCallsBefore = rpcCalls.filter(c => c.actionId === 'files.meta.get').length

    // 1. files:changed calls files.entries.stat only (no files.list refetch) and removes deleted readme.md
    act(() => {
      dispatchFolioTopic({
        topic: 'files:changed',
        ts: Date.now(),
        payload: {
          dirPath: 'C:\\Data',
          changedPaths: ['C:\\Data\\hero.png', 'C:\\Data\\readme.md'],
        },
      })
    })

    await waitFor(() => {
      expect(rpcCalls.some(c => c.actionId === 'files.entries.stat')).toBe(true)
      expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\readme.md')).toBeNull()
    })
    expect(findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')).not.toBeNull()
    expect(rpcCalls.filter(c => c.actionId === 'files.list').length).toBe(listCallsBefore)

    // 2. Single-file meta update skips files.list and files.meta.get refetches
    const heroItem = findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')!
    fireEvent.click(heroItem)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-inspector-meta]')).not.toBeNull()
    })
    fireEvent.click(document.querySelector('[data-lf-inspector-star="5"]')!)
    await waitFor(() => {
      expect(rpcCalls.some(c => c.actionId === 'files.meta.set')).toBe(true)
      expect(
        findByDataAttr('data-lf-file-item', 'C:\\Data\\hero.png')?.querySelector(
          '[data-lf-entry-rating="5"]',
        ),
      ).not.toBeNull()
    })
    expect(rpcCalls.filter(c => c.actionId === 'files.list').length).toBe(listCallsBefore)
    expect(rpcCalls.filter(c => c.actionId === 'files.meta.get').length).toBe(metaGetCallsBefore)
  })
})
