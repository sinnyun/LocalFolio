// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import {
  AssetRecordType,
  PageRecordType,
  createShapeId,
  createTLStore,
  defaultBindingUtils,
  defaultShapeUtils,
  type TLAsset,
  type TLImageAsset,
  type TLPageId,
} from 'tldraw'
import {
  buildBrokenLinkSvgDataUrl,
  buildFolioLinkSrc,
  buildProxyUrl,
  buildSelfHostedAssetUrls,
  bytesToBase64,
  chooseLodTier,
  computeCanvasImageGeometry,
  createFolioAssetStore,
  extractLocalPathsFromText,
  importFileViaHost,
  isDroppedImageFile,
  resolveDroppedFilePath,
  stripInlineImagesFromSnapshot,
} from '../client.js'
import {
  existingFiles,
  lastImportedChunks,
  mountCanvas,
  setupCanvasHarness,
  teardownCanvasHarness,
} from './helpers/canvas-harness.js'

describe('LOD & link-only pure helpers', () => {
  it('computes capped geometry and stepped LOD tiers up to 2048px', () => {
    const geom = computeCanvasImageGeometry(10000, 8000)
    expect(geom.assetW).toBe(2048)
    expect(geom.assetH).toBe(1638)
    expect(geom.shapeW).toBe(640)
    expect(geom.shapeH).toBe(512)

    expect(chooseLodTier(10000, 8000, 0.125, 1)).toBe(256)
    expect(chooseLodTier(10000, 8000, 0.25, 1)).toBe(512)
    expect(chooseLodTier(10000, 8000, 0.5, 1)).toBe(1024)
    expect(chooseLodTier(10000, 8000, 4, 2)).toBe(2048)

    const proxy = buildProxyUrl('D:\\Photos\\big.png', 1024, 1700000000, 2)
    expect(proxy).toContain('/lf/canvas/proxy?')
    expect(proxy).toContain('tier=1024')
    expect(proxy).toContain('rev=2')

    const broken = buildBrokenLinkSvgDataUrl('big.png', 'D:\\Photos\\big.png')
    expect(broken.startsWith('data:image/svg+xml')).toBe(true)
    expect(decodeURIComponent(broken)).toContain('图片链接已失效或文件已移动')

    const urls = buildSelfHostedAssetUrls()
    expect(urls.translations['zh-cn']).toBe('/lf/canvas/tldraw-asset?f=translations%2Fzh-cn.json')
    expect(urls.icons['tool-arrow']).toContain('/lf/canvas/tldraw-asset?f=icons%2F')
  })

  it('imports pathless web images through the host, resolves LOD or broken placeholder, and strips inline data URLs', async () => {
    const blocked = vi.fn()
    const imported = vi.fn(async (file: File) => ({
      src: buildFolioLinkSrc('web-1'),
      meta: {
        folioLink: true,
        linkId: 'web-1',
        localPath: `C:\\Folio\\imports\\${file.name}`,
      },
    }))
    let status: 'ok' | 'missing' = 'ok'

    const assetStore = createFolioAssetStore({
      getLinkStatus: () => status,
      onBlockedWebUpload: blocked,
      onElectronFileLink: async (_asset, localPath) => ({
        src: buildFolioLinkSrc('e1'),
        meta: { folioLink: true, linkId: 'e1', localPath },
      }),
      onWebFileImport: imported,
    })

    const fakeFile = new File([new Uint8Array([1, 2, 3])], 'raw.png', { type: 'image/png' })
    const uploaded = await assetStore.upload({ id: 'asset:1' } as TLAsset, fakeFile)
    expect(uploaded.src).toBe(buildFolioLinkSrc('web-1'))
    expect(imported).toHaveBeenCalledWith(fakeFile)
    expect(blocked).not.toHaveBeenCalled()

    const textFile = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    await expect(
      assetStore.upload({ id: 'asset:2' } as TLAsset, textFile),
    ).rejects.toThrow()
    expect(blocked).toHaveBeenCalledWith(textFile)

    const linkedAsset = {
      id: 'asset:link',
      typeName: 'asset',
      type: 'image',
      props: {
        name: 'shot.png',
        src: buildFolioLinkSrc('link-1'),
        w: 2048,
        h: 1024,
        mimeType: 'image/png',
        isAnimated: false,
      },
      meta: {
        folioLink: true,
        linkId: 'link-1',
        localPath: 'D:\\Art\\shot.png',
        fileName: 'shot.png',
        fileSize: 4096,
        mtimeMs: 1000,
        naturalWidth: 4096,
        naturalHeight: 2048,
        mime: 'image/png',
        relinkRev: 0,
      },
    } as unknown as TLImageAsset

    const okResolved = assetStore.resolve?.(linkedAsset, {
      screenScale: 0.25,
      steppedScreenScale: 0.25,
      dpr: 1,
      networkEffectiveType: '4g',
      shouldResolveToOriginal: false,
    })
    expect(okResolved).toContain('/lf/canvas/proxy?')
    expect(okResolved).toContain('tier=512')

    status = 'missing'
    const missingResolved = assetStore.resolve?.(linkedAsset, {
      screenScale: 0.25,
      steppedScreenScale: 0.25,
      dpr: 1,
      networkEffectiveType: '4g',
      shouldResolveToOriginal: false,
    })
    expect(String(missingResolved)).toContain('data:image/svg+xml')

    const cleaned = stripInlineImagesFromSnapshot({
      document: {
        store: {
          'asset:bad': {
            typeName: 'asset',
            type: 'image',
            props: { src: 'data:image/jpeg;base64,/9j/4AAQ' },
          },
        },
      },
    })
    const cleanedStore = (cleaned.document as { store: Record<string, { props: { src: string } }> })
      .store
    expect(cleanedStore['asset:bad']?.props.src).toBe('')

    expect(
      extractLocalPathsFromText('"C:\\Temp\\pic.png"\nhttps://example.com/a.png\nD:\\Docs\\note.txt'),
    ).toEqual(['C:\\Temp\\pic.png'])
  })

  it('resolves disk paths from the legacy File.path slot and the DSH desktop bridge', () => {
    const pathless = new File([new Uint8Array([1])], '拖入.png', { type: 'image/png' })
    expect(resolveDroppedFilePath(pathless)).toBeNull()
    expect(isDroppedImageFile(pathless)).toBe(true)
    expect(
      isDroppedImageFile(new File(['text'], 'notes.txt', { type: 'text/plain' })),
    ).toBe(false)
    expect(
      isDroppedImageFile({ name: 'extension-only.webp', type: '' } as unknown as File),
    ).toBe(true)

    const legacy = { name: 'a.png', type: 'image/png', path: 'D:\\Pics\\a.png' } as unknown as File
    expect(resolveDroppedFilePath(legacy)).toBe('D:\\Pics\\a.png')

    ;(globalThis as { __DSH_HOST_PATHS__?: unknown }).__DSH_HOST_PATHS__ = {
      pathFor: (file: File) => `D:\\Bridged\\${file.name}`,
    }
    try {
      expect(resolveDroppedFilePath(pathless)).toBe('D:\\Bridged\\拖入.png')
    } finally {
      delete (globalThis as { __DSH_HOST_PATHS__?: unknown }).__DSH_HOST_PATHS__
    }

    expect(bytesToBase64(new Uint8Array([72, 105]))).toBe('SGk=')
    expect(bytesToBase64(new Uint8Array(0))).toBe('')
  })

  it('passes real tldraw store schema validation when inserting linked image assets and shapes', () => {
    const store = createTLStore({
      shapeUtils: defaultShapeUtils,
      bindingUtils: defaultBindingUtils,
    })

    const assetId = AssetRecordType.createId()
    const assetWithDims = AssetRecordType.create({
      id: assetId,
      type: 'image',
      props: {
        name: 'artwork.png',
        src: buildFolioLinkSrc('ec9af6d2-353a-45a3-9d37-ce32e9daa83d'),
        w: 2048,
        h: 1536,
        mimeType: 'image/png',
        isAnimated: false,
        fileSize: 123456,
      },
      meta: {
        folioLink: true,
        linkId: 'ec9af6d2-353a-45a3-9d37-ce32e9daa83d',
        localPath: 'D:\\Art\\artwork.png',
        fileName: 'artwork.png',
        fileSize: 123456,
        mtimeMs: 1700000000,
        naturalWidth: 4096,
        naturalHeight: 3072,
        mime: 'image/png',
        relinkRev: 0,
      },
    })

    const assetNullDims = AssetRecordType.create({
      id: AssetRecordType.createId(),
      type: 'image',
      props: {
        name: 'photo.heic',
        src: buildFolioLinkSrc('heic-1'),
        w: 1024,
        h: 768,
        mimeType: 'image/heic',
        isAnimated: false,
        fileSize: 654321,
      },
      meta: {
        folioLink: true,
        linkId: 'heic-1',
        localPath: 'D:\\Art\\photo.heic',
        fileName: 'photo.heic',
        fileSize: 654321,
        mtimeMs: 1700000001,
        naturalWidth: null,
        naturalHeight: null,
        mime: 'image/heic',
        relinkRev: 0,
      },
    })

    expect(() => store.put([assetWithDims, assetNullDims])).not.toThrow()
    expect(store.get(assetId)?.props.src).toBe(
      'asset:folio-link/v1/ec9af6d2-353a-45a3-9d37-ce32e9daa83d',
    )

    const pageId = 'page:page' as TLPageId
    store.put([
      PageRecordType.create({
        id: pageId,
        name: 'Page 1',
        index: 'a1' as never,
      }),
    ])
    const shapeId = createShapeId()
    expect(() =>
      store.put([
        {
          id: shapeId,
          typeName: 'shape',
          type: 'image',
          parentId: pageId!,
          index: 'a1' as never,
          x: 0,
          y: 0,
          rotation: 0,
          opacity: 1,
          isLocked: false,
          meta: {},
          props: {
            w: 640,
            h: 480,
            assetId,
            playing: true,
            url: '',
            crop: null,
            flipX: false,
            flipY: false,
            altText: '',
          },
        },
      ]),
    ).not.toThrow()
  })
})

