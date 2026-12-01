import { afterEach, describe, expect, it, vi } from 'vitest'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { createFolioStorageService } from '../../../base-storage-host/src/host.js'
import { MaterialFieldsSchema } from '@folio/base-contract/material-forms'
import { createMaterialDocumentService } from '../documents.js'

const roots:string[]=[]
afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>fsp.rm(root,{recursive:true,force:true})))})

async function setup() {
  const root=await fsp.mkdtemp(path.join(os.tmpdir(),'lf-tracedraw-'))
  roots.push(root)
  const storage=createFolioStorageService({dataDir:path.join(root,'state')})
  const output=path.join(root,'output')
  await fsp.mkdir(output)
  const namespace=storage.forPlugin('workspace-tracedraw-host')
  let drawing=''
  let beforeSave:()=>Promise<void>=async()=>{}
  const adapter={
    state:()=>({state:'connected'}),
    connect:vi.fn(async()=>({state:'connected'})),
    callTool:vi.fn(async(name:string,args:Record<string,unknown>)=>{
      if(name==='new_document')drawing='new'
      if(name==='open')drawing=await fsp.readFile(String(args.path),'utf8')
      if(name==='save'){await beforeSave();await fsp.writeFile(String(args.path),drawing)}
      return 'ok'
    }),
    runScript:vi.fn(async(source:string)=>{drawing+='\n'+source;return 'ok'}),
    dispose(){},
  }
  const fs={writeAtomicFile:vi.fn(async(target:string,data:string|Buffer)=>{await namespace.fs.writeText(target,data.toString())})}
  const service=createMaterialDocumentService({namespace,fs,adapter,executable:async()=>'tracedraw.exe'})
  const input={rootDir:output,name:'背景 / 测试',number:'01',fields:MaterialFieldsSchema.parse({title:'中文物料',material:'安迪板'})}
  return {service,adapter,input,namespace,fs,output,setBeforeSave(fn:()=>Promise<void>){beforeSave=fn}}
}

describe('TraceDraw material documents',()=>{
  it('generates isolated folders and updates the same document with JSON and backups',async()=>{
    const {service,adapter,input}=await setup()
    const first=await service.generate(input)
    const second=await service.generate(input)
    expect(first.directory).not.toBe(second.directory)
    expect(path.dirname(first.directory)).toBe(await fsp.realpath(input.rootDir))
    expect(first.projects.items[0]).toMatchObject({fields:{title:'中文物料'}})
    const id=first.projects.activeId!
    const original=await fsp.readFile(first.filePath,'utf8')
    await fsp.writeFile(path.join(first.directory,'artwork.txt'),'unrelated user file')
    await service.update({id,number:'02',fields:{...input.fields,title:'修改标题'}})
    const files=await fsp.readdir(first.directory)
    expect(files.filter(file=>file.startsWith('material.backup-'))).toHaveLength(2)
    expect(await fsp.readFile(path.join(first.directory,files.find(f=>f.endsWith('.tdraw')&&f.includes('backup'))!),'utf8')).toBe(original)
    expect(await fsp.readFile(path.join(first.directory,'artwork.txt'),'utf8')).toBe('unrelated user file')
    expect(JSON.parse(await fsp.readFile(path.join(first.directory,'material.json'),'utf8'))).toMatchObject({id,number:'02',fields:{title:'修改标题'}})
    expect(adapter.callTool).toHaveBeenCalledWith('open',{path:first.filePath},undefined)
    expect(adapter.runScript.mock.calls.at(-1)?.[0]).toContain('oldGroups')
    await service.select(null)
    const reopened=await service.importDirectory(first.directory)
    expect(reopened.activeId).toBe(id)
    expect(reopened.items.find(p=>p.id===id)).toMatchObject({fields:{title:'修改标题'}})
  })

  it('preserves originals on script rejection and on concurrent external writes',async()=>{
    const {service,adapter,input,setBeforeSave}=await setup()
    const result=await service.generate(input)
    const original=await fsp.readFile(result.filePath,'utf8')
    const originalJson=await fsp.readFile(path.join(result.directory,'material.json'),'utf8')
    adapter.runScript.mockRejectedValueOnce(new Error('script rejected'))
    await expect(service.update({id:result.projects.activeId!,number:'02',fields:input.fields})).rejects.toThrow('script rejected')
    expect(await fsp.readFile(result.filePath,'utf8')).toBe(original)
    setBeforeSave(async()=>{await fsp.writeFile(result.filePath,'externally changed')})
    await expect(service.update({id:result.projects.activeId!,number:'02',fields:input.fields})).rejects.toThrow('其他程序修改')
    expect(await fsp.readFile(result.filePath,'utf8')).toBe('externally changed')
    expect(await fsp.readFile(path.join(result.directory,'material.json'),'utf8')).toBe(originalJson)
  })

  it('restores the drawing if publishing JSON fails and flags a substituted project',async()=>{
    const {service,input,fs}=await setup()
    const result=await service.generate(input)
    const original=await fsp.readFile(result.filePath,'utf8')
    fs.writeAtomicFile.mockRejectedValueOnce(new Error('disk full'))
    await expect(service.update({id:result.projects.activeId!,number:'02',fields:input.fields})).rejects.toThrow('disk full')
    expect(await fsp.readFile(result.filePath,'utf8')).toBe(original)
    const metadata=path.join(result.directory,'material.json')
    const record=JSON.parse(await fsp.readFile(metadata,'utf8'))
    await fsp.writeFile(metadata,JSON.stringify({...record,id:'00000000-0000-4000-8000-000000000000'}))
    expect((await service.list()).items[0]?.fileError).toContain('ID 已变化')
    await expect(service.update({id:result.projects.activeId!,number:'02',fields:input.fields})).rejects.toThrow('ID 已变化')
  })
})
