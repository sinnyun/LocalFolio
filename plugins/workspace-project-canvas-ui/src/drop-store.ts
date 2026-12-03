import * as React from 'react'
import type { DropTarget } from './canvas-geometry.js'

export interface DropStore {
  get(): DropTarget | null
  set(next: DropTarget | null): void
  subscribe(listener: () => void): () => void
}

function sameDrop(a: DropTarget | null, b: DropTarget | null): boolean {
  if (a === b) return true
  if (!a || !b || a.kind !== b.kind || a.branchId !== b.branchId) return false
  if (a.kind === 'staging' && b.kind === 'staging') return true
  if (a.kind === 'stage' && b.kind === 'stage') return a.stageId === b.stageId
  if (a.kind === 'merge' && b.kind === 'merge') return a.mergeId === b.mergeId && a.mergeKind === b.mergeKind
  return false
}

export function createDropStore(): DropStore {
  let current: DropTarget | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => current,
    set(next) {
      if (sameDrop(current, next)) return
      current = next
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

export function useIsDropTarget(
  store: DropStore,
  predicate: (target: DropTarget | null) => boolean,
): boolean {
  return React.useSyncExternalStore(
    store.subscribe,
    () => predicate(store.get()),
    () => false,
  )
}
