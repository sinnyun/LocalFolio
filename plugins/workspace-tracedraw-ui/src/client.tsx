import * as React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { FrameProviderProps } from '@folio/base-contract'
import { PanelsTopLeft } from 'lucide-react'
import { TraceDrawMain } from './components/TraceDrawMain.js'
import { TraceDrawRightPanel } from './components/TraceDrawRightPanel.js'
import { TraceDrawSidebar } from './components/TraceDrawSidebar.js'
import { TraceDrawStatusBar } from './components/TraceDrawStatusBar.js'
import { TraceDrawProvider } from './context.js'

export const name = 'workspace-tracedraw-ui'
export const inject = ['folioShell', 'folioFrame', 'folioMaterialForms', 'folioTableEditor'] as const

export function apply(ctx: Context): void {
  ctx.effect(() => {
    const icon = ({ size = 16 }: { size?: number }) => <PanelsTopLeft size={size} />
    const Provider = ({ children }: FrameProviderProps) => (
      <TraceDrawProvider forms={ctx.folioMaterialForms} tableEditor={ctx.folioTableEditor}>{children}</TraceDrawProvider>
    )
    const app = ctx.folioFrame.registerApp({
      id: 'tracedraw.workbench',
      workspaceId: 'tracedraw',
      title: 'TraceDraw 插件库',
      subtitle: '样式库驱动的空白页实时排版面板',
      pluginId: '@folio/workspace-tracedraw-ui',
      icon,
      order: 1,
      leftCollapse: 'icon',
      rightTitle: '插件信息',
      defaultLayout: {
        leftWidth: 248,
        leftCollapsed: false,
        rightWidth: 300,
        rightCollapsed: false,
      },
      Provider,
      Left: TraceDrawSidebar,
      Main: TraceDrawMain,
      Right: TraceDrawRightPanel,
      Status: TraceDrawStatusBar,
    })
    const workspace = ctx.folioShell.registerWorkspace({
      id: 'tracedraw',
      title: 'TraceDraw',
      order: 5,
      pluginId: '@folio/workspace-tracedraw-ui',
      icon,
      MainView: ctx.folioFrame.WorkspaceHost,
    })
    return () => {
      workspace()
      app()
    }
  }, 'register TraceDraw plugin-hub workspace')
}

export default { name, inject, apply }
