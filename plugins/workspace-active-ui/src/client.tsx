import type { Context } from '@deepseek-ai/cordis'
import type {
  FolioFrameService,
  FolioInteractionsService,
  FrameAppDefinition,
  WorkspaceUiContribution,
} from '@folio/base-contract'
import { createFilesFrameApp } from '@folio/base-files-ui/client'
import { ActiveProjectsSidebar } from './components/ActiveProjectsSidebar.js'
import { ActiveProjectsIcon } from './components/ActiveProjectsIcon.js'
import { createActiveProjectsFilesExtension } from './files-extension.js'

export const ACTIVE_WORKSPACE_ID = 'active-projects'
export const ACTIVE_APP_ID = 'active-projects.browser'

/**
 * 进行中项目工作区 = `base-files-ui` 的全量装配 + 自己的左栏。
 *
 * 中 / 右 / 底三区全部来自基础能力，所以文件浏览器以后加的功能（新视图模式、
 * 新的中区工具条项、检查器改版）这里自动获得；左栏是唯一的、刻意的分叉。
 */
export function createActiveProjectsApp(
  getInteractions?: () => FolioInteractionsService | undefined,
): FrameAppDefinition {
  return createFilesFrameApp({
    workspaceId: ACTIVE_WORKSPACE_ID,
    appId: ACTIVE_APP_ID,
    title: '进行中项目',
    subtitle: '当前项目的文件',
    pluginId: '@folio/workspace-active-ui',
    icon: ActiveProjectsIcon,
    order: 6,
    rightTitle: '文件检查器',
    leftCollapse: 'icon',
    defaultLayout: {
      leftWidth: 280,
      rightWidth: 320,
      leftCollapsed: false,
      rightCollapsed: false,
    },
    left: ActiveProjectsSidebar,
    getInteractions,
  })
}

export function createActiveProjectsWorkspace(
  frame: FolioFrameService,
): WorkspaceUiContribution {
  return {
    id: ACTIVE_WORKSPACE_ID,
    title: '进行中项目',
    order: 6,
    pluginId: '@folio/workspace-active-ui',
    icon: ActiveProjectsIcon,
    MainView: frame.WorkspaceHost,
  }
}

export const name = 'workspace-active-ui'
export const inject = ['folioFrame', 'folioShell', 'folioFiles'] as const

export function apply(ctx: Context): void {
  ctx.effect(() => {
    const frame: FolioFrameService = ctx.folioFrame
    const disposeApp = frame.registerApp(
      createActiveProjectsApp(() => ctx.get('folioInteractions')),
    )
    const disposeWorkspace = ctx.folioShell.registerWorkspace(
      createActiveProjectsWorkspace(frame),
    )
    // 只对进行中项目有意义的工具条按钮，走注册表而不是写进基础能力。
    // `folioFiles` 由 `@folio/base-files-ui` 提供；没装它时这个工作区本来也没法工作，
    // 这里仍然做一次守卫，避免半装状态下抛错。
    const filesService = ctx.folioFiles
    const disposeExtension =
      filesService === undefined
        ? () => {}
        : filesService.registerExtension(
            createActiveProjectsFilesExtension(ACTIVE_WORKSPACE_ID),
          )
    return () => {
      disposeExtension()
      disposeWorkspace()
      disposeApp()
    }
  }, 'workspace-active-ui: register active-projects workspace, frame app and file extension')
}

export default { name, inject, apply }
