// @vitest-environment happy-dom
import * as React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import {
  dispatchFolioInvalidate,
  dispatchFolioTopic,
  useActionQuery,
  useFolioInvalidate,
  useFolioTopic,
} from '../rpc-client.js'

interface DemoPayload {
  readonly items: ReadonlyArray<{ readonly id: string; readonly count: number }>
}

describe('rpc-client targeted invalidation & topic hooks', () => {
  const fetchSpy = vi.fn()

  beforeEach(() => {
    fetchSpy.mockReset()
    vi.stubGlobal('fetch', fetchSpy)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('respects autoInvalidate: false, shouldInvalidate, and mergeData structural sharing', async () => {
    let callCount = 0
    const firstItem = { id: 'a', count: 1 }
    const secondItem = { id: 'b', count: 2 }

    fetchSpy.mockImplementation(async () => {
      callCount += 1
      const payload: DemoPayload =
        callCount === 1
          ? { items: [firstItem, secondItem] }
          : { items: [{ id: 'a', count: 1 }, { id: 'b', count: 9 }] }
      return new Response(JSON.stringify({ ok: true, data: payload }), { status: 200 })
    })

    const snapshots: Array<DemoPayload | undefined> = []

    function Probe(): React.ReactElement {
      const q = useActionQuery<DemoPayload>(
        'projects.libraries.list',
        {},
        {
          autoInvalidate: true,
          shouldInvalidate: ev => ev.scope === 'projects' && ev.target === 'prj_2',
          mergeData: (prev, next) => {
            if (!prev) return next
            return {
              items: next.items.map(item => {
                const old = prev.items.find(p => p.id === item.id)
                return old && old.count === item.count ? old : item
              }),
            }
          },
        },
      )
      snapshots.push(q.data)
      return <div data-testid="count">{q.data?.items[1]?.count ?? 'loading'}</div>
    }

    function ManualProbe(): React.ReactElement {
      const q = useActionQuery<DemoPayload>(
        'projects.detail.get',
        {},
        { autoInvalidate: false },
      )
      return <div data-testid="manual">{q.data ? 'loaded' : 'loading'}</div>
    }

    render(
      <>
        <Probe />
        <ManualProbe />
      </>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('count').textContent).toBe('2')
      expect(screen.getByTestId('manual').textContent).toBe('loaded')
    })
    expect(callCount).toBe(2)
    const firstSnap = snapshots.find((s): s is DemoPayload => s !== undefined)!
    const initialA = firstSnap.items[0]
    const initialB = firstSnap.items[1]

    // Non-matching target should NOT trigger refetch on either hook
    act(() => {
      dispatchFolioInvalidate({ scope: 'projects', target: 'prj_1', ts: 1 })
    })
    await new Promise(r => setTimeout(r, 30))
    expect(callCount).toBe(2)

    // Matching target triggers refetch ONLY on Probe, and mergeData preserves unchanged item 'a'
    act(() => {
      dispatchFolioInvalidate({ scope: 'projects', target: 'prj_2', ts: 2 })
    })
    await waitFor(() => {
      expect(screen.getByTestId('count').textContent).toBe('9')
    })
    expect(callCount).toBe(3)
    const latest = snapshots[snapshots.length - 1]!
    expect(latest.items[0]).toBe(initialA)
    expect(latest.items[1]).not.toBe(initialB)
  })

  it('delivers targeted invalidate and topic events and cleans up on unmount', () => {
    const invalidateSpy = vi.fn()
    const topicSpy = vi.fn()

    function Listener(): null {
      useFolioInvalidate(invalidateSpy)
      useFolioTopic<{ projectId: string }>('thumbs:updated', topicSpy)
      return null
    }

    const { unmount } = render(<Listener />)
    act(() => {
      dispatchFolioInvalidate({ scope: 'projects', target: 'prj_9', ts: 1 })
      dispatchFolioTopic({ topic: 'thumbs:updated', payload: { projectId: 'prj_9' }, ts: 1 })
    })

    expect(invalidateSpy).toHaveBeenCalledTimes(1)
    expect(invalidateSpy).toHaveBeenCalledWith({ scope: 'projects', target: 'prj_9', ts: 1 })
    expect(topicSpy).toHaveBeenCalledTimes(1)
    expect(topicSpy).toHaveBeenCalledWith(
      { projectId: 'prj_9' },
      expect.objectContaining({ topic: 'thumbs:updated', payload: { projectId: 'prj_9' } }),
    )

    unmount()
    act(() => {
      dispatchFolioInvalidate({ scope: 'projects', target: 'prj_9', ts: 2 })
      dispatchFolioTopic({ topic: 'thumbs:updated', payload: { projectId: 'prj_9' }, ts: 2 })
    })
    expect(invalidateSpy).toHaveBeenCalledTimes(1)
    expect(topicSpy).toHaveBeenCalledTimes(1)
  })
})
