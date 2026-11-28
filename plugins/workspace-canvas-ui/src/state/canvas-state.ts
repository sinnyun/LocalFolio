import * as React from 'react'
import type {
  CanvasLinkResolveResult,
  CanvasLinkSourceProvider,
  FolioCanvasService,
} from '@folio/base-contract'
import { rpcCall } from '@folio/base-contract/rpc'
import { atom, type Editor } from 'tldraw'
import type {
  BoardDocument,
  BoardLinkedImageItem,
  BoardMeta,
  CanvasCacheStats,
  LinkCheckEntry,
  LinkStatus,
  PickerRequest,
} from '../types.js'

const ACTIVE_BOARD_STORAGE_KEY = 'folio.canvas.activeBoard'
export const SAVE_DEBOUNCE_MS = 800
const EMPTY_LINK_SOURCES: readonly CanvasLinkSourceProvider[] = []
const GET_EMPTY_LINK_SOURCES = () => EMPTY_LINK_SOURCES
const NOOP_SUBSCRIBE = () => () => {}

function readStoredActiveBoardId(): string {
  try {
    return typeof localStorage !== 'undefined'
      ? (localStorage.getItem(ACTIVE_BOARD_STORAGE_KEY) ?? '')
      : ''
  } catch {
    return ''
  }
}

export function writeStoredActiveBoardId(id: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACTIVE_BOARD_STORAGE_KEY, id)
    }
  } catch {
    // ignore storage failures
  }
}

