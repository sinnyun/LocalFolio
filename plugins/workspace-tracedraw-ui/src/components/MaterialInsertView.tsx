import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import type { FolioMaterialFormsService } from '@folio/base-contract/material-forms'
import { MaterialFieldsSchema, formatMaterialSpec } from '@folio/base-contract/material-forms'
import type { MaterialFields, MaterialTemplateItem } from '@folio/base-contract/materials'
import { Button, Input, Badge } from '@folio/base-ui-kit/client'
import { useTraceDraw, type MaterialFileResult } from '../use-tracedraw.js'

type FolderResult = {supported:boolean;cancelled:boolean;folderPath:string|null}

export function MaterialInsertView({forms}:{readonly forms:FolioMaterialFormsService}):React.ReactElement {
  const model=useTraceDraw()
  const [fields,setFields]=React.useState<MaterialFields>(()=>MaterialFieldsSchema.parse({}))
  const [number,setNumber]=React.useState('01')
  const [executable,setExecutable]=React.useState('')
  const [rootDir,setRootDir]=React.useState('')
  const [name,setName]=React.useState('')
  const [message,setMessage]=React.useState('')
  const [managing,setManaging]=React.useState(false)
  const project=model.activeProject
  React.useEffect(()=>setExecutable(model.status.executable),[model.status.executable])
  React.useEffect(()=>{
    setFields(project?.fields??MaterialFieldsSchema.parse({}))
    setNumber(project?.number??'01')
    setName(project?.name??'')
  },[project?.id,project?.updatedAt])
  const fire=(work:()=>Promise<unknown>)=>{void model.perform(work).catch(()=>{})}
  const catalog=model.catalog
  const apply=(template:MaterialTemplateItem)=>{
    setFields(current=>({...current,...template,title:template.title||template.name}))
    setManaging(false)
  }
  async function chooseFolder(importExisting=false) {
    const result=await rpcCall<FolderResult>('tracedraw.pickFolder',{})
    if(!result.supported)throw new Error(importExisting?'当前环境不支持本机文件夹选择':'当前环境不支持文件夹选择，请填写完整路径')
    if(result.cancelled||!result.folderPath)return
    if(importExisting)await model.importDirectory(result.folderPath)
    else setRootDir(result.folderPath)
  }
  async function save() {
    setMessage('')
    if(executable.trim()!==model.status.executable)await model.connect(executable.trim())
    const input={fields:{...fields,projectNameOverride:fields.projectNameOverride||project?.name||name||fields.title},number}
    const result=project
      ?await rpcCall<MaterialFileResult>('tracedraw.materials.update',{...input,id:project.id},{idempotencyKey:crypto.randomUUID()})
      :await rpcCall<MaterialFileResult>('tracedraw.materials.generate',{...input,rootDir,name:name.trim()||fields.title.trim()||'物料'},{idempotencyKey:crypto.randomUUID()})
    model.setProjects(result.projects)
    if(project) {
      setMessage('修改已保存，原图稿和 JSON 备份保留在物料文件夹内。')
      return
    }
    try {
      await rpcCall('tracedraw.projects.openDrawing',{id:result.projects.activeId})
      setMessage('物料文件已生成，已请求 TraceDraw 打开图稿。')
    } catch(error) {
      setMessage(`文件已生成：${result.filePath}。自动打开失败：${error instanceof Error?error.message:String(error)}。可点击“打开图稿”重试。`)
    }
  }
  const ready=model.status.connection.state==='connected'
  const selectClass='block h-9 rounded-md border bg-background px-2 text-sm'
  return <section className="flex h-full min-h-0 flex-col bg-background" data-lf-tracedraw="">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
      <div><h1 className="text-base font-semibold">TraceDraw · 物料文件</h1><p className="text-xs text-muted-foreground">填写物料信息，生成 A3 横向外框、顶部栏与信息栏。</p></div>
      <div className="flex items-center gap-2"><Badge variant={ready?'default':'secondary'}>{ready?'引擎已连接':model.busy?'处理中…':'引擎未连接'}</Badge>
        <Button variant="outline" size="sm" disabled={model.busy} onClick={()=>setManaging(v=>!v)}>{managing?'返回表单':'物料数据管理'}</Button></div>
    </header>
    {model.error?<p role="alert" className="border-b bg-destructive/10 px-5 py-2 text-sm text-destructive">{model.error}</p>:null}
    {managing?<forms.DataManager binding={{...model.catalogActions,activeProject:project,catalog,dataScopeDefault:project?'project':'default',onBack:()=>setManaging(false),
      templateAction:{label:'套用到表单',enabled:true,run:async template=>apply(template)}}}/>:<div className="flex-1 space-y-5 overflow-y-auto p-5">
      <details open={!ready} className="rounded-lg border p-4"><summary className="cursor-pointer text-sm font-medium">TraceDraw 引擎</summary>
        <p className="my-2 text-xs text-muted-foreground">选择 TraceDraw 程序并连接。生成和保存由独立的 MCP 进程完成，文件可随后在 TraceDraw 中打开。</p>
        <div className="flex flex-wrap gap-2"><Input aria-label="TraceDraw 程序路径" className="min-w-64 flex-1" placeholder="tracedraw.exe 的完整路径" value={executable} onChange={e=>setExecutable(e.target.value)}/>
          <Button variant="outline" disabled={model.busy} onClick={()=>fire(async()=>{const r=await rpcCall<{executable:string}>('tracedraw.detect',{});setExecutable(r.executable);if(!r.executable)throw new Error('未检测到运行中的 TraceDraw，请手动选择程序')})}>自动检测</Button>
          <Button variant="outline" disabled={model.busy} onClick={()=>fire(async()=>{const r=await rpcCall<{paths:string[];cancelled:boolean}>('tracedraw.pickExecutable',{});if(!r.cancelled&&r.paths[0])setExecutable(r.paths[0])})}>选择程序</Button>
          <Button disabled={model.busy||!executable.trim()} onClick={()=>fire(()=>model.connect(executable.trim()))}>连接引擎</Button></div>
        {model.status.connection.lastError?<p className="mt-2 text-xs text-muted-foreground">{model.status.connection.lastError}</p>:null}
      </details>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-xs">物料文件<select aria-label="当前物料文件" className={selectClass} disabled={model.busy} value={project?.id??''} onChange={e=>fire(()=>model.selectProject(e.target.value||null))}><option value="">新建物料</option>{model.projects.items.map(p=><option key={p.id} value={p.id}>{p.name}{p.fileError?'（文件异常）':''}</option>)}</select></label>
        <Button variant="outline" disabled={model.busy} onClick={()=>fire(()=>chooseFolder(true))}>打开物料文件夹</Button>
        {project?<>
          <Button variant="outline" disabled={model.busy} onClick={()=>fire(()=>rpcCall('tracedraw.projects.reveal',{id:project.id}))}>查看文件夹</Button>
          <Button variant="outline" disabled={model.busy||Boolean(project.fileError)} onClick={()=>fire(()=>rpcCall('tracedraw.projects.openDrawing',{id:project.id}))}>打开图稿</Button>
        </>:null}
      </div>
      {project?<div className="space-y-1 text-xs text-muted-foreground"><p className="break-all">{project.filePath}</p><p>保存修改会更新此文件，并在同一文件夹内保留备份。图稿已在窗口中打开时，保存后请重新打开以查看更新。</p>{project.fileError?<p role="alert" className="text-destructive">{project.fileError}</p>:null}</div>:<div className="flex max-w-5xl flex-wrap items-end gap-3">
        <label className="min-w-64 flex-1 space-y-1 text-xs">保存位置<Input aria-label="物料保存位置" placeholder="选择或输入本地文件夹路径" value={rootDir} disabled={model.busy} onChange={e=>setRootDir(e.target.value)}/></label>
        <Button variant="outline" disabled={model.busy} onClick={()=>fire(()=>chooseFolder())}>选择位置</Button>
        <label className="space-y-1 text-xs">物料文件夹名称<Input aria-label="物料文件夹名称" placeholder="默认使用物料标题" value={name} maxLength={100} disabled={model.busy} onChange={e=>setName(e.target.value)}/></label>
      </div>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-xs">序号<Input aria-label="物料序号" className="w-24" value={number} onChange={e=>setNumber(e.target.value)} disabled={model.busy} maxLength={20}/></label>
        <label className="space-y-1 text-xs">物料模板<select aria-label="物料模板" className={selectClass} value="" disabled={model.busy} onChange={e=>{const [scope,id]=e.target.value.split(':');const row=(scope==='project'?catalog.projectTemplates:catalog.defaultTemplates).find(t=>t.id===id);if(row)apply(row)}}><option value="">选择模板填入表单</option>
          <optgroup label="当前项目">{catalog.projectTemplates.map(t=><option key={t.id} value={`project:${t.id}`}>{t.name}</option>)}</optgroup><optgroup label="全局模板">{catalog.defaultTemplates.map(t=><option key={t.id} value={`default:${t.id}`}>{t.name}</option>)}</optgroup></select></label>
      </div>
      <fieldset disabled={model.busy||Boolean(project?.fileError)} className="max-w-5xl rounded-lg border p-4"><forms.Form fields={fields} catalog={catalog} projectName={project?.name||name} onChange={setFields}
        onSaveOption={project?(category,value)=>model.catalogActions.upsertOption({scope:'project',category,value}):undefined}/></fieldset>
      <div className="max-w-5xl rounded-lg border bg-muted/30 p-4">
        <div className="mb-2 text-xs text-muted-foreground">顶部栏与信息栏预览 · A3 横向 420 × 297 mm</div>
        <div className="flex flex-wrap justify-between gap-3 text-sm"><strong>{number} · {fields.title||'物料'} {fields.showProjectName?fields.projectNameOverride||project?.name||name:''}</strong><span>{formatMaterialSpec(fields)||'待填写物料信息'}</span></div>
      </div>
      <div className="flex flex-wrap items-center gap-3"><Button disabled={model.busy||!number.trim()||Boolean(project?.fileError)||(!project&&!rootDir.trim())||!executable.trim()} onClick={()=>fire(save)}>{model.busy?'正在处理…':project?'保存物料修改':'生成新物料文件'}</Button>
        <Button variant="outline" disabled={model.busy} onClick={()=>fire(()=>model.catalogActions.upsertTemplate({...fields,scope:project?'project':'default',name:fields.title.trim()||'物料模板'}))}>存为{project?'项目':'全局'}模板</Button></div>
      {message?<p role="status" className="text-sm text-primary">{message}</p>:null}
    </div>}
  </section>
}
