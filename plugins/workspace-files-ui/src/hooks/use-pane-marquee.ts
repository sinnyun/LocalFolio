import * as React from 'react'
import type { PaneId } from '../types.js'

/** 拖动框选阈值：小于这个位移仍视为普通单击，避免破坏双击与点击。 */
const MARQUEE_THRESHOLD_PX = 4

export interface MarqueeRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export function normalizeMarqueeRect(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
): MarqueeRect {
  return {
    left: Math.min(startX, endX),
    top: Math.min(startY, endY),
    width: Math.abs(endX - startX),
    height: Math.abs(endY - startY),
  }
}

export function boxesIntersect(a: Box, b: Box): boolean {
  return (
    a.left < b.left + b.width &&
    a.left + a.width > b.left &&
    a.top < b.top + b.height &&
    a.top + a.height > b.top
  )
}

/**
 * 双击空白处的判定：目标在文件视图滚动区里，且不在条目、分组头、按钮或输入控件上。
 * 侧栏、工具栏、检查器都不算“文件视图空白处”。
 */
export function isBlankPaneArea(target: EventTarget | null, paneId: PaneId): boolean {
  if (!(target instanceof Element)) return false
  if (target.closest('input, textarea, select, [contenteditable="true"]')) return false
  if (
    target.closest(
      '[data-lf-file-item], [data-lf-collection-item], [data-lf-collection-group], button, a',
    )
  ) {
    return false
  }
  return Boolean(target.closest(`[data-lf-files-viewport="${paneId}"]`))
}

/** 点击滚动条本身不算空白处，否则拖动滚动条会误清空选中。 */
function isViewportScrollbar(
  viewport: HTMLElement,
  point: { clientX: number; clientY: number },
): boolean {
  const rect = viewport.getBoundingClientRect()
  const withinX = point.clientX >= rect.left && point.clientX <= rect.left + viewport.clientWidth
  const withinY = point.clientY >= rect.top && point.clientY <= rect.top + viewport.clientHeight
  return !withinX || !withinY
}

export interface PaneMarqueeOptions {
  readonly paneId: PaneId
  readonly paneSectionRef: React.RefObject<HTMLElement | null>
  readonly onSelectPaths: (paths: readonly string[], additive: boolean) => void
  readonly onClearSelection: () => void
}

export interface PaneMarqueeController {
  readonly rect: MarqueeRect | null
  readonly handlePointerDown: (event: React.PointerEvent<HTMLElement>) => void
  readonly handlePointerMove: (event: React.PointerEvent<HTMLElement>) => void
  readonly handlePointerUp: (event: React.PointerEvent<HTMLElement>) => void
  readonly handlePointerCancel: () => void
}

interface DragSession {
  readonly startX: number
  readonly startY: number
  readonly additive: boolean
  active: boolean
  captured: boolean
  pointerId: number
}

/**
 * 在文件视图空白处按住左键拖出选框，按当前可见条目做矩形命中多选。
 * Ctrl/Cmd 拖动是追加选择；没有命中的一次普通单击会清空选择。
 */
export function usePaneMarquee({
  paneId,
  paneSectionRef,
  onSelectPaths,
  onClearSelection,
}: PaneMarqueeOptions): PaneMarqueeController {
  const sessionRef = React.useRef<DragSession | null>(null)
  const [rect, setRect] = React.useState<MarqueeRect | null>(null)

  const handlePointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      if (!isBlankPaneArea(event.target, paneId)) return
      const viewport = (event.target as Element).closest<HTMLElement>(
        `[data-lf-files-viewport="${paneId}"]`,
      )
      if (!viewport) return
      if (isViewportScrollbar(viewport, event)) return

      const pane = paneSectionRef.current
      if (!pane) return
      // 关键：普通点击 / 双击时**不要**立刻捕获指针。捕获会把后续 click / dblclick
      // 的目标改写到栏容器上，导致「双击空白返回上一级」变成清空选择。
      // 只有真正拖过阈值、进入框选后才在 pointermove 里捕获。
      sessionRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        additive: event.ctrlKey || event.metaKey,
        active: false,
        captured: false,
        pointerId: event.pointerId,
      }
    },
    [paneId, paneSectionRef],
  )

  const handlePointerMove = React.useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const session = sessionRef.current
      const pane = paneSectionRef.current
      if (!session || !pane || event.pointerId !== session.pointerId) return
      const dx = event.clientX - session.startX
      const dy = event.clientY - session.startY
      if (!session.active) {
        if (Math.hypot(dx, dy) < MARQUEE_THRESHOLD_PX) return
        session.active = true
        try {
          event.currentTarget.setPointerCapture(session.pointerId)
          session.captured = true
        } catch {
          // 捕获不可用时仍会收到栏内移动，足够完成一次普通框选。
        }
      }
      const paneRect = pane.getBoundingClientRect()
      setRect(
        normalizeMarqueeRect(
          session.startX - paneRect.left,
          session.startY - paneRect.top,
          event.clientX - paneRect.left,
          event.clientY - paneRect.top,
        ),
      )
    },
    [paneSectionRef],
  )

  const finish = React.useCallback(
    (event: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
      const session = sessionRef.current
      sessionRef.current = null
      setRect(null)
      if (!session) return
      if (session.captured) {
        try {
          event.currentTarget.releasePointerCapture(session.pointerId)
        } catch {
          // 指针捕获可能已被浏览器释放。
        }
      }
      if (cancelled) return

      const pane = paneSectionRef.current
      if (!pane) return
      if (!session.active) {
        if (!session.additive) onClearSelection()
        return
      }

      const paneRect = pane.getBoundingClientRect()
      const marquee = normalizeMarqueeRect(
        session.startX - paneRect.left,
        session.startY - paneRect.top,
        event.clientX - paneRect.left,
        event.clientY - paneRect.top,
      )
      if (marquee.width < 1 && marquee.height < 1) return

      const paths: string[] = []
      for (const item of pane.querySelectorAll<HTMLElement>('[data-lf-file-item]')) {
        const path = item.getAttribute('data-lf-file-item')
        if (!path) continue
        const itemRect = item.getBoundingClientRect()
        const box: Box = {
          left: itemRect.left - paneRect.left,
          top: itemRect.top - paneRect.top,
          width: itemRect.width,
          height: itemRect.height,
        }
        if (boxesIntersect(marquee, box)) paths.push(path)
      }
      if (paths.length > 0) onSelectPaths(paths, session.additive)
      else if (!session.additive) onClearSelection()
    },
    [onClearSelection, onSelectPaths, paneSectionRef],
  )

  const handlePointerUp = React.useCallback(
    (event: React.PointerEvent<HTMLElement>) => finish(event, false),
    [finish],
  )
  const handlePointerCancel = React.useCallback(() => {
    sessionRef.current = null
    setRect(null)
  }, [])

  React.useEffect(() => {
    return () => {
      sessionRef.current = null
    }
  }, [])

  return {
    rect,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
  }
}
