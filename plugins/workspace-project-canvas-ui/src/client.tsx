import type { Context } from '@deepseek-ai/cordis'
import type { FolioFrameService, FrameAppDefinition, WorkspaceUiContribution } from '@folio/base-contract'
import { Workflow } from 'lucide-react'
import { ProjectCanvasProvider } from './context.js'
import { ProjectCanvasMain } from './graph.js'
import { ProjectCanvasBranches, ProjectCanvasStack, ProjectCanvasStatus } from './panels.js'

export const PROJECT_CANVAS_WORKSPACE_ID = 'project-canvas'
export const PROJECT_CANVAS_APP_ID = 'project-canvas.workflow'

function ProjectCanvasIcon({ size = 14 }: { readonly size?: number }) {
  return <Workflow size={size} strokeWidth={1.75} aria-hidden="true" />
}

export function createProjectCanvasApp(): FrameAppDefinition {
  return {
    id: PROJECT_CANVAS_APP_ID,
    workspaceId: PROJECT_CANVAS_WORKSPACE_ID,
    title: '项目画布',
    pluginId: '@folio/workspace-project-canvas-ui',
    icon: ProjectCanvasIcon,
    leftCollapse: 'offcanvas',
    rightTitle: '项目文件',
    defaultLayout: {
      leftWidth: 236,
      rightWidth: 302,
      leftCollapsed: false,
      rightCollapsed: false,
    },
    Provider: ProjectCanvasProvider,
    Left: ProjectCanvasBranches,
    Main: ProjectCanvasMain,
    Right: ProjectCanvasStack,
    Status: ProjectCanvasStatus,
  }
}

export function createProjectCanvasWorkspace(frame: FolioFrameService): WorkspaceUiContribution {
  return {
    id: PROJECT_CANVAS_WORKSPACE_ID,
    title: '项目画布',
    order: 7,
    pluginId: '@folio/workspace-project-canvas-ui',
    icon: ProjectCanvasIcon,
    MainView: frame.WorkspaceHost,
  }
}

export const name = 'workspace-project-canvas-ui'
export const inject = ['folioFrame', 'folioShell'] as const

export function apply(ctx: Context): void {
  ctx.effect(() => {
    const disposeApp = ctx.folioFrame.registerApp(createProjectCanvasApp())
    const disposeWorkspace = ctx.folioShell.registerWorkspace(createProjectCanvasWorkspace(ctx.folioFrame))
    return () => {
      disposeWorkspace()
      disposeApp()
    }
  }, 'workspace-project-canvas-ui: register project canvas')
}

export default { name, inject, apply }
