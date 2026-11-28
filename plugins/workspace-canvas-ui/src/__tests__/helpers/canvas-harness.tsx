/**
 * workspace-canvas-ui 场景测试的共享装配样板。
 *
 * 文件名不以 `.test.tsx` 结尾，vitest 的 `plugins/*\/src/**\/*.test.tsx` 收集规则不会误收本文件。
 * 各场景文件在自己的 `beforeEach(setupCanvasHarness)` / `afterEach(teardownCanvasHarness)`
 * 里重置 RPC 替身与 fixture；`isolate` 策略不变，模块状态仍按文件各自重置。
 */
import * as React from 'react'
import { vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { FolioUiHost } from '@folio/base-ui-kit/client'
import type { Editor } from 'tldraw'
import { FrameWorkbench } from '../../../../base-frame-ui/src/frame/FrameWorkbench.js'
import { createFolioFrameService } from '../../../../base-frame-ui/src/frame/service.js'
import { frameStore } from '../../../../base-frame-ui/src/frame/store.js'
import {
  CANVAS_APP_ID,
  CANVAS_WORKSPACE_ID,
  LinkedImagesPanel,
  LocalImagePickerDialog,
  buildFolioLinkSrc,
  createCanvasApp,
  useCanvas,
  type BoardDocument,
  type BoardMeta,
  type LinkedImageInspectResult,
} from '../../client.js'

/** 磁盘侧真实存在的路径集合：`canvas.links.check` / `inspect` 与导入完成时共同维护。 */
export let existingFiles: Set<string> = new Set(['D:\\Moved\\poster.png'])

/** 最近一次 `canvas.links.importFinish` 收到的分块，用例用它校验流式导入的字节。 */
export let lastImportedChunks: string[] = []

let boardsState: BoardMeta[] = []
let docsState: Record<string, BoardDocument> = {}
let nextPickImage: string | null = 'D:\\Moved\\poster.png'
let nextPickFolder: string | null = 'D:\\Moved'
let importSessions = new Map<string, { fileName: string; chunks: string[] }>()
let importSeq = 0

/**
 * 只实现 canvas 插件真正调用到的那部分 tldraw `Editor` 契约。
 * 记录读写都同步回 `docsState`，让保存动作拿到与真实 store 同形的快照。
 */
function createMockEditor(boardId: string): Editor {
  const records = new Map<string, Record<string, unknown>>()
  const docStore =
    ((docsState[boardId]?.snapshot?.document as { store?: Record<string, Record<string, unknown>> })
      ?.store ?? {})
  for (const [k, v] of Object.entries(docStore)) {
    records.set(k, JSON.parse(JSON.stringify(v)) as Record<string, unknown>)
  }

  const syncToDoc = () => {
    docsState[boardId] = {
      version: 1,
      id: boardId,
      snapshot: {
        document: {
          store: Object.fromEntries(records.entries()),
          schema: { schemaVersion: 2, sequences: {} },
        },
      },
      updatedAt: Date.now(),
    }
  }

  return {
    store: {
      allRecords: () => Array.from(records.values()),
      serialize: () => Object.fromEntries(records.entries()),
      getSnapshot: () => ({
        document: {
          store: Object.fromEntries(records.entries()),
          schema: { schemaVersion: 2, sequences: {} },
        },
        session: { version: 0, currentPageId: 'page:page', pageStates: [] },
      }),
    },
    getAsset: (id: string) => records.get(id),
    getCurrentPageShapes: () => Array.from(records.values()).filter(r => r.typeName === 'shape'),
    createAssets: (assets: Array<{ id: string }>) => {
      for (const a of assets) records.set(a.id, JSON.parse(JSON.stringify(a)))
      syncToDoc()
    },
    createShapes: (
      shapes: Array<{ id: string; type: string; x: number; y: number; props: Record<string, unknown> }>,
    ) => {
      for (const s of shapes) {
        records.set(s.id, { ...s, typeName: 'shape' })
      }
      syncToDoc()
    },
    updateAssets: (assets: Array<{ id: string }>) => {
      for (const a of assets) records.set(a.id, JSON.parse(JSON.stringify(a)))
      syncToDoc()
    },
    updateShapes: (shapes: Array<{ id: string; props?: Record<string, unknown> }>) => {
      for (const s of shapes) {
        const prev = records.get(s.id)
        if (prev) {
          records.set(s.id, {
            ...prev,
            props: { ...(prev.props as Record<string, unknown>), ...(s.props ?? {}) },
          })
        }
      }
      syncToDoc()
    },
    run: (fn: () => void) => fn(),
    select: vi.fn(),
    zoomToSelection: vi.fn(),
    getViewportPageBounds: () => ({ center: { x: 200, y: 200 } }),
  } as unknown as Editor
}

/** 替代真实 tldraw 的舞台：接管当前画板，并暴露重链面板/导入对话框。 */
export function TestCanvasStage(): React.ReactElement {
  const {
    activeBoardId,
    activeDoc,
    linkedImages,
    brokenCount,
    relinkPanelOpen,
    setRelinkPanelOpen,
    setRelinkFilter,
    attachEditor,
    importDroppedFiles,
  } = useCanvas()

  const [attachedBoardId, setAttachedBoardId] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!activeDoc || activeDoc.id !== activeBoardId) return
    const editor = createMockEditor(activeBoardId)
    attachEditor(editor)
    setAttachedBoardId(activeBoardId)
    return () => {
      attachEditor(null)
      setAttachedBoardId(null)
    }
  }, [activeBoardId, activeDoc?.id, attachEditor])

  return (
    <div
      data-lf-canvas-stage=""
      onKeyDown={e => {
        if (e.key === 'Escape' && relinkPanelOpen) {
          e.preventDefault()
          setRelinkPanelOpen(false)
        }
      }}
    >
      <div data-lf-mock-tldraw={activeBoardId}>
        <span data-lf-mock-attached-editor={attachedBoardId ?? ''} />
        <button
          type="button"
          data-lf-canvas-links-pill=""
          onClick={() => {
            if (brokenCount > 0) setRelinkFilter('missing')
            setRelinkPanelOpen(!relinkPanelOpen)
          }}
        >
          {brokenCount > 0
            ? `${brokenCount} 张图片已移动 · 重新链接`
            : `图片链接 (${linkedImages.length})`}
        </button>
        <button
          type="button"
          data-lf-test-drop-import=""
          onClick={() => {
            const bytes = new Uint8Array([137, 80, 78, 71])
            const dropped = {
              name: '拖入的截图.png',
              type: 'image/png',
              size: bytes.length,
              slice: (start: number, end: number) => ({
                arrayBuffer: async () => bytes.slice(start, end).buffer,
              }),
            } as unknown as File
            void importDroppedFiles([dropped])
          }}
        >
          drop-image
        </button>
      </div>
      <LinkedImagesPanel />
      <LocalImagePickerDialog />
    </div>
  )
}

