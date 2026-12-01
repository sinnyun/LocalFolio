// @vitest-environment happy-dom
import * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createMaterialFormsService } from '../../../base-material-forms-ui/src/client.js'
import { MaterialInsertView } from '../components/MaterialInsertView.js'

const {rpc}=vi.hoisted(()=>({rpc:vi.fn()}))
vi.mock('@folio/base-contract/rpc',()=>({rpcCall:rpc}))
afterEach(()=>{cleanup();vi.resetAllMocks()})

function fixture() {
  let projects:{activeId:string|null;items:Record<string,unknown>[]}={activeId:null,items:[]}
  rpc.mockImplementation(async(action:string,input:Record<string,unknown>)=>{
    if(action==='tracedraw.status')return {executable:'C:/TraceDraw/tracedraw.exe',connection:{state:'connected'}}
    if(action==='tracedraw.projects.list')return projects
    if(action==='tracedraw.catalog.get')return {defaultOptions:[],defaultTemplates:[],projectOptions:[],projectTemplates:[]}
    if(action==='tracedraw.materials.generate'||action==='tracedraw.materials.update') {
      projects={activeId:'material-1',items:[{id:'material-1',name:'测试物料',directory:'C:/output/测试物料',filePath:'C:/output/测试物料/material.tdraw',fileError:null,fields:input.fields,number:input.number,updatedAt:action.endsWith('generate')?1:2}]}
      return {projects,directory:'C:/output/测试物料',filePath:'C:/output/测试物料/material.tdraw'}
    }
    if(action==='tracedraw.projects.select'){projects={...projects,activeId:typeof input.id==='string'?input.id:null};return projects}
    if(action==='tracedraw.projects.openDrawing')return {openedPath:'C:/output/测试物料/material.tdraw'}
    throw new Error(`Unexpected action: ${action}`)
  })
  return render(<MaterialInsertView forms={createMaterialFormsService()}/> )
}

describe('TraceDraw workspace file flow',()=>{
  it('generates a new file then saves changes using its project ID',async()=>{
    const view=fixture()
    await waitFor(()=>expect(view.getByLabelText('TraceDraw 程序路径')).toHaveProperty('value','C:/TraceDraw/tracedraw.exe'))
    fireEvent.change(view.getByLabelText('物料保存位置'),{target:{value:'C:/output'}})
    fireEvent.change(view.getByLabelText('物料标题'),{target:{value:'测试物料'}})
    fireEvent.click(view.getByRole('button',{name:'生成新物料文件'}))
    await waitFor(()=>expect(view.getByRole('button',{name:'保存物料修改'})).toBeTruthy())
    expect(rpc).toHaveBeenCalledWith('tracedraw.materials.generate',expect.objectContaining({rootDir:'C:/output',name:'测试物料',fields:expect.objectContaining({title:'测试物料'})}),expect.anything())
    await waitFor(()=>expect(rpc).toHaveBeenCalledWith('tracedraw.projects.openDrawing',{id:'material-1'}))
    fireEvent.change(view.getByLabelText('材质'),{target:{value:'修改材质'}})
    fireEvent.click(view.getByRole('button',{name:'保存物料修改'}))
    await waitFor(()=>expect(rpc).toHaveBeenCalledWith('tracedraw.materials.update',expect.objectContaining({id:'material-1',fields:expect.objectContaining({material:'修改材质'})}),expect.anything()))
    expect(rpc.mock.calls.some(([action])=>action==='tracedraw.materials.insert')).toBe(false)
    expect(rpc.mock.calls.filter(([action])=>action==='tracedraw.projects.openDrawing')).toHaveLength(1)
  })

  it('keeps form data and shows a failed generation without a success message',async()=>{
    const view=fixture()
    const fallback=rpc.getMockImplementation()!
    rpc.mockImplementation(async(action,...args)=>{if(action==='tracedraw.materials.generate')throw new Error('磁盘不可写');return fallback(action,...args)})
    await waitFor(()=>expect(view.getByLabelText('TraceDraw 程序路径')).toHaveProperty('value','C:/TraceDraw/tracedraw.exe'))
    fireEvent.change(view.getByLabelText('物料保存位置'),{target:{value:'C:/output'}})
    fireEvent.change(view.getByLabelText('物料标题'),{target:{value:'保留草稿'}})
    fireEvent.click(view.getByRole('button',{name:'生成新物料文件'}))
    await waitFor(()=>expect(view.getByRole('alert').textContent).toBe('磁盘不可写'))
    expect(view.getByLabelText('物料标题')).toHaveProperty('value','保留草稿')
    expect(view.queryByRole('status')).toBeNull()
  })
  it('keeps the generated project when opening its window fails',async()=>{
    const view=fixture()
    const fallback=rpc.getMockImplementation()!
    rpc.mockImplementation(async(action,...args)=>{if(action==='tracedraw.projects.openDrawing')throw new Error('窗口启动失败');return fallback(action,...args)})
    await waitFor(()=>expect(view.getByLabelText('TraceDraw 程序路径')).toHaveProperty('value','C:/TraceDraw/tracedraw.exe'))
    fireEvent.change(view.getByLabelText('物料保存位置'),{target:{value:'C:/output'}})
    fireEvent.click(view.getByRole('button',{name:'生成新物料文件'}))
    await waitFor(()=>expect(view.getByRole('status').textContent).toContain('窗口启动失败'))
    expect(view.getByRole('button',{name:'保存物料修改'})).toBeTruthy()
    expect(view.queryByRole('alert')).toBeNull()
  })
})
