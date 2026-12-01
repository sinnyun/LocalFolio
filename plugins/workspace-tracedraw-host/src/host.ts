import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { createMaterialDocumentService } from './documents.js'
import { defineAction, FolioError, observeTask, type FolioRuntimeService, type FolioStorageService, type FolioMaterialCatalogService, type FolioNativeService, type FolioTasksService, type FolioFsService } from '@folio/base-contract'
import { MaterialFieldsSchema, MaterialDataScopeSchema, MaterialFieldCategorySchema } from '@folio/base-contract/material-forms'
import { createTraceDrawAdapter, type McpManagerLike, type ToolDispatcher } from './mcp-adapter.js'

export interface TraceDrawHostOptions {
  runtime: FolioRuntimeService
  storage: FolioStorageService
  catalog: FolioMaterialCatalogService
  fs: FolioFsService
  native?: FolioNativeService
  tasks?: FolioTasksService
  manager?: McpManagerLike
  tools?: ToolDispatcher
}
export function registerTraceDrawHost(o: TraceDrawHostOptions):()=>void {
  const settings = o.storage.forPlugin('workspace-tracedraw-host').jsonStore('settings.json',z.object({executable:z.string().default('')}),()=>({executable:''}))
  const catalog = o.catalog.forWorkspace('tracedraw')
  const adapter = createTraceDrawAdapter(o.manager,o.tools)
  const documents=createMaterialDocumentService({namespace:o.storage.forPlugin('workspace-tracedraw-host'),fs:o.fs,adapter,executable:async()=>(await settings.read()).executable})
  const disposers:Array<()=>void>=[]
  const projectId=z.string().min(1).optional()
  const scope={scope:MaterialDataScopeSchema,projectId}
  function catalogAction<S extends z.ZodType>(id:string,tier:'read'|'modify'|'delete',schema:S,run:(v:z.infer<S>)=>Promise<unknown>) {
    disposers.push(o.runtime.registerAction(defineAction({id:`tracedraw.catalog.${id}`,title:`TraceDraw 物料：${id}`,tier,input:schema,run})))
  }
  catalogAction('get','read',z.object({projectId}),v=>catalog.getCatalog(v.projectId))
  const mutation=async<T extends {projectId?:string}>(v:T,fn:(v:T)=>Promise<unknown>)=>{await fn(v);return catalog.getCatalog(v.projectId)}
  catalogAction('option.upsert','modify',z.object({...scope,id:z.string().optional(),category:MaterialFieldCategorySchema,value:z.string().min(1),label:z.string().optional(),description:z.string().optional()}),v=>mutation(v,catalog.upsertOption))
  catalogAction('option.delete','delete',z.object({...scope,ids:z.array(z.string()).min(1)}),v=>mutation(v,catalog.deleteOptions))
  catalogAction('template.upsert','modify',MaterialFieldsSchema.partial().extend({...scope,id:z.string().optional(),name:z.string().min(1)}),v=>mutation(v,catalog.upsertTemplate))
  catalogAction('template.delete','delete',z.object({...scope,ids:z.array(z.string()).min(1)}),v=>mutation(v,catalog.deleteTemplates))
  const copy=z.object({id:z.string(),fromScope:MaterialDataScopeSchema,toScope:MaterialDataScopeSchema,projectId:z.string().min(1)})
  catalogAction('option.copy','modify',copy,v=>mutation(v,catalog.copyOption))
  catalogAction('template.copy','modify',copy,v=>mutation(v,catalog.copyTemplate))
  catalogAction('resetDefaults','modify',z.object({projectId}),async v=>{await catalog.resetDefaults();return catalog.getCatalog(v.projectId)})
  disposers.push(
    o.runtime.registerAction(defineAction({id:'tracedraw.projects.list',title:'TraceDraw 物料文件',tier:'read',input:z.object({}),run:()=>documents.list()})),
    o.runtime.registerAction(defineAction({id:'tracedraw.projects.select',title:'选择物料文件',tier:'modify',input:z.object({id:z.string().nullable()}),run:input=>documents.select(input.id)})),
    o.runtime.registerAction(defineAction({id:'tracedraw.pickFolder',title:'选择物料文件夹',tier:'read',input:z.object({}),run:async()=>{
      if(!o.native)throw new FolioError('native_unavailable','文件夹选择能力未加载',503)
      return o.native.pickFolder({title:'选择物料保存位置或已有物料文件夹'})
    }})),
    o.runtime.registerAction(defineAction({id:'tracedraw.projects.import',title:'打开物料文件夹',tier:'modify',input:z.object({directory:z.string().min(1)}),run:input=>documents.importDirectory(input.directory)})),
    o.runtime.registerAction(defineAction({id:'tracedraw.projects.reveal',title:'查看物料文件夹',tier:'read',input:z.object({id:z.string()}),run:async input=>{
      const project=(await documents.list()).items.find(p=>p.id===input.id)
      if(!project?.directory)throw new FolioError('project_not_found','物料文件夹不存在',404)
      if(!o.native)throw new FolioError('native_unavailable','本机文件能力未加载',503)
      return o.native.openPath(project.directory)
    }})),
    o.runtime.registerAction(defineAction({id:'tracedraw.projects.openDrawing',title:'打开物料图稿',tier:'read',input:z.object({id:z.string()}),run:async input=>{
      const project=(await documents.list()).items.find(p=>p.id===input.id)
      if(!project||project.fileError)throw new FolioError('project_not_found','物料图稿不存在或数据已损坏',404)
      if(!o.native)throw new FolioError('native_unavailable','本机文件能力未加载',503)
      const executable=(await settings.read()).executable.trim()
      if(!executable)throw new FolioError('tracedraw_path','请先选择 TraceDraw 程序并连接引擎',400)
      return o.native.openPath(project.filePath,{executable})
    }})),
    o.runtime.registerAction(defineAction({id:'tracedraw.detect',title:'检测正在运行的 TraceDraw',tier:'read',input:z.object({}),run:async()=>{
      if (!o.native?.runSubprocess) return {executable:''}
      const result = await o.native.runSubprocess({command:'powershell.exe',args:['-NoProfile','-NonInteractive','-Command',
        "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; (Get-CimInstance Win32_Process -Filter \"Name='tracedraw.exe'\" | Select-Object -First 1).ExecutablePath | ConvertTo-Json -Compress"],timeoutMs:8000})
      if(result.code!==0)throw new FolioError('detect_failed','无法检测 TraceDraw，请手动选择程序',503)
      const path:unknown=JSON.parse(result.stdout.replace(/^\uFEFF/,''))
      return {executable:typeof path==='string'?path:''}
    }})),
    o.runtime.registerAction(defineAction({id:'tracedraw.status',title:'TraceDraw 连接状态',tier:'read',input:z.object({}),run:async()=>({connection:adapter.state(),...await settings.read()})})),
    o.runtime.registerAction(defineAction({id:'tracedraw.pickExecutable',title:'选择 TraceDraw 程序',tier:'read',input:z.object({}),run:async()=>{
      if (!o.native) throw new FolioError('native_unavailable','文件选择能力未加载',503)
      return o.native.pickFiles({title:'选择 tracedraw.exe',multi:false})
    }})),
    o.runtime.registerAction(defineAction({id:'tracedraw.connect',title:'连接 TraceDraw',tier:'modify',input:z.object({executable:z.string().min(1)}),run:async(input,context)=>{
      await settings.write(input)
      return observeTask(o.tasks,{scope:'tracedraw',key:'connect',title:'连接 TraceDraw'},()=>documents.exclusive(()=>adapter.connect(input.executable,context.signal)))
    }})),
    o.runtime.registerAction(defineAction({id:'tracedraw.materials.generate',title:'生成 A3 物料文件',tier:'modify',input:z.object({rootDir:z.string().min(1),name:z.string().trim().min(1).max(100),fields:MaterialFieldsSchema,number:z.string().trim().min(1).max(20).default('01')}),run:(input,context)=>
      observeTask(o.tasks,{scope:'tracedraw',key:'generate',title:'TraceDraw：生成物料文件'},()=>documents.generate(input,context.signal))
    })),
    o.runtime.registerAction(defineAction({id:'tracedraw.materials.update',title:'保存物料修改',tier:'modify',input:z.object({id:z.string().min(1),fields:MaterialFieldsSchema,number:z.string().trim().min(1).max(20)}),run:(input,context)=>
      observeTask(o.tasks,{scope:'tracedraw',key:'update',title:'TraceDraw：保存物料修改'},()=>documents.update(input,context.signal))
    })),
  )
  return ()=>{documents.dispose();adapter.dispose();for(const dispose of disposers.reverse())dispose()}
}
export const name='workspace-tracedraw-host'
export const inject=['folioRuntime','folioStorage','folioMaterialCatalog','folioNative','folioTasks','folioFs','mcpManager','tools'] as const
export function apply(ctx:Context):void {
  ctx.effect(()=>registerTraceDrawHost({runtime:ctx.folioRuntime,storage:ctx.folioStorage,catalog:ctx.folioMaterialCatalog,native:ctx.folioNative,tasks:ctx.folioTasks,fs:ctx.folioFs,
    manager:ctx.get('mcpManager') as McpManagerLike|undefined,tools:ctx.get('tools') as ToolDispatcher|undefined}),'TraceDraw workspace actions')
}
export default {name,inject,apply}
