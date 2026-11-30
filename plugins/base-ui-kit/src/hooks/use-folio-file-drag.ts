import * as React from 'react'
import type {
  FolioFileDragSession,
  FolioFileDragSource,
  FolioInteractionsService,
} from '@folio/base-contract'

/** 悬停多久后开始预热：太短会让鼠标扫过就触发整份文件读取。 */
const PREHEAT_DELAY_MS = 80
/** 离开条目后多久释放预热句柄。 */
const LEAVE_RELEASE_MS = 5_000
/** 一次拖拽结束后多久释放句柄：留一点时间给用户连拖第二次。 */
const DRAG_RELEASE_MS = 15_000
/** 拖拽确实带走了文件之后，句柄只需要再留一小会儿。 */
const DRAG_DONE_RELEASE_MS = 3_000
/** 超过这个体积就不在悬停时预热，避免无谓地读一份大文件。 */
const PREHEAT_MAX_BYTES = 32 * 1024 * 1024

/**
 * 一次可拖出的文件：界面只需要给它一个稳定的 `key` 和文件来源。
 *
 * `resolveFallbackPaths` 用来补跨工作区拖拽用的磁盘路径——归档内条目要先提取，
 * 所以只能在拖动开始后异步补上；补不上也不影响把原件拖到系统其他程序。
 */
export interface FolioFileDragTarget {
  readonly key: string
  readonly source: FolioFileDragSource
  readonly fallbackPaths?: readonly string[]
  readonly sourceWorkspace?: string
  /** 用于判断值不值得悬停预热；未知时总是预热。 */
  readonly size?: number
  resolveFallbackPaths?: () => Promise<readonly string[] | null>
}

export interface FolioFileDragController {
  /** 宿主是否提供拖拽能力；为 false 时界面不应把条目标成可拖。 */
  readonly enabled: boolean
  onPointerDown(target: FolioFileDragTarget, event: React.PointerEvent<HTMLElement>): void
  onPointerEnter(target: FolioFileDragTarget): void
  onPointerLeave(target: FolioFileDragTarget): void
  onDragStart(target: FolioFileDragTarget, event: React.DragEvent<HTMLElement>): void
  onDragEnd(target: FolioFileDragTarget): void
  disposeAll(): void
}

function clearTimer(timers: Map<string, number>, key: string): void {
  const timer = timers.get(key)
  if (timer === undefined) return
  window.clearTimeout(timer)
  timers.delete(key)
}

/**
 * 把「拖出成真实文件」的样板逻辑收成一处：预热、取消无载荷的拖拽、补齐跨工作区载荷、
 * 拖完释放句柄。消费方只提供 `key` 与文件来源。
 *
 * 关键点是**不在准备完成前释放会话**：`prepare()` 是异步的，如果拖拽一结束就 abort，
 * 首次拖动永远等不到文件载荷，接收方只能拿到 `text/plain` 文件名。
 *
 * 没有 `folioInteractions`（或宿主没有 fileDrag 服务）时全部是空操作，调用点不需要分支。
 */
