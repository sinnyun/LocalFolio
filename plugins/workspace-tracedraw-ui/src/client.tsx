import * as React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { PanelsTopLeft } from 'lucide-react'
import { MaterialInsertView } from './components/MaterialInsertView.js'
export const name='workspace-tracedraw-ui'
export const inject=['folioShell','folioFrame','folioMaterialForms'] as const
export function apply(ctx:Context):void {
  ctx.effect(()=>{
    const icon=({size=16}:{size?:number})=><PanelsTopLeft size={size}/>
    const app=ctx.folioFrame.registerApp({id:'tracedraw.insert',workspaceId:'tracedraw',title:'TraceDraw 物料文件',icon,
      Main:()=> <MaterialInsertView forms={ctx.folioMaterialForms}/>,
      Status:()=> <span className="text-xs text-muted-foreground">TraceDraw · 物料文件</span>,
      defaultLayout:{leftCollapsed:true,rightCollapsed:true}})
    const workspace=ctx.folioShell.registerWorkspace({id:'tracedraw',title:'TraceDraw',order:5,pluginId:'@folio/workspace-tracedraw-ui',icon,MainView:ctx.folioFrame.WorkspaceHost})
    return ()=>{workspace();app()}
  },'register TraceDraw material file workspace')
}
export default {name,inject,apply}
