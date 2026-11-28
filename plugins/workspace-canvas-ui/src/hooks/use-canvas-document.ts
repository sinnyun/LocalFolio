import * as React from 'react'
import { rpcCall, rpcCallWithConfirmation, useFolioEvents } from '@folio/base-contract/rpc'
import { toast } from '@folio/base-ui-kit/client'
import { getSnapshot, type Editor, type TLImageAsset, type TLImageShape } from 'tldraw'
import { extractFolioLinkMeta, stripInlineImagesFromSnapshot } from '../lod.js'
import {
  SAVE_DEBOUNCE_MS,
  writeStoredActiveBoardId,
  type CanvasRuntime,
} from '../state/canvas-state.js'
import type {
  BoardDocument,
  BoardLinkedImageItem,
  BoardMeta,
  BoardSaveResult,
} from '../types.js'

export interface CanvasDocumentApi {
  readonly attachEditor: (editor: Editor | null) => void
  readonly collectLinkedImagesFromEditor: () => BoardLinkedImageItem[]
  readonly syncLinkedImagesFromEditor: () => BoardLinkedImageItem[]
  readonly saveNow: () => Promise<void>
  readonly scheduleSave: () => void
  readonly loadBoardDocument: (boardId: string) => Promise<void>
  readonly refreshBoards: () => Promise<void>
  readonly selectBoard: (id: string) => Promise<void>
  readonly createBoard: (title?: string) => Promise<BoardMeta | null>
  readonly renameBoard: (id: string, title: string) => Promise<void>
  readonly duplicateBoard: (id: string) => Promise<void>
  readonly deleteBoard: (id: string) => Promise<void>
}

