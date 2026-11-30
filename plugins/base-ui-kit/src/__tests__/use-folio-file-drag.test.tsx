// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import type * as React from 'react'
import type { FolioFileDragSession, FolioInteractionsService } from '@folio/base-contract'
import { useFolioFileDrag, type FolioFileDragTarget } from '../hooks/use-folio-file-drag.js'

interface SessionStub {
  ready: boolean
  readonly prepare: ReturnType<typeof vi.fn>
  readonly setFallbackPayload: ReturnType<typeof vi.fn>
  readonly start: ReturnType<typeof vi.fn>
  readonly release: ReturnType<typeof vi.fn>
  readonly dispose: ReturnType<typeof vi.fn>
}

function createSessionStub(): SessionStub {
  return {
    ready: true,
    prepare: vi.fn(),
    setFallbackPayload: vi.fn(),
    start: vi.fn(() => false),
    release: vi.fn(),
    dispose: vi.fn(),
  }
}

function createInteractions(session: SessionStub): FolioInteractionsService {
  return {
    hasNativeContextMenu: () => false,
    hasNativeFileDrag: () => true,
    canSaveAs: () => false,
    registerContextMenu: () => () => {},
    openContextMenu: () => {},
    closeContextMenu: () => {},
    notify: () => {},
    createFileDragSession: () => session as unknown as FolioFileDragSession,
    readDroppedFile: () => undefined,
    copyImage: async () => {},
    saveFile: async () => {},
  }
}

const TARGET: FolioFileDragTarget = {
  key: 'C:\\a.png',
  source: { kind: 'url', url: '/lf/files/download?path=C%3A%5Ca.png', name: 'a.png' },
  fallbackPaths: ['C:\\a.png'],
  sourceWorkspace: 'files',
}

function dragStartEvent(): {
  readonly event: React.DragEvent<HTMLElement>
  readonly prevented: () => boolean
} {
  let prevented = false
  const event = {
    dataTransfer: {} as DataTransfer,
    currentTarget: document.createElement('div'),
    preventDefault: () => {
      prevented = true
    },
  } as unknown as React.DragEvent<HTMLElement>
  return { event, prevented: () => prevented }
}

describe('useFolioFileDrag', () => {
  afterEach(cleanup)

  it('prepares on pointer down, then lets the session own the drag', () => {
    const session = createSessionStub()
    const { result } = renderHook(() => useFolioFileDrag(createInteractions(session)))

    act(() => {
      result.current.onPointerDown(TARGET, {
        button: 0,
      } as unknown as React.PointerEvent<HTMLElement>)
    })
    expect(session.prepare).toHaveBeenCalledTimes(1)

    const { event, prevented } = dragStartEvent()
    act(() => {
      result.current.onDragStart(TARGET, event)
    })
    // 原生接管（start 返回 false）时调用方必须 preventDefault。
    expect(session.start).toHaveBeenCalledTimes(1)
    expect(prevented()).toBe(true)
  })

  it('cancels a drag without a ready payload instead of starting a text drag', () => {
    const session = createSessionStub()
    const { result } = renderHook(() => useFolioFileDrag(createInteractions(session)))

    const { event, prevented } = dragStartEvent()
    act(() => {
      result.current.onDragStart(TARGET, event)
    })
    expect(prevented()).toBe(true)
    // 没准备好就取消本次手势，但预热要继续跑。
    expect(session.prepare).toHaveBeenCalled()

    session.start.mockReturnValue(true)
    const browser = dragStartEvent()
    act(() => {
      result.current.onDragStart(TARGET, browser.event)
    })
    expect(browser.prevented()).toBe(false)
  })

  it('keeps the prepared handle after a drag and releases it when the view unmounts', () => {
    const session = createSessionStub()
    const view = renderHook(() => useFolioFileDrag(createInteractions(session)))

    act(() => {
      view.result.current.onPointerDown(TARGET, {
        button: 0,
      } as unknown as React.PointerEvent<HTMLElement>)
      view.result.current.onDragEnd(TARGET)
    })
    // 拖完先留着给连拖，不立刻释放。
    expect(session.release).not.toHaveBeenCalled()
    expect(session.dispose).not.toHaveBeenCalled()

    view.unmount()
    expect(session.dispose).toHaveBeenCalledTimes(1)
  })

  it('does nothing without an interactions service', () => {
    const { result } = renderHook(() => useFolioFileDrag(undefined))
    const { event, prevented } = dragStartEvent()
    act(() => {
      result.current.onPointerDown(TARGET, {
        button: 0,
      } as unknown as React.PointerEvent<HTMLElement>)
      result.current.onDragStart(TARGET, event)
    })
    expect(prevented()).toBe(false)
  })
})
