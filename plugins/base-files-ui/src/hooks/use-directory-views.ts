import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import { toPathKey } from '../format.js'
import type { PaneState } from '../types.js'
import { useFilesWorkspaceId } from '../workspace-id.js'

type DirectoryView = Pick<PaneState, 'viewMode' | 'cardSize' | 'sortBy' | 'sortDir'>

export function useDirectoryViews() {
  const workspaceId = useFilesWorkspaceId()
  const views = React.useRef(new Map<string, DirectoryView>())
  const request = React.useRef<Promise<void> | null>(null)
  const queue = React.useRef(Promise.resolve())

  const load = React.useCallback(() => {
    request.current ??= rpcCall<Array<{ path: string; view: DirectoryView }>>(
      'files.prefs.views.get', { workspaceId },
    ).then(values => {
      for (const { path, view } of values) {
        const key = toPathKey(path)
        if (!views.current.has(key)) views.current.set(key, view)
      }
    }).catch(() => {})
    return request.current
  }, [workspaceId])

  const save = React.useCallback((pane: PaneState, patch: Partial<PaneState>): void => {
    if (pane.mode !== 'directory' || !pane.path ||
      (patch.viewMode === undefined && patch.cardSize === undefined &&
        patch.sortBy === undefined && patch.sortDir === undefined)) return

    const key = toPathKey(pane.path)
    const current = views.current.get(key) ?? pane
    const view = {
      viewMode: patch.viewMode ?? current.viewMode,
      cardSize: patch.cardSize ?? current.cardSize,
      sortBy: patch.sortBy ?? current.sortBy,
      sortDir: patch.sortDir ?? current.sortDir,
    }
    views.current.delete(key)
    views.current.set(key, view)
    if (views.current.size > 256) {
      const oldest = views.current.keys().next().value
      if (oldest !== undefined) views.current.delete(oldest)
    }
    queue.current = queue.current.then(async () => {
      if (views.current.get(key) !== view) return
      await rpcCall('files.prefs.views.set', { workspaceId, path: pane.path, view })
    }).catch(() => {})
  }, [workspaceId])

  return { views, load, save }
}
