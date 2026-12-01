import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import type { MaterialCatalogBinding, MaterialCatalogData } from '@folio/base-contract/material-forms'
import type { MaterialFields } from '@folio/base-contract/materials'

export interface TraceDrawStatus { executable:string;connection:{state:string;lastError?:string} }
export interface MaterialProject {
  id:string
  name:string
  directory:string
  filePath:string
  fields?:MaterialFields
  number?:string
  updatedAt?:number
  fileError:string|null
}
export interface Projects {activeId:string|null;items:MaterialProject[]}
export interface MaterialFileResult {projects:Projects;directory:string;filePath:string}
const empty:MaterialCatalogData={defaultOptions:[],defaultTemplates:[],projectOptions:[],projectTemplates:[]}
export function useTraceDraw() {
  const [status,setStatus]=React.useState<TraceDrawStatus>({executable:'',connection:{state:'disconnected'}})
  const [projects,setProjects]=React.useState<Projects>({activeId:null,items:[]})
  const [catalog,setCatalog]=React.useState(empty)
  const [error,setError]=React.useState('')
  const [busy,setBusy]=React.useState(false)
  const [catalogRevision,setCatalogRevision]=React.useState(0)
  const activeProject=projects.items.find(p=>p.id===projects.activeId)??null
  const currentProject=React.useRef(activeProject?.id)
  currentProject.current=activeProject?.id
  React.useEffect(()=>{
    const controller=new AbortController()
    const refresh=()=>void rpcCall<TraceDrawStatus>('tracedraw.status',{}, {signal:controller.signal}).then(setStatus).catch(e=>{if(!controller.signal.aborted)setError(String(e.message||e))})
    refresh()
    void rpcCall<Projects>('tracedraw.projects.list',{}, {signal:controller.signal}).then(setProjects).catch(e=>{if(!controller.signal.aborted)setError(String(e.message||e))})
    const timer=setInterval(refresh,8000)
    return ()=>{controller.abort();clearInterval(timer)}
  },[])
  React.useEffect(()=>{
    const controller=new AbortController()
    setCatalog(empty)
    void rpcCall<MaterialCatalogData>('tracedraw.catalog.get',{projectId:activeProject?.id},{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setCatalog(value)}).catch(e=>{if(!controller.signal.aborted)setError(String(e.message||e))})
    return ()=>controller.abort()
  },[activeProject?.id,catalogRevision])
  React.useEffect(()=>{
    const invalidate=(event:Event)=>{const scope=(event as CustomEvent<{scope?:string}>).detail?.scope;if(scope==='material-forms'||scope==='*')setCatalogRevision(r=>r+1)}
    window.addEventListener('folio:invalidate',invalidate)
    return ()=>window.removeEventListener('folio:invalidate',invalidate)
  },[])
  async function perform<T>(operation:()=>Promise<T>):Promise<T> {
    setBusy(true);setError('')
    try{return await operation()}catch(e){setError(e instanceof Error?e.message:String(e));throw e}finally{setBusy(false)}
  }
  async function mutate(action:string,input:Record<string,unknown>):Promise<void> {
    const projectId=activeProject?.id
    const result=await rpcCall<MaterialCatalogData>(`tracedraw.catalog.${action}`,{...input,projectId})
    if(currentProject.current===projectId)setCatalog(result)
  }
  const catalogActions:Pick<MaterialCatalogBinding,'upsertOption'|'deleteOptions'|'copyOption'|'upsertTemplate'|'deleteTemplates'|'copyTemplate'|'resetCatalogDefaults'>={
    upsertOption:input=>mutate('option.upsert',{...input}),
    deleteOptions:(scope,ids)=>mutate('option.delete',{scope,ids}),
    copyOption:(id,fromScope,toScope)=>mutate('option.copy',{id,fromScope,toScope}),
    upsertTemplate:input=>mutate('template.upsert',{...input}),
    deleteTemplates:(scope,ids)=>mutate('template.delete',{scope,ids}),
    copyTemplate:(id,fromScope,toScope)=>mutate('template.copy',{id,fromScope,toScope}),
    resetCatalogDefaults:()=>mutate('resetDefaults',{}),
  }
  return {status,projects,activeProject,catalog,error,busy,perform,catalogActions,setProjects,
    async importDirectory(directory:string){setProjects(await rpcCall<Projects>('tracedraw.projects.import',{directory}))},
    async selectProject(id:string|null){setProjects(await rpcCall<Projects>('tracedraw.projects.select',{id}))},
    async connect(executable:string){await rpcCall('tracedraw.connect',{executable});setStatus(await rpcCall('tracedraw.status',{}))},
  }
}
