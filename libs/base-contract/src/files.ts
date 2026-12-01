import type * as React from 'react'

/**
 * 文件浏览面的**外来能力**扩展点。
 *
 * 分工（见 `docs/adr/0013-slots-belong-to-content-owners.md`）：
 * - 两个工作区共用的部件由 `@folio/base-files-ui` 自己实现，工作区通过
 *   `createFilesFrameApp({ features })` **挑选**；
 * - 只服务某一个工作区的补充能力，通过 `ctx.folioFiles.registerExtension` **注册**，
 *   不需要改动 `base-files-ui`，也不会出现在另一个工作区里。
 *
 * 形状与 `ctx.folioProjects` 的 `ProjectsUiExtension` 保持一致：`{ id, order?, render*() }`。
 */
export interface FilesUiExtensionContext {
  readonly workspaceId: string
  /** 活动栏当前目录；标签聚合 / 搜索视图下是它们各自的根。 */
  readonly currentPath: string | null
  readonly selectedPaths: readonly string[]
  readonly notify: (message: string, tone?: 'neutral' | 'info' | 'success' | 'danger') => void
  readonly refreshCurrentPane: () => void
  readonly navigateTo: (path: string) => void
}

export interface FilesUiContextMenuAction {
  readonly id: string
  readonly label: string
  readonly danger?: boolean
  readonly disabled?: boolean
  run(): void | Promise<void>
}

/** 卡片 / 列表行上的一枚徽标要拿到的信息。 */
export interface FilesUiEntryRef {
  readonly path: string
  readonly name: string
  readonly isDirectory: boolean
}

export interface FilesUiExtension {
  readonly id: string
  /** 渲染顺序，缺省 100；同 order 按 id 字典序。 */
  readonly order?: number
  renderToolbarActions?(ctx: FilesUiExtensionContext): React.ReactNode
  renderBannerActions?(ctx: FilesUiExtensionContext): React.ReactNode
  renderInspectorSection?(ctx: FilesUiExtensionContext): React.ReactNode
  renderStatusItems?(ctx: FilesUiExtensionContext): React.ReactNode
  renderCardBadges?(entry: FilesUiEntryRef, ctx: FilesUiExtensionContext): React.ReactNode
  getFileContextMenuActions?(
    ctx: FilesUiExtensionContext,
    entry: FilesUiEntryRef,
  ): readonly FilesUiContextMenuAction[]
}

export interface FolioFilesUiService {
  registerExtension(extension: FilesUiExtension): () => void
  listExtensions(): readonly FilesUiExtension[]
  subscribe(listener: () => void): () => void
}
