import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { FolioError, type FolioFsService, type PluginStorageNamespace } from '@folio/base-contract'
import { MaterialFieldsSchema } from '@folio/base-contract/material-forms'
import type { MaterialFields } from '@folio/base-contract/materials'
import { buildMaterialFrameScript } from './insert-material-frame.js'
import type { createTraceDrawAdapter } from './mcp-adapter.js'

const RecordSchema = z.object({
  version:z.literal(1), id:z.string().uuid(), name:z.string().min(1), number:z.string().min(1).max(20),
  groupName:z.string().regex(/^LF_MATERIAL_FRAME_[a-f0-9-]{36}$/),
  fields:MaterialFieldsSchema, updatedAt:z.number(),
}).passthrough()
const PointerSchema=z.object({id:z.string(),name:z.string(),directory:z.string().default('')})
export type MaterialFileRecord=z.infer<typeof RecordSchema>

export function createMaterialDocumentService(options:{
  namespace:PluginStorageNamespace
  fs:Pick<FolioFsService,'writeAtomicFile'>
  adapter:ReturnType<typeof createTraceDrawAdapter>
  executable:()=>Promise<string>
}) {
  const {namespace,fs,adapter}=options
  const index=namespace.jsonStore('projects.json',z.object({activeId:z.string().nullable(),items:z.array(PointerSchema)}),()=>({activeId:null,items:[]}))
  let queue:Promise<unknown>=Promise.resolve()
  let disposed=false
  function exclusive<T>(operation:()=>Promise<T>):Promise<T> {
    const result=queue.then(()=>{if(disposed)throw new FolioError('disposed','工作区已停用',503);return operation()})
    queue=result.catch(()=>{})
    return result
  }
  const metadataPath=(directory:string)=>path.join(directory,'material.json')
  const drawingPath=(directory:string)=>path.join(directory,'material.tdraw')
  async function read(directory:string,expectedId?:string):Promise<MaterialFileRecord> {
    if(!path.isAbsolute(directory))throw new FolioError('invalid_directory','物料目录必须是绝对路径',400)
    const raw=await namespace.fs.readText(metadataPath(directory))
    if(raw===null)throw new FolioError('missing_material','目录内没有 material.json',404)
    const record=RecordSchema.parse(JSON.parse(raw))
    if(expectedId&&record.id!==expectedId)throw new FolioError('project_mismatch','文件夹内的物料 ID 已变化，请重新打开物料文件夹',409)
    return record
  }
  async function list() {
    const state=await index.read()
    return {...state,items:await Promise.all(state.items.map(async pointer=>{
      try{
        const record=await read(pointer.directory,pointer.id)
        if(!(await fsp.stat(drawingPath(pointer.directory))).isFile())throw new Error('物料图稿文件不存在')
        return {...record,directory:pointer.directory,filePath:drawingPath(pointer.directory),fileError:null}
      }
      catch(error){return {...pointer,filePath:pointer.directory?drawingPath(pointer.directory):'',fileError:error instanceof Error?error.message:String(error)}}
    }))}
  }
  async function remember(record:MaterialFileRecord,directory:string) {
    await index.update(state=>({activeId:record.id,items:[...state.items.filter(p=>p.id!==record.id),{id:record.id,name:record.name,directory}]}))
    return list()
  }
  async function select(id:string|null) {
    await index.update(state=>{
      if(id&&!state.items.some(p=>p.id===id))throw new FolioError('project_not_found','物料项目不存在',404)
      return {...state,activeId:id}
    })
    return list()
  }
  async function ensureConnected(signal?:AbortSignal) {
    if(adapter.state().state!=='connected')await adapter.connect(await options.executable(),signal)
  }
  async function generate(input:{rootDir:string;name:string;fields:MaterialFields;number:string},signal?:AbortSignal) {
    return exclusive(async()=>{
      if(!path.isAbsolute(input.rootDir))throw new FolioError('invalid_directory','请选择保存物料的本地文件夹',400)
      const root=await fsp.realpath(input.rootDir)
      if(!(await fsp.stat(root)).isDirectory())throw new FolioError('invalid_directory','保存位置不是文件夹',400)
      await ensureConnected(signal)
      const id=crypto.randomUUID()
      const name=input.name.trim()
      const segment=(name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').replace(/[. ]+$/,'').slice(0,70)||'物料')+'-'+id.slice(0,8)
      const directory=path.join(root,segment)
      if(path.dirname(directory)!==root)throw new FolioError('invalid_directory','物料目录越界',400)
      const record=RecordSchema.parse({version:1,id,name,number:input.number,fields:input.fields,groupName:`LF_MATERIAL_FRAME_${id}`,updatedAt:Date.now()})
      await fsp.mkdir(directory)
      try {
        await adapter.callTool('new_document',{width_mm:420,height_mm:297,title:name},signal)
        await adapter.runScript(buildMaterialFrameScript(record.fields,record.number,{groupName:record.groupName}),signal)
        await adapter.callTool('save',{path:drawingPath(directory)},signal)
        if((await fsp.stat(drawingPath(directory))).size===0)throw new Error('TraceDraw 生成了空文件')
        await fs.writeAtomicFile(metadataPath(directory),JSON.stringify(record,null,2)+'\n')
        return {projects:await remember(record,directory),directory,filePath:drawingPath(directory)}
      } catch(error) {
        throw new FolioError('generation_failed',`生成失败；现场保留在 ${directory}。${error instanceof Error?error.message:String(error)}`,502)
      }
    })
  }
  async function update(input:{id:string;fields:MaterialFields;number:string},signal?:AbortSignal) {
    return exclusive(async()=>{
      const pointer=(await index.read()).items.find(p=>p.id===input.id)
      if(!pointer?.directory)throw new FolioError('project_not_found','请选择已生成的物料文件夹',404)
      const directory=await fsp.realpath(pointer.directory)
      const old=await read(directory,pointer.id)
      const metadataBefore=await fsp.readFile(metadataPath(directory),'utf8')
      const filePath=drawingPath(directory)
      const before=await fsp.stat(filePath)
      const tag=`${Date.now()}-${crypto.randomUUID().slice(0,8)}`
      const backup=path.join(directory,`material.backup-${tag}.tdraw`)
      const pending=path.join(directory,`material.pending-${tag}.tdraw`)
      await ensureConnected(signal)
      await fsp.copyFile(filePath,backup)
      await fsp.copyFile(metadataPath(directory),path.join(directory,`material.backup-${tag}.json`))
      await adapter.callTool('open',{path:filePath},signal)
      await adapter.runScript(buildMaterialFrameScript(input.fields,input.number,{groupName:old.groupName,replaceExisting:true}),signal)
      await adapter.callTool('save',{path:pending},signal)
      if((await fsp.stat(pending)).size===0)throw new FolioError('empty_drawing','TraceDraw 返回空文件，原图稿已保留',502)
      const now=await fsp.stat(filePath)
      if(now.mtimeMs!==before.mtimeMs||now.size!==before.size||await fsp.readFile(metadataPath(directory),'utf8')!==metadataBefore)throw new FolioError('file_changed','图稿或物料数据在生成期间被其他程序修改，未覆盖原文件；生成结果保留在 pending 文件中',409)
      const record=RecordSchema.parse({...old,fields:input.fields,number:input.number,updatedAt:Date.now()})
      await fsp.rename(pending,filePath)
      try { await fs.writeAtomicFile(metadataPath(directory),JSON.stringify(record,null,2)+'\n') }
      catch(error) {
        const recovery=path.join(directory,`material.recovery-${tag}.tdraw`)
        await fsp.copyFile(backup,recovery)
        await fsp.rename(recovery,filePath)
        throw error
      }
      return {projects:await list(),directory,filePath}
    })
  }
  async function importDirectory(directory:string) {
    return exclusive(async()=>{
      const real=await fsp.realpath(directory)
      const record=await read(real)
      if(!(await fsp.stat(drawingPath(real))).isFile())throw new FolioError('missing_drawing','物料图稿文件不存在',404)
      return remember(record,real)
    })
  }
  return {list,select,generate,update,importDirectory,exclusive,dispose(){disposed=true}}
}