describe('@folio/workspace-canvas-ui integration', () => {
  beforeEach(setupCanvasHarness)
  afterEach(teardownCanvasHarness)

  it('streams pathless dropped image bytes to the host in RPC-sized chunks', async () => {
    const payload = new Uint8Array(1024 * 1024 * 2 + 17)
    for (let index = 0; index < payload.length; index += 1) payload[index] = index % 251
    let sliceCalls = 0

    const fakeFile = {
      name: '5-1-1.png',
      type: 'image/png',
      size: payload.length,
      slice(start: number, end: number) {
        sliceCalls += 1
        return { arrayBuffer: async () => payload.slice(start, end).buffer }
      },
    } as unknown as File

    const item = await importFileViaHost(fakeFile)
    expect(item.fileName).toBe('5-1-1.png')
    expect(item.exists).toBe(true)
    expect(sliceCalls).toBe(3)
    expect(lastImportedChunks).toHaveLength(3)
    for (const chunk of lastImportedChunks) {
      // base64 of a 1 MiB chunk stays below the shared 2 MB RPC body ceiling
      expect(chunk.length).toBeLessThanOrEqual(1_398_104)
    }
    const decoded = Buffer.concat(lastImportedChunks.map(chunk => Buffer.from(chunk, 'base64')))
    expect(decoded.equals(Buffer.from(payload))).toBe(true)
  })

  it('auto-imports a pathless dropped image and adds it as a linked image', async () => {
    mountCanvas()

    await waitFor(() => {
      expect(document.querySelector('[data-lf-canvas-board-btn="board-2"]')).toBeTruthy()
    })
    fireEvent.click(document.querySelector('[data-lf-canvas-board-btn="board-2"]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-mock-tldraw="board-2"]')).toBeTruthy()
      expect(
        document.querySelector('[data-lf-mock-attached-editor="board-2"]'),
      ).toBeTruthy()
    })

    fireEvent.click(document.querySelector('[data-lf-test-drop-import]')!)
    await waitFor(() => {
      expect(screen.getByText('图片链接 (1)')).toBeTruthy()
    })

    fireEvent.click(document.querySelector('[data-lf-canvas-links-pill]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-canvas-relink-panel]')).toBeTruthy()
      expect(screen.getByText('拖入的截图.png')).toBeTruthy()
    })
    expect(existingFiles.has('C:\\Folio\\imports\\1\\拖入的截图.png')).toBe(true)
  })

  it('renders left board list and full right canvas area, detects broken links, and relinks via mini-panel', async () => {
    mountCanvas()

    // Left board list and right canvas stage exist; NO Right frame inspector
    await waitFor(() => {
      expect(document.querySelector('[data-lf-canvas-board-btn="board-1"]')?.textContent).toContain('主画板')
      expect(screen.getByText('灵感草稿')).toBeTruthy()
    })
    expect(document.querySelector('[data-lf-frame-right]')).toBeNull()
    expect(document.querySelector('[data-lf-mock-tldraw="board-1"]')).toBeTruthy()

    // Broken link pill appears automatically
    await waitFor(() => {
      expect(screen.getByText('1 张图片已移动 · 重新链接')).toBeTruthy()
    })

    // Open mini-panel and verify broken image item is shown
    fireEvent.click(document.querySelector('[data-lf-canvas-links-pill]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-canvas-relink-panel]')).toBeTruthy()
      expect(screen.getByText('poster.png')).toBeTruthy()
      expect(screen.getByText('已移动/缺失')).toBeTruthy()
    })

    // Pressing Escape inside stage closes mini-panel and prevents shell exit
    const stageEl = document.querySelector('[data-lf-canvas-stage]')!
    const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    stageEl.dispatchEvent(escEvent)
    expect(escEvent.defaultPrevented).toBe(true)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-canvas-relink-panel]')).toBeNull()
    })

    // Re-open mini-panel and click "重新选择" to relink moved image
    fireEvent.click(document.querySelector('[data-lf-canvas-links-pill]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-relink-btn="asset:broken-1"]')).toBeTruthy()
    })
    fireEvent.click(document.querySelector('[data-lf-relink-btn="asset:broken-1"]')!)

    await waitFor(() => {
      expect(screen.getByText('图片链接 (1)')).toBeTruthy()
      expect(screen.getByText('没有失效的图片链接')).toBeTruthy()
    })
    fireEvent.click(document.querySelector('[data-lf-relink-filter="all"]')!)
    await waitFor(() => {
      expect(screen.getByText('D:\\Moved\\poster.png')).toBeTruthy()
    })

    // Create new board from sidebar "+" action
    fireEvent.click(document.querySelector('[data-lf-canvas-new-board]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-mock-tldraw="board-3"]')).toBeTruthy()
    })

    // Switch back to board-2 from sidebar
    fireEvent.click(document.querySelector('[data-lf-canvas-board-btn="board-2"]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-mock-tldraw="board-2"]')).toBeTruthy()
    })
  })

  it('batch-relocates missing images from a chosen folder via mini-panel', async () => {
    mountCanvas()

    await waitFor(() => {
      expect(screen.getByText('1 张图片已移动 · 重新链接')).toBeTruthy()
    })

    fireEvent.click(document.querySelector('[data-lf-canvas-links-pill]')!)
    await waitFor(() => {
      expect(document.querySelector('[data-lf-relink-batch]')).toBeTruthy()
    })

    fireEvent.click(document.querySelector('[data-lf-relink-batch]')!)
    await waitFor(() => {
      expect(screen.getByText('图片链接 (1)')).toBeTruthy()
      expect(screen.getByText('没有失效的图片链接')).toBeTruthy()
    })
    fireEvent.click(document.querySelector('[data-lf-relink-filter="all"]')!)
    await waitFor(() => {
      expect(screen.getByText('D:\\Moved\\poster.png')).toBeTruthy()
    })
  })
})
