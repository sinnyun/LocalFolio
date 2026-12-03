import type { XYPosition } from '@xyflow/react'

export type DropTarget =
  | {
      readonly kind: 'merge'
      readonly mergeKind: 'reference' | 'stack'
      readonly mergeId: string
      readonly branchId: string
      readonly stageId: string | null
    }
  | {
      readonly kind: 'stage'
      readonly branchId: string
      readonly stageId: string
    }
  | {
      readonly kind: 'staging'
      readonly branchId: string
      readonly stageId: null
    }

export function pointerPosition(event: MouseEvent | TouchEvent): XYPosition | undefined {
  const point = 'changedTouches' in event ? event.changedTouches[0] : event
  return point && { x: point.clientX, y: point.clientY }
}

export function dropTargetAt(
  point: XYPosition,
  target?: EventTarget | null,
  excludeNodeIds?: ReadonlySet<string>,
): DropTarget | null {
  const hits: Element[] = [...(globalThis.document.elementsFromPoint?.(point.x, point.y) ?? [])]
  if (target instanceof Element) {
    const direct = target.closest('[data-merge-id], .pc-stage, .pc-staging, .pc-lane')
    if (direct && !hits.includes(direct)) hits.push(direct)
  }

  for (const hit of hits) {
    if (!(hit instanceof HTMLElement)) continue
    const mergeEl = hit.closest('[data-merge-id]') as HTMLElement | null
    if (mergeEl && !excludeNodeIds?.has(mergeEl.dataset.nodeId ?? '')) {
      const mergeKind = mergeEl.dataset.mergeKind as 'reference' | 'stack' | undefined
      const mergeId = mergeEl.dataset.mergeId
      const branchId = mergeEl.dataset.branchId
      const stageId = mergeEl.dataset.stageId || null
      if (mergeKind && mergeId && branchId) {
        return { kind: 'merge', mergeKind, mergeId, branchId, stageId }
      }
    }
  }

  for (const hit of hits) {
    if (!(hit instanceof HTMLElement)) continue
    const stageEl = hit.closest('.pc-stage') as HTMLElement | null
    if (stageEl?.dataset.stageId && stageEl.dataset.branchId) {
      return { kind: 'stage', stageId: stageEl.dataset.stageId, branchId: stageEl.dataset.branchId }
    }
  }

  for (const hit of hits) {
    if (!(hit instanceof HTMLElement)) continue
    const stagingEl = hit.closest('.pc-staging') as HTMLElement | null
    if (stagingEl) {
      return { kind: 'staging', branchId: stagingEl.dataset.branchId ?? '', stageId: null }
    }
  }

  for (const hit of hits) {
    if (!(hit instanceof HTMLElement)) continue
    const laneEl = hit.closest('.pc-lane') as HTMLElement | null
    if (laneEl?.dataset.branchId) {
      return { kind: 'staging', branchId: laneEl.dataset.branchId, stageId: null }
    }
  }

  return null
}
