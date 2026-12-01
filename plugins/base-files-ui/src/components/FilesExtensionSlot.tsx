import * as React from 'react'
import type {
  FilesUiEntryRef,
  FilesUiExtension,
  FilesUiExtensionContext,
} from '@folio/base-contract'
import { toast } from '@folio/base-ui-kit/client'
import { useFilesActions, useFilesActiveLocation, useFilesSelection } from '../context.js'
import { useFilesExtensions } from '../extension-registry.js'
import type { FileEntry } from '../types.js'
import { useFilesWorkspaceId } from '../workspace-id.js'

export type FilesExtensionPoint = 'toolbar' | 'banner' | 'inspector' | 'status'

export class ExtensionBoundary extends React.Component<
  { readonly extensionId: string; readonly children: React.ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  override componentDidCatch(error: unknown): void {
    // 一个扩展崩掉不该让整个文件浏览面白屏，只丢掉它自己那一块。
    console.warn('[folioFiles] 扩展渲染失败', this.props.extensionId, error)
  }

  override render(): React.ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

export function useFilesExtensionContext(): FilesUiExtensionContext {
  const location = useFilesActiveLocation()
  const selection = useFilesSelection()
  const actions = useFilesActions()
  const workspaceId = useFilesWorkspaceId()

  return React.useMemo(
    () => ({
      workspaceId,
      currentPath: location.path === '' ? null : location.path,
      selectedPaths: selection.selectedPaths,
      notify: (message, tone) => {
        toast({ title: message, tone: tone ?? 'neutral' })
      },
      refreshCurrentPane: () => {
        void actions.refreshPane(location.activePaneId)
      },
      navigateTo: (path: string) => {
        void actions.navigateActivePane(path)
      },
    }),
    [actions, location.activePaneId, location.path, selection.selectedPaths, workspaceId],
  )
}

/**
 * 四个渲染位之一。没有注册任何扩展（或扩展均返回空）时渲染 `null`——DOM 与加这个机制之前**完全一致**。
 */
export function FilesExtensionSlot({
  point,
  wrap,
}: {
  readonly point: FilesExtensionPoint
  readonly wrap?: (children: React.ReactNode) => React.ReactNode
}): React.ReactElement | null {
  const extensions = useFilesExtensions()
  const context = useFilesExtensionContext()

  if (extensions.length === 0) return null

  const nodes: React.ReactNode[] = []
  for (const extension of extensions) {
    const node =
      point === 'toolbar'
        ? extension.renderToolbarActions?.(context)
        : point === 'banner'
          ? extension.renderBannerActions?.(context)
          : point === 'inspector'
            ? extension.renderInspectorSection?.(context)
            : extension.renderStatusItems?.(context)
    if (node === null || node === undefined) continue
    nodes.push(
      <ExtensionBoundary key={extension.id} extensionId={extension.id}>
        {node}
      </ExtensionBoundary>,
    )
  }

  if (nodes.length === 0) return null
  return <>{wrap ? wrap(nodes) : nodes}</>
}

export function FileEntryExtensionBadges({
  entry,
  extensions,
}: {
  readonly entry: FileEntry
  readonly extensions: readonly FilesUiExtension[]
}): React.ReactElement | null {
  const context = useFilesExtensionContext()
  const entryRef = React.useMemo<FilesUiEntryRef>(
    () => ({ path: entry.path, name: entry.name, isDirectory: entry.isDir }),
    [entry.isDir, entry.name, entry.path],
  )

  if (extensions.length === 0) return null

  const nodes: React.ReactNode[] = []
  for (const extension of extensions) {
    const badge = extension.renderCardBadges?.(entryRef, context)
    if (badge === null || badge === undefined) continue
    nodes.push(
      <ExtensionBoundary key={extension.id} extensionId={extension.id}>
        {badge}
      </ExtensionBoundary>,
    )
  }

  if (nodes.length === 0) return null
  return <>{nodes}</>
}