export function useFolioFileDrag(
  interactions: FolioInteractionsService | undefined,
): FolioFileDragController {
  const sessionsRef = React.useRef(new Map<string, FolioFileDragSession>())
  const releaseTimersRef = React.useRef(new Map<string, number>())
  const hoverTimersRef = React.useRef(new Map<string, number>())
  const draggingRef = React.useRef(new Set<string>())
  const cachedFallbackRef = React.useRef(new Map<string, readonly string[]>())
  const resolvingFallbackRef = React.useRef(new Set<string>())

  const applyFallback = React.useCallback((target: FolioFileDragTarget): void => {
    const cached = cachedFallbackRef.current.get(target.key)
    if (!cached || cached.length === 0) return
    sessionsRef.current.get(target.key)?.setFallbackPayload({
      paths: cached,
      sourceWorkspace: target.sourceWorkspace,
    })
  }, [])

  const ensureSession = React.useCallback(
    (target: FolioFileDragTarget): FolioFileDragSession | null => {
      if (!interactions) return null
      const existing = sessionsRef.current.get(target.key)
      if (existing) return existing
      const session = interactions.createFileDragSession(target.source, {
        paths: target.fallbackPaths ?? [],
        sourceWorkspace: target.sourceWorkspace,
      })
      sessionsRef.current.set(target.key, session)
      applyFallback(target)
      return session
    },
    [applyFallback, interactions],
  )

  const requestFallback = React.useCallback(
    (target: FolioFileDragTarget): void => {
      const resolver = target.resolveFallbackPaths
      if (!resolver || cachedFallbackRef.current.has(target.key)) return
      if (resolvingFallbackRef.current.has(target.key)) return
      resolvingFallbackRef.current.add(target.key)
      void resolver()
        .then(paths => {
          if (!paths || paths.length === 0) return
          cachedFallbackRef.current.set(target.key, paths)
          applyFallback(target)
        })
        .catch(() => {
          // 跨工作区载荷补不上不影响拖出成文件本身。
        })
        .finally(() => {
          resolvingFallbackRef.current.delete(target.key)
        })
    },
    [applyFallback],
  )

  const scheduleRelease = React.useCallback((key: string, delay: number): void => {
    clearTimer(releaseTimersRef.current, key)
    const timer = window.setTimeout(() => {
      releaseTimersRef.current.delete(key)
      if (draggingRef.current.has(key)) {
        // 拖拽还在进行，等它结束再说。
        scheduleRelease(key, delay)
        return
      }
      const session = sessionsRef.current.get(key)
      if (!session) return
      sessionsRef.current.delete(key)
      session.dispose()
    }, delay)
    releaseTimersRef.current.set(key, timer)
  }, [])

  const onPointerDown = React.useCallback(
    (target: FolioFileDragTarget, event: React.PointerEvent<HTMLElement>): void => {
      if (event.button !== 0) return
      clearTimer(releaseTimersRef.current, target.key)
      const session = ensureSession(target)
      if (!session) return
      session.prepare()
      requestFallback(target)
    },
    [ensureSession, requestFallback],
  )

  const onPointerEnter = React.useCallback(
    (target: FolioFileDragTarget): void => {
      if (!interactions) return
      clearTimer(releaseTimersRef.current, target.key)
      if (target.size !== undefined && target.size > PREHEAT_MAX_BYTES) return
      if (hoverTimersRef.current.has(target.key)) return
      const timer = window.setTimeout(() => {
        hoverTimersRef.current.delete(target.key)
        ensureSession(target)?.prepare()
      }, PREHEAT_DELAY_MS)
      hoverTimersRef.current.set(target.key, timer)
    },
    [ensureSession, interactions],
  )

  const onPointerLeave = React.useCallback(
    (target: FolioFileDragTarget): void => {
      clearTimer(hoverTimersRef.current, target.key)
      if (!sessionsRef.current.has(target.key)) return
      if (draggingRef.current.has(target.key)) return
      scheduleRelease(target.key, LEAVE_RELEASE_MS)
    },
    [scheduleRelease],
  )

  const onDragStart = React.useCallback(
    (target: FolioFileDragTarget, event: React.DragEvent<HTMLElement>): void => {
      if (!event.dataTransfer) return
      const session = ensureSession(target)
      if (!session) return
      clearTimer(releaseTimersRef.current, target.key)
      draggingRef.current.add(target.key)
      session.prepare()
      requestFallback(target)
      if (!session.start(event.dataTransfer, event.currentTarget)) {
        // 原生接管或被取消：浏览器拖拽不会再有 dragend，别把拖拽状态永久挂在这个条目上。
        event.preventDefault()
        draggingRef.current.delete(target.key)
        scheduleRelease(target.key, DRAG_RELEASE_MS)
      }
    },
    [ensureSession, requestFallback, scheduleRelease],
  )

  const onDragEnd = React.useCallback(
    (target: FolioFileDragTarget): void => {
      draggingRef.current.delete(target.key)
      const session = sessionsRef.current.get(target.key)
      if (!session) return
      if (session.ready) {
        // 这次拖拽已经带着文件落地，留一小会儿给连拖，然后还给宿主。
        scheduleRelease(target.key, DRAG_DONE_RELEASE_MS)
        return
      }
      // 预热还没完成时不要立刻 abort：下一次拖动还要靠它拿到文件载荷。
      scheduleRelease(target.key, DRAG_RELEASE_MS)
    },
    [scheduleRelease],
  )

  const disposeAll = React.useCallback((): void => {
    for (const timer of hoverTimersRef.current.values()) window.clearTimeout(timer)
    hoverTimersRef.current.clear()
    for (const timer of releaseTimersRef.current.values()) window.clearTimeout(timer)
    releaseTimersRef.current.clear()
    draggingRef.current.clear()
    for (const session of sessionsRef.current.values()) session.dispose()
    sessionsRef.current.clear()
  }, [])

  React.useEffect(() => disposeAll, [disposeAll])

  return React.useMemo(
    () => ({
      enabled: Boolean(interactions),
      onPointerDown,
      onPointerEnter,
      onPointerLeave,
      onDragStart,
      onDragEnd,
      disposeAll,
    }),
    [disposeAll, interactions, onDragEnd, onDragStart, onPointerDown, onPointerEnter, onPointerLeave],
  )
}