export function createLinkId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `link-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function normalizePathKey(p: string): string {
  return p.trim().toLowerCase()
}

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error'

/**
 * tldraw 的 atom 只用到 get/set；这里用结构类型接收，创建点仍留在 Provider 实例内。
 */
export interface LinkStatusAtom {
  get(): Readonly<Record<string, LinkStatus>>
  set(value: Readonly<Record<string, LinkStatus>>): void
}

export interface CanvasStateView {
  readonly boards: readonly BoardMeta[]
  readonly boardsLoading: boolean
  readonly boardsError: string | null
  readonly activeBoardId: string
  readonly activeBoard: BoardMeta | null
  readonly activeDoc: BoardDocument | null
  readonly docLoading: boolean
  readonly saveStatus: SaveStatus
  readonly linkedImages: readonly BoardLinkedImageItem[]
  readonly linkSources: readonly CanvasLinkSourceProvider[]
  readonly brokenCount: number
  readonly relinkPanelOpen: boolean
  readonly relinkFilter: 'all' | 'missing'
  readonly selectedBrokenAssetId: string | null
  readonly pickerRequest: PickerRequest | null
  readonly cacheStats: CanvasCacheStats | null
  readonly setRelinkPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  readonly setRelinkFilter: React.Dispatch<React.SetStateAction<'all' | 'missing'>>
  readonly setSelectedBrokenAssetId: React.Dispatch<React.SetStateAction<string | null>>
}

/**
 * 域 hook 只拿到这份容器：成员身份在 Provider 生命周期内恒定（refs / setters /
 * useCallback([]) 助手），因此下游 hook 的依赖数组不会抖动。
 */
export interface CanvasRuntime {
  readonly setBoards: React.Dispatch<React.SetStateAction<readonly BoardMeta[]>>
  readonly setBoardsLoading: React.Dispatch<React.SetStateAction<boolean>>
  readonly setBoardsError: React.Dispatch<React.SetStateAction<string | null>>
  readonly setActiveBoardId: React.Dispatch<React.SetStateAction<string>>
  readonly setActiveDoc: React.Dispatch<React.SetStateAction<BoardDocument | null>>
  readonly setDocLoading: React.Dispatch<React.SetStateAction<boolean>>
  readonly setSaveStatus: React.Dispatch<React.SetStateAction<SaveStatus>>
  readonly setLinkedImages: React.Dispatch<React.SetStateAction<readonly BoardLinkedImageItem[]>>
  readonly setSelectedBrokenAssetId: React.Dispatch<React.SetStateAction<string | null>>
  readonly setPickerRequest: React.Dispatch<React.SetStateAction<PickerRequest | null>>
  readonly setCacheStats: React.Dispatch<React.SetStateAction<CanvasCacheStats | null>>
  readonly editorRef: React.MutableRefObject<Editor | null>
  readonly saveTimerRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>
  readonly dirtyRef: React.MutableRefObject<boolean>
  readonly activeBoardIdRef: React.MutableRefObject<string>
  readonly activeDocIdRef: React.MutableRefObject<string | null>
  readonly linkedImagesRef: React.MutableRefObject<readonly BoardLinkedImageItem[]>
  readonly linkStatusesRef: React.MutableRefObject<Readonly<Record<string, LinkStatus>>>
  readonly linkStatusesAtomRef: React.MutableRefObject<LinkStatusAtom>
  readonly linkSourcesRef: React.MutableRefObject<readonly CanvasLinkSourceProvider[]>
  readonly updateLinkStatuses: (
    nextOrUpdater:
      | Readonly<Record<string, LinkStatus>>
      | ((prev: Readonly<Record<string, LinkStatus>>) => Readonly<Record<string, LinkStatus>>),
  ) => void
  readonly checkAllLinksWithItems: (items: readonly BoardLinkedImageItem[]) => Promise<void>
  readonly resolveLocalPathsWithProviders: (
    paths: readonly string[],
  ) => Promise<readonly CanvasLinkResolveResult[]>
}

export interface CanvasState {
  readonly view: CanvasStateView
  readonly runtime: CanvasRuntime
}

export function useCanvasState(canvasService?: FolioCanvasService): CanvasState {
  const linkSources = React.useSyncExternalStore(
    canvasService?.subscribe ?? NOOP_SUBSCRIBE,
    canvasService?.listLinkSources ?? GET_EMPTY_LINK_SOURCES,
    GET_EMPTY_LINK_SOURCES,
  )
  const linkSourcesRef = React.useRef(linkSources)
  linkSourcesRef.current = linkSources
  const [boards, setBoards] = React.useState<readonly BoardMeta[]>([])
  const [boardsLoading, setBoardsLoading] = React.useState(true)
  const [boardsError, setBoardsError] = React.useState<string | null>(null)
  const [activeBoardId, setActiveBoardId] = React.useState<string>(() => readStoredActiveBoardId())
  const [activeDoc, setActiveDoc] = React.useState<BoardDocument | null>(null)
  const [docLoading, setDocLoading] = React.useState(false)
  const [saveStatus, setSaveStatus] = React.useState<SaveStatus>('saved')

  const [linkedImages, setLinkedImages] = React.useState<readonly BoardLinkedImageItem[]>([])
  const [linkStatuses, setLinkStatuses] = React.useState<Readonly<Record<string, LinkStatus>>>({})
  const linkStatusesRef = React.useRef<Readonly<Record<string, LinkStatus>>>({})
  linkStatusesRef.current = linkStatuses
  const linkStatusesAtomRef = React.useRef<LinkStatusAtom>(
    atom<Readonly<Record<string, LinkStatus>>>('folioLinkStatuses', {}),
  )

  const updateLinkStatuses = React.useCallback(
    (
      nextOrUpdater:
        | Readonly<Record<string, LinkStatus>>
        | ((prev: Readonly<Record<string, LinkStatus>>) => Readonly<Record<string, LinkStatus>>),
    ) => {
      const next =
        typeof nextOrUpdater === 'function'
          ? nextOrUpdater(linkStatusesRef.current)
          : nextOrUpdater
      linkStatusesRef.current = next
      linkStatusesAtomRef.current.set(next)
      setLinkStatuses(next)
    },
    [],
  )

  const [relinkPanelOpen, setRelinkPanelOpen] = React.useState(false)
  const [relinkFilter, setRelinkFilter] = React.useState<'all' | 'missing'>('all')
  const [selectedBrokenAssetId, setSelectedBrokenAssetId] = React.useState<string | null>(null)
  const [pickerRequest, setPickerRequest] = React.useState<PickerRequest | null>(null)
  const [cacheStats, setCacheStats] = React.useState<CanvasCacheStats | null>(null)

  const editorRef = React.useRef<Editor | null>(null)
  const saveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const dirtyRef = React.useRef(false)
  const activeBoardIdRef = React.useRef(activeBoardId)
  activeBoardIdRef.current = activeBoardId
  const activeDocIdRef = React.useRef<string | null>(activeDoc?.id ?? null)
  activeDocIdRef.current = activeDoc?.id ?? null
  const linkedImagesRef = React.useRef(linkedImages)
  linkedImagesRef.current = linkedImages

  const activeBoard = React.useMemo(
    () => boards.find(b => b.id === activeBoardId) ?? null,
    [boards, activeBoardId],
  )

  const brokenCount = React.useMemo(
    () => linkedImages.filter(item => item.status === 'missing').length,
    [linkedImages],
  )

  const checkAllLinksWithItems = React.useCallback(
    async (items: readonly BoardLinkedImageItem[]) => {
      if (items.length === 0) {
        updateLinkStatuses({})
        return
      }
      const paths = items.map(i => i.meta.localPath)
      try {
        const res = await rpcCall<{ readonly items: readonly LinkCheckEntry[] }>(
          'canvas.links.check',
          { paths },
        )
        const byPath = new Map<string, boolean>()
        for (const entry of res.items) {
          byPath.set(normalizePathKey(entry.path), entry.exists)
        }
        const nextStatuses: Record<string, LinkStatus> = {}
        let nextBroken = 0
        for (const item of items) {
          const exists = byPath.get(normalizePathKey(item.meta.localPath))
          const status: LinkStatus = exists === false ? 'missing' : 'ok'
          nextStatuses[item.meta.linkId] = status
          if (status === 'missing') nextBroken += 1
        }
        updateLinkStatuses(nextStatuses)
        setLinkedImages(prev =>
          prev.map(item => ({
            ...item,
            status: nextStatuses[item.meta.linkId] ?? item.status,
          })),
        )
        setBoards(prev =>
          prev.map(b =>
            b.id === activeBoardIdRef.current
              ? { ...b, imageCount: items.length, brokenCount: nextBroken }
              : b,
          ),
        )
      } catch {
        // Keep current status on transient error
      }
    },
    [updateLinkStatuses],
  )

  const resolveLocalPathsWithProviders = React.useCallback(
    async (paths: readonly string[]): Promise<readonly CanvasLinkResolveResult[]> => {
      const resolved: Array<{ localPath: string; meta: Record<string, unknown> }> = paths.map(
        localPath => ({ localPath, meta: {} }),
      )
      for (const provider of linkSourcesRef.current) {
        if (typeof provider.resolveLocalPaths !== 'function') continue
        try {
          const results = await provider.resolveLocalPaths(resolved.map(r => r.localPath))
          for (let idx = 0; idx < resolved.length; idx += 1) {
            const hit = results[idx]
            if (!hit) continue
            resolved[idx] = {
              localPath: hit.localPath || resolved[idx]!.localPath,
              meta: hit.meta ? { ...resolved[idx]!.meta, ...hit.meta } : resolved[idx]!.meta,
            }
          }
        } catch (err) {
          console.warn(
            `[workspace-canvas-ui] link source "${provider.id}" resolveLocalPaths failed`,
            err,
          )
        }
      }
      return resolved
    },
    [],
  )

  const runtime: CanvasRuntime = React.useMemo(
    () => ({
      setBoards,
      setBoardsLoading,
      setBoardsError,
      setActiveBoardId,
      setActiveDoc,
      setDocLoading,
      setSaveStatus,
      setLinkedImages,
      setSelectedBrokenAssetId,
      setPickerRequest,
      setCacheStats,
      editorRef,
      saveTimerRef,
      dirtyRef,
      activeBoardIdRef,
      activeDocIdRef,
      linkedImagesRef,
      linkStatusesRef,
      linkStatusesAtomRef,
      linkSourcesRef,
      updateLinkStatuses,
      checkAllLinksWithItems,
      resolveLocalPathsWithProviders,
    }),
    [updateLinkStatuses, checkAllLinksWithItems, resolveLocalPathsWithProviders],
  )

  const view: CanvasStateView = {
    boards,
    boardsLoading,
    boardsError,
    activeBoardId,
    activeBoard,
    activeDoc,
    docLoading,
    saveStatus,
    linkedImages,
    linkSources,
    brokenCount,
    relinkPanelOpen,
    relinkFilter,
    selectedBrokenAssetId,
    pickerRequest,
    cacheStats,
    setRelinkPanelOpen,
    setRelinkFilter,
    setSelectedBrokenAssetId,
  }

  return { view, runtime }
}
