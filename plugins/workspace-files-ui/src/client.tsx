import type { Context } from '@deepseek-ai/cordis'
import type {
  FolioFrameService,
  FrameAppDefinition,
  WorkspaceUiContribution,
} from '@folio/base-contract'
import { FolderOpen } from 'lucide-react'
import { createFilesFrameApp } from '@folio/base-files-ui/client'

export const FILES_WORKSPACE_ID = 'files'
export const FILES_APP_ID = 'files.browser'

function FilesWorkspaceIcon({ size = 14 }: { readonly size?: number }): React.ReactElement {
  return <FolderOpen size={size} strokeWidth={1.75} aria-hidden="true" />
}

/**
 * 文件浏览器 = `base-files-ui` 的全量装配。
 *
 * 这个插件现在只负责两件事：装配参数（左栏用 `FilesSidebar`、能力全开）与注册工作区。
 * 界面实现都在 `@folio/base-files-ui`——第二个工作区（进行中项目）复用的是同一份代码。
 */
export function createFilesApp(
  getInteractions?: () => import('@folio/base-contract').FolioInteractionsService | undefined,
): FrameAppDefinition {
  return createFilesFrameApp({
    workspaceId: FILES_WORKSPACE_ID,
    appId: FILES_APP_ID,
    title: '文件浏览器',
    subtitle: '本地文件与缩略图',
    pluginId: '@folio/workspace-files-ui',
    icon: FilesWorkspaceIcon,
    order: 1,
    rightTitle: '文件检查器',
    leftCollapse: 'icon',
    defaultLayout: {
      leftWidth: 264,
      rightWidth: 320,
      leftCollapsed: false,
      rightCollapsed: false,
    },
    getInteractions,
  })
}

export function createFilesWorkspace(frame: FolioFrameService): WorkspaceUiContribution {
  return {
    id: FILES_WORKSPACE_ID,
    title: '文件浏览器',
    order: 2,
    pluginId: '@folio/workspace-files-ui',
    icon: FilesWorkspaceIcon,
    MainView: frame.WorkspaceHost,
  }
}

export const name = 'workspace-files-ui'
export const inject = ['folioFrame', 'folioShell'] as const

export function apply(ctx: Context): void {
  ctx.effect(() => {
    const frame: FolioFrameService = ctx.folioFrame
    const disposeApp = frame.registerApp(createFilesApp(() => ctx.get('folioInteractions')))
    const disposeWorkspace = ctx.folioShell.registerWorkspace(createFilesWorkspace(frame))
    return () => {
      disposeWorkspace()
      disposeApp()
    }
  }, 'workspace-files-ui: register files workspace and frame app')
}

export default { name, inject, apply }
