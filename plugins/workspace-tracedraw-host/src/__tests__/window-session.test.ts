import { afterEach, describe, expect, it, vi } from 'vitest'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import zlib from 'node:zlib'
import { createFolioStorageService } from '../../../base-storage-host/src/host.js'
import { MaterialFieldsSchema } from '@folio/base-contract/material-forms'
import { ensureDefaultStyleLibrary } from '../style-library.js'
import { createTraceDrawWindowService, parseDocumentInfo, SCRATCH_TAB_TITLE } from '../window-session.js'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })))
})

function makeDocJson(opts: {
  file?: string | null
  title?: string
  objects?: Array<{ name?: string | null }>
}) {
  return JSON.stringify({
    file: opts.file ?? null,
    title: opts.title ?? '',
    pages: [
      {
        size_mm: { width: 420, height: 297 },
        layers: [{ objects: opts.objects ?? [] }],
      },
    ],
  })
}

async function setup(initialDocRaw: string | null = null) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'lf-tracedraw-win-'))
  roots.push(root)
  const storage = createFolioStorageService({ dataDir: path.join(root, 'state') })
  const namespace = storage.forPlugin('workspace-tracedraw-host')

  let currentDocRaw = initialDocRaw
  let connected = true
  const scripts: string[] = []
  const openedPaths: string[] = []

  const adapter = {
    state: () => ({ state: connected ? 'connected' : 'disconnected' }),
    connect: vi.fn(async () => {
      connected = true
      return { state: 'connected' }
    }),
    callTool: vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === 'document_info') {
        if (!currentDocRaw) throw new Error('no active document')
        return currentDocRaw
      }
      if (name === 'new_document') {
        currentDocRaw = makeDocJson({ file: null, title: String(args.title ?? ''), objects: [] })
        return currentDocRaw
      }
      if (name === 'open') {
        const target = String(args.path)
        openedPaths.push(target)
        const doc = JSON.parse(zlib.gunzipSync(await fsp.readFile(target)).toString('utf8'))
        const objects = (doc.pages?.[0]?.layers?.[0]?.shapes ?? []).map((s: { name?: string }) => ({ name: s.name }))
        currentDocRaw = makeDocJson({ file: target, title: doc.title ?? SCRATCH_TAB_TITLE, objects })
        return currentDocRaw
      }
      return 'ok'
    }),
    runScript: vi.fn(async (source: string) => {
      scripts.push(source)
      const parsed = currentDocRaw ? JSON.parse(currentDocRaw) : JSON.parse(makeDocJson({}))
      const existing = parsed.pages[0].layers[0].objects as Array<{ name: string }>
      if (source.includes('LF_BADGE')) {
        existing.push({ name: 'LF_BADGE' })
      } else if (source.includes('oldGroups')) {
        const filtered = existing.filter(o => o.name !== 'LF_MATERIAL_FRAME')
        filtered.push({ name: 'LF_MATERIAL_FRAME' })
        parsed.pages[0].layers[0].objects = filtered
      } else if (!source.includes('shape.Text =')) {
        existing.push({ name: 'LF_MATERIAL_FRAME' })
      }
      currentDocRaw = JSON.stringify(parsed)
      return 'ok'
    }),
  }

  const service = createTraceDrawWindowService({
    namespace,
    adapter,
    executable: async () => 'tracedraw.exe',
  })
  const fields = MaterialFieldsSchema.parse({ title: '中文物料', material: '安迪板' })
  return {
    service,
    adapter,
    namespace,
    fields,
    scripts,
    openedPaths,
    setDoc(raw: string | null) {
      currentDocRaw = raw
    },
  }
}

describe('parseDocumentInfo', () => {
  it('treats unsaved and staging-cache files as safe scratch, and saved external files as protected', () => {
    const cacheDir = path.join('C:', 'AppData', 'LocalFolio', 'plugins', 'workspace-tracedraw-host', 'cache')
    expect(parseDocumentInfo(makeDocJson({ file: null, title: SCRATCH_TAB_TITLE, objects: [{ name: 'USER' }] }), cacheDir).isSafeScratch).toBe(true)
    expect(
      parseDocumentInfo(
        makeDocJson({ file: path.join(cacheDir, 'staging-123.tdraw'), title: SCRATCH_TAB_TITLE, objects: [{ name: 'LF_MATERIAL_FRAME' }] }),
        cacheDir,
      ).isSafeScratch,
    ).toBe(true)
    expect(parseDocumentInfo(makeDocJson({ file: 'D:/work/project.tdraw', title: SCRATCH_TAB_TITLE, objects: [{ name: 'LF_MATERIAL_FRAME' }] }), cacheDir).isSafeScratch).toBe(false)
    expect(parseDocumentInfo(makeDocJson({ file: null, title: '客户草图', objects: [{ name: 'USER_PATH' }] }), cacheDir).isSafeScratch).toBe(false)
  })
})