/** 走与生产一致的挂载路径：frame 服务注册 canvas app → 激活 → 渲染 FrameWorkbench。 */
export function mountCanvas(): void {
  frameStore.reset()
  const frame = createFolioFrameService({
    View: FrameWorkbench,
    openWorkspace: vi.fn(),
  })
  frame.registerApp(createCanvasApp({ CanvasStageComponent: TestCanvasStage }))
  frame.attachHostWorkspace(CANVAS_WORKSPACE_ID)
  frame.activateApp(CANVAS_APP_ID)

  render(
    React.createElement(
      React.Fragment,
      null,
      React.createElement(FolioUiHost),
      React.createElement(
        'div',
        { 'data-lf-shell': '', style: { width: 1200, height: 800 } },
        React.createElement(FrameWorkbench),
      ),
    ),
  )
}

/**
 * 每个用例前重置 fixture、board/doc 状态与 `/lf/rpc/` 替身。
 * 各 action 的分支与返回值保持原样，只是搬到共享样板里供两个场景文件复用。
 */
export function setupCanvasHarness(): void {
  localStorage.clear()
  existingFiles = new Set(['D:\\Moved\\poster.png'])
  nextPickImage = 'D:\\Moved\\poster.png'
  nextPickFolder = 'D:\\Moved'
  importSessions = new Map()
  lastImportedChunks = []
  importSeq = 0

  const now = Date.now()
  boardsState = [
    {
      id: 'board-1',
      title: '主画板',
      createdAt: now - 5000,
      updatedAt: now - 1000,
      imageCount: 1,
      brokenCount: 1,
    },
    {
      id: 'board-2',
      title: '灵感草稿',
      createdAt: now - 10000,
      updatedAt: now - 2000,
      imageCount: 0,
      brokenCount: 0,
    },
  ]

  docsState = {
    'board-1': {
      version: 1,
      id: 'board-1',
      updatedAt: now - 1000,
      snapshot: {
        document: {
          store: {
            'asset:broken-1': {
              id: 'asset:broken-1',
              typeName: 'asset',
              type: 'image',
              props: {
                name: 'poster.png',
                src: buildFolioLinkSrc('link-broken-1'),
                w: 1600,
                h: 1200,
                mimeType: 'image/png',
                isAnimated: false,
                fileSize: 88000,
              },
              meta: {
                folioLink: true,
                linkId: 'link-broken-1',
                localPath: 'D:\\OldFolder\\poster.png',
                fileName: 'poster.png',
                fileSize: 88000,
                mtimeMs: 123456,
                naturalWidth: 3200,
                naturalHeight: 2400,
                mime: 'image/png',
                relinkRev: 0,
              },
            },
            'shape:img-1': {
              id: 'shape:img-1',
              typeName: 'shape',
              type: 'image',
              x: 100,
              y: 100,
              props: {
                assetId: 'asset:broken-1',
                w: 400,
                h: 300,
              },
            },
          },
          schema: { schemaVersion: 2, sequences: {} },
        },
      },
    },
    'board-2': {
      version: 1,
      id: 'board-2',
      updatedAt: now - 2000,
      snapshot: {
        document: { store: {}, schema: { schemaVersion: 2, sequences: {} } },
      },
    },
  }

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const actionId = decodeURIComponent(url.split('/lf/rpc/')[1] ?? '')
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}

      const ok = (data: unknown) =>
        new Response(JSON.stringify({ ok: true, data }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })

      switch (actionId) {
        case 'canvas.boards.list':
          return ok({ boards: boardsState })
        case 'canvas.boards.get':
          return ok(docsState[String(body.id)])
        case 'canvas.boards.create': {
          const created: BoardMeta = {
            id: 'board-3',
            title: String(body.title || '未命名画板 3'),
            createdAt: Date.now(),
            updatedAt: Date.now(),
            imageCount: 0,
            brokenCount: 0,
          }
          boardsState = [created, ...boardsState]
          docsState[created.id] = {
            version: 1,
            id: created.id,
            updatedAt: created.updatedAt,
            snapshot: { document: { store: {}, schema: { schemaVersion: 2, sequences: {} } } },
          }
          return ok({ board: created })
        }
        case 'canvas.boards.rename': {
          boardsState = boardsState.map(b =>
            b.id === body.id ? { ...b, title: String(body.title) } : b,
          )
          return ok({ board: boardsState.find(b => b.id === body.id) })
        }
        case 'canvas.boards.save': {
          const id = String(body.id)
          boardsState = boardsState.map(b =>
            b.id === id
              ? { ...b, brokenCount: Number(body.brokenCount ?? 0), updatedAt: Date.now() }
              : b,
          )
          return ok({
            meta: boardsState.find(b => b.id === id),
            updatedAt: Date.now(),
            strippedInlineCount: 0,
          })
        }
        case 'canvas.links.importBegin': {
          importSeq += 1
          const importId = `import-${importSeq}`
          importSessions.set(importId, {
            fileName: String(body.fileName ?? 'import.png'),
            chunks: [],
          })
          return ok({ importId, chunkBytes: 1024 * 1024, maxBytes: 128 * 1024 * 1024 })
        }
        case 'canvas.links.importChunk': {
          const session = importSessions.get(String(body.importId))
          if (!session) {
            return new Response(
              JSON.stringify({
                ok: false,
                error: { code: 'import_session_missing', message: '导入会话不存在' },
              }),
              { status: 404, headers: { 'content-type': 'application/json' } },
            )
          }
          session.chunks.push(String(body.data ?? ''))
          return ok({ receivedBytes: session.chunks.join('').length })
        }
        case 'canvas.links.importFinish': {
          const importId = String(body.importId)
          const session = importSessions.get(importId)
          importSessions.delete(importId)
          lastImportedChunks = session?.chunks ?? []
          const importedPath = `C:\\Folio\\imports\\${importSeq}\\${session?.fileName ?? 'import.png'}`
          existingFiles.add(importedPath)
          return ok({
            item: {
              path: importedPath,
              exists: true,
              fileName: session?.fileName ?? 'import.png',
              ext: '.png',
              mime: 'image/png',
              size: 4,
              mtimeMs: Date.now(),
              naturalWidth: 1200,
              naturalHeight: 800,
              isImage: true,
            },
          })
        }
        case 'canvas.links.importAbort': {
          importSessions.delete(String(body.importId))
          return ok({ aborted: true })
        }
        case 'canvas.links.check': {
          const paths = (body.paths as string[]) ?? []
          return ok({
            items: paths.map(p => ({
              path: p,
              exists: existingFiles.has(p),
              size: existingFiles.has(p) ? 88000 : null,
              mtimeMs: existingFiles.has(p) ? 999999 : null,
            })),
          })
        }
        case 'canvas.links.inspect': {
          const paths = (body.paths as string[]) ?? []
          const items: LinkedImageInspectResult[] = paths.map(p => ({
            path: p,
            exists: existingFiles.has(p),
            fileName: p.split(/[\\/]/).pop() ?? 'poster.png',
            ext: '.png',
            mime: 'image/png',
            size: 88000,
            mtimeMs: 999999,
            naturalWidth: 3200,
            naturalHeight: 2400,
            isImage: true,
          }))
          return ok({ items })
        }
        case 'canvas.links.relocateInFolder': {
          return ok({
            folderPath: String(body.folderPath),
            scannedFiles: 1,
            matches: [
              {
                linkId: 'link-broken-1',
                inspected: {
                  path: 'D:\\Moved\\poster.png',
                  exists: true,
                  fileName: 'poster.png',
                  ext: '.png',
                  mime: 'image/png',
                  size: 88000,
                  mtimeMs: 999999,
                  naturalWidth: 3200,
                  naturalHeight: 2400,
                  isImage: true,
                },
              },
            ],
          })
        }
        case 'canvas.dialog.pickImages':
          return ok({
            supported: true,
            cancelled: !nextPickImage,
            paths: nextPickImage ? [nextPickImage] : [],
          })
        case 'canvas.dialog.pickFolder':
          return ok({
            supported: true,
            cancelled: !nextPickFolder,
            folderPath: nextPickFolder,
          })
        case 'canvas.cache.stats':
          return ok({
            fileCount: 2,
            totalBytes: 20480,
            maxBytes: 256 * 1024 * 1024,
            maxFiles: 1500,
            tiers: [256, 512, 1024, 2048],
          })
        default:
          return ok({})
      }
    }) as typeof fetch,
  )
}

/** 用例后清理 DOM 与 `vi.stubGlobal` 装的全局替身。 */
export function teardownCanvasHarness(): void {
  cleanup()
  vi.unstubAllGlobals()
}