export function useCanvasDocument(runtime: CanvasRuntime): CanvasDocumentApi {
  const {
    activeBoardIdRef,
    activeDocIdRef,
    checkAllLinksWithItems,
    dirtyRef,
    editorRef,
    linkStatusesRef,
    saveTimerRef,
    setActiveBoardId,
    setActiveDoc,
    setBoards,
    setBoardsError,
    setBoardsLoading,
    setDocLoading,
    setLinkedImages,
    setSaveStatus,
    setSelectedBrokenAssetId,
    updateLinkStatuses,
  } = runtime

  const collectLinkedImagesFromEditor = React.useCallback((): BoardLinkedImageItem[] => {
    const editor = editorRef.current
    if (!editor) return []

    const allRecords = editor.store.allRecords()
    const shapesByAsset = new Map<string, string[]>()
    const assets: TLImageAsset[] = []

    for (const rec of allRecords) {
      if (rec.typeName === 'shape' && rec.type === 'image') {
        const shape = rec as TLImageShape
        const assetId = shape.props?.assetId
        if (assetId) {
          const list = shapesByAsset.get(assetId)
          if (list) list.push(shape.id)
          else shapesByAsset.set(assetId, [shape.id])
        }
      } else if (rec.typeName === 'asset' && rec.type === 'image') {
        assets.push(rec as TLImageAsset)
      }
    }

    const items: BoardLinkedImageItem[] = []
    for (const asset of assets) {
      const meta = extractFolioLinkMeta(asset)
      if (!meta) continue
      const shapeIds = shapesByAsset.get(asset.id) ?? []
      if (shapeIds.length === 0) continue
      items.push({
        assetId: asset.id,
        shapeIds,
        meta,
        status: linkStatusesRef.current[meta.linkId] ?? 'ok',
        rawMeta: (asset.meta ?? {}) as Readonly<Record<string, unknown>>,
      })
    }
    return items
  }, [editorRef, linkStatusesRef])

  const syncLinkedImagesFromEditor = React.useCallback(() => {
    const items = collectLinkedImagesFromEditor()
    setLinkedImages(items)
    return items
  }, [collectLinkedImagesFromEditor, setLinkedImages])

  const saveNow = React.useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const editor = editorRef.current
    const boardId = activeBoardIdRef.current
    if (!editor || !boardId) return

    dirtyRef.current = false
    setSaveStatus('saving')
    try {
      const rawSnapshot = getSnapshot(editor.store) as unknown as Record<string, unknown>
      const snapshot = stripInlineImagesFromSnapshot(rawSnapshot)
      const items = collectLinkedImagesFromEditor()
      const currentBroken = items.filter(
        i => (linkStatusesRef.current[i.meta.linkId] ?? i.status) === 'missing',
      ).length
      const res = await rpcCall<BoardSaveResult>('canvas.boards.save', {
        id: boardId,
        snapshot,
        brokenCount: currentBroken,
      })
      setSaveStatus('saved')
      setBoards(prev =>
        prev
          .map(b => (b.id === res.meta.id ? res.meta : b))
          .sort((a, b) => b.updatedAt - a.updatedAt),
      )
    } catch {
      setSaveStatus('error')
    }
  }, [
    activeBoardIdRef,
    collectLinkedImagesFromEditor,
    dirtyRef,
    editorRef,
    linkStatusesRef,
    saveTimerRef,
    setBoards,
    setSaveStatus,
  ])

  const scheduleSave = React.useCallback(() => {
    dirtyRef.current = true
    setSaveStatus('dirty')
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      void saveNow()
    }, SAVE_DEBOUNCE_MS)
  }, [dirtyRef, saveNow, saveTimerRef, setSaveStatus])

  const loadBoardDocument = React.useCallback(
    async (boardId: string) => {
      if (!boardId) {
        setActiveDoc(null)
        return
      }
      setDocLoading(true)
      try {
        const doc = await rpcCall<BoardDocument>('canvas.boards.get', { id: boardId })
        if (activeBoardIdRef.current === boardId) {
          setActiveDoc(doc)
          setSaveStatus('saved')
        }
      } catch (err) {
        toast({
          title: '读取画板失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      } finally {
        if (activeBoardIdRef.current === boardId) {
          setDocLoading(false)
        }
      }
    },
    [activeBoardIdRef, setActiveDoc, setDocLoading, setSaveStatus],
  )

  const attachEditor = React.useCallback(
    (editor: Editor | null) => {
      editorRef.current = editor
      if (!editor) return
      const items = collectLinkedImagesFromEditor()
      setLinkedImages(items)
      void checkAllLinksWithItems(items)
    },
    [checkAllLinksWithItems, collectLinkedImagesFromEditor, editorRef, setLinkedImages],
  )

  const refreshBoards = React.useCallback(async () => {
    setBoardsLoading(true)
    setBoardsError(null)
    try {
      const res = await rpcCall<{ readonly boards: readonly BoardMeta[] }>('canvas.boards.list', {})
      setBoards(res.boards)
      const current = activeBoardIdRef.current
      const chosen = res.boards.some(b => b.id === current)
        ? current
        : (res.boards[0]?.id ?? '')
      if (chosen && chosen !== current) {
        setActiveBoardId(chosen)
        activeBoardIdRef.current = chosen
        writeStoredActiveBoardId(chosen)
      }
      if (chosen) {
        await loadBoardDocument(chosen)
      }
    } catch (err) {
      setBoardsError(err instanceof Error ? err.message : String(err))
    } finally {
      setBoardsLoading(false)
    }
  }, [
    activeBoardIdRef,
    loadBoardDocument,
    setActiveBoardId,
    setBoards,
    setBoardsError,
    setBoardsLoading,
  ])

  useFolioEvents({
    onInvalidate: ev => {
      if (ev.scope === 'canvas' || ev.scope === '*') {
        void rpcCall<{ readonly boards: readonly BoardMeta[] }>('canvas.boards.list', {})
          .then(res => setBoards(res.boards))
          .catch(() => {})
      }
    },
  })

  const selectBoard = React.useCallback(
    async (id: string) => {
      if (id === activeBoardIdRef.current && activeDocIdRef.current === id) return
      if (dirtyRef.current) {
        await saveNow()
      }
      setLinkedImages([])
      updateLinkStatuses({})
      setSelectedBrokenAssetId(null)
      setActiveBoardId(id)
      activeBoardIdRef.current = id
      writeStoredActiveBoardId(id)
      await loadBoardDocument(id)
    },
    [
      activeBoardIdRef,
      activeDocIdRef,
      dirtyRef,
      loadBoardDocument,
      saveNow,
      setActiveBoardId,
      setLinkedImages,
      setSelectedBrokenAssetId,
      updateLinkStatuses,
    ],
  )

  const createBoard = React.useCallback(
    async (title?: string): Promise<BoardMeta | null> => {
      try {
        if (dirtyRef.current) {
          await saveNow()
        }
        const res = await rpcCall<{ readonly board: BoardMeta }>('canvas.boards.create', {
          title,
        })
        setBoards(prev => [res.board, ...prev])
        await selectBoard(res.board.id)
        return res.board
      } catch (err) {
        toast({
          title: '创建画板失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
        return null
      }
    },
    [dirtyRef, saveNow, selectBoard, setBoards],
  )

  const renameBoard = React.useCallback(async (id: string, title: string) => {
    const trimmed = title.trim()
    if (!trimmed) return
    try {
      const res = await rpcCall<{ readonly board: BoardMeta }>('canvas.boards.rename', {
        id,
        title: trimmed,
      })
      setBoards(prev => prev.map(b => (b.id === id ? res.board : b)))
    } catch (err) {
      toast({
        title: '重命名画板失败',
        description: err instanceof Error ? err.message : String(err),
        tone: 'danger',
      })
    }
  }, [setBoards])

  const duplicateBoard = React.useCallback(
    async (id: string) => {
      try {
        if (id === activeBoardIdRef.current && dirtyRef.current) {
          await saveNow()
        }
        const res = await rpcCall<{ readonly board: BoardMeta }>('canvas.boards.duplicate', {
          id,
        })
        setBoards(prev => [res.board, ...prev])
        await selectBoard(res.board.id)
      } catch (err) {
        toast({
          title: '复制画板失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [activeBoardIdRef, dirtyRef, saveNow, selectBoard, setBoards],
  )

  const deleteBoard = React.useCallback(
    async (id: string) => {
      try {
        const res = await rpcCallWithConfirmation<{
          readonly deletedId: string
          readonly boards: readonly BoardMeta[]
        }>('canvas.boards.delete', { id })
        setBoards(res.boards)
        if (activeBoardIdRef.current === id) {
          const nextId = res.boards[0]?.id ?? ''
          setActiveBoardId(nextId)
          activeBoardIdRef.current = nextId
          writeStoredActiveBoardId(nextId)
          if (nextId) await loadBoardDocument(nextId)
        }
      } catch (err) {
        toast({
          title: '删除画板失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
      }
    },
    [activeBoardIdRef, loadBoardDocument, setActiveBoardId, setBoards],
  )

  return React.useMemo(
    () => ({
      attachEditor,
      collectLinkedImagesFromEditor,
      syncLinkedImagesFromEditor,
      saveNow,
      scheduleSave,
      loadBoardDocument,
      refreshBoards,
      selectBoard,
      createBoard,
      renameBoard,
      duplicateBoard,
      deleteBoard,
    }),
    [
      attachEditor,
      collectLinkedImagesFromEditor,
      createBoard,
      deleteBoard,
      duplicateBoard,
      loadBoardDocument,
      refreshBoards,
      renameBoard,
      saveNow,
      scheduleSave,
      selectBoard,
      syncLinkedImagesFromEditor,
    ],
  )
}