describe('TraceDraw lossless window session', () => {
  it('losslessly clones via staging open on new/style-switch, updates in-place on matching staging tab, and protects saved files', async () => {
    const { service, namespace, openedPaths, scripts, setDoc } = await setup(
      makeDocJson({ file: 'D:/projects/client.tdraw', title: '客户项目', objects: [{ name: 'ART' }] }),
    )
    const libraryPath = namespace.dataPath('style-library.tdraw')
    await ensureDefaultStyleLibrary(libraryPath)

    // 1. Even on protected project file, writeStyleTemplate clones losslessly into cache staging and opens new tab
    const first = await service.writeStyleTemplate({
      mode: 'update',
      styleId: 'TPL_MATERIAL_醒目红',
      libraryPath,
      values: { $序号: '01', $标题: '红标标题', $项目名称: null, $规格: '安迪板 | UV' },
    })
    expect(first.createdNewTab).toBe(true)
    expect(first.method).toBe('lossless-clone')
    expect(openedPaths).toHaveLength(1)
    expect(first.status.doc?.isSafeScratch).toBe(true)

    // 2. Same style + same hidden keys in update mode on staging tab runs in-place text update
    const second = await service.writeStyleTemplate({
      mode: 'update',
      styleId: 'TPL_MATERIAL_醒目红',
      libraryPath,
      values: { $序号: '02', $标题: '二次原地改字', $项目名称: null, $规格: '雪弗板 | UV' },
    })
    expect(second.createdNewTab).toBe(false)
    expect(second.method).toBe('in-place')
    expect(scripts.at(-1)).toContain('shape.Text =')
    expect(scripts.at(-1)).toContain('二次原地改字')

    // 3. Switching hidden keys triggers a lossless clone again
    const third = await service.writeStyleTemplate({
      mode: 'update',
      styleId: 'TPL_MATERIAL_醒目红',
      libraryPath,
      values: { $序号: '02', $标题: '显示项目名', $项目名称: '春季发布会', $规格: '雪弗板 | UV' },
    })
    expect(third.createdNewTab).toBe(true)
    expect(third.method).toBe('lossless-clone')
    expect(openedPaths).toHaveLength(2)

    // 4. After user saves the tab to a real project path, update protects it and opens a new clone
    setDoc(makeDocJson({ file: 'D:/saved/已保存正式稿.tdraw', title: SCRATCH_TAB_TITLE, objects: [{ name: 'LF_MATERIAL_FRAME' }] }))
    const fourth = await service.writeStyleTemplate({
      mode: 'update',
      styleId: 'TPL_MATERIAL_醒目红',
      libraryPath,
      values: { $序号: '02', $标题: '保护原文件', $项目名称: '春季发布会', $规格: '雪弗板 | UV' },
    })
    expect(fourth.createdNewTab).toBe(true)
    expect(fourth.method).toBe('lossless-clone')
  })

  it('losslessly writes quick text on new/protected tabs and appends on safe scratch tabs', async () => {
    const { service, namespace, openedPaths, scripts, setDoc } = await setup(null)
    const libraryPath = namespace.dataPath('style-library.tdraw')
    await ensureDefaultStyleLibrary(libraryPath)

    const text1 = await service.writeQuickText({
      mode: 'new',
      text: '无损红标文字',
      xMm: 100,
      yMm: 150,
      styleId: 'TPL_TEXT_醒目红标',
      libraryPath,
    })
    expect(text1.createdNewTab).toBe(true)
    expect(text1.method).toBe('lossless-clone')
    expect(openedPaths).toHaveLength(1)

    const text2 = await service.writeQuickText({
      mode: 'append',
      text: '同页追加蓝字',
      xMm: 120,
      yMm: 180,
      styleId: 'TPL_TEXT_标注蓝字',
      libraryPath,
    })
    expect(text2.createdNewTab).toBe(false)
    expect(scripts.at(-1)).toContain('同页追加蓝字')

    setDoc(makeDocJson({ file: 'D:/work/locked.tdraw', title: '重要图稿', objects: [{ name: 'ART' }] }))
    const text3 = await service.writeQuickText({
      mode: 'append',
      text: '受保护新页文字',
      xMm: 50,
      yMm: 60,
      styleId: 'TPL_TEXT_标准黑体',
      libraryPath,
    })
    expect(text3.createdNewTab).toBe(true)
    expect(openedPaths).toHaveLength(2)
  })

  it('opens files in foreground window when connected and falls back cleanly otherwise', async () => {
    const { service, adapter, namespace } = await setup(null)
    const libraryPath = namespace.dataPath('style-library.tdraw')
    await ensureDefaultStyleLibrary(libraryPath)
    expect(await service.openFileInWindow(libraryPath)).toBe(true)
    adapter.callTool.mockRejectedValueOnce(new Error('window unavailable'))
    expect(await service.openFileInWindow(libraryPath)).toBe(false)
  })
})
