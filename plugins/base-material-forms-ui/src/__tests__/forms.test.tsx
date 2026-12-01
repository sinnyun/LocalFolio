// @vitest-environment happy-dom
import * as React from 'react'
import {afterEach,describe,expect,it,vi} from 'vitest'
import {cleanup,fireEvent,render,waitFor} from '@testing-library/react'
import {createMaterialFormsService} from '../client.js'
import {MaterialFieldsSchema,type MaterialCatalogBinding} from '@folio/base-contract/material-forms'
afterEach(cleanup)
const catalog={defaultOptions:[],defaultTemplates:[],projectOptions:[],projectTemplates:[]}
describe('shared material forms',()=>{
  it('edits the same controlled form without issuing drawing commands',()=>{
    const Form=createMaterialFormsService().Form
    const change=vi.fn()
    const Wrapper=()=>{const [fields,setFields]=React.useState(()=>MaterialFieldsSchema.parse({}));return <Form fields={fields} catalog={catalog} onChange={v=>{setFields(v);change(v)}}/>}
    const view=render(<Wrapper/>)
    fireEvent.change(view.getByLabelText('材质'),{target:{value:'安迪板'}})
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({material:'安迪板'}))
  })
  it('uses a consumer callback for a template instead of a workspace page command',async()=>{
    const apply=vi.fn(async()=>{})
    const binding:MaterialCatalogBinding={activeProject:null,catalog:{...catalog,defaultTemplates:[{id:'one',name:'共享模板',title:'标题',material:'板',craft:'UV',size:'1',quantity:'2',note:'',showProjectName:false,sortOrder:0,createdAt:1,updatedAt:1}]},dataScopeDefault:'default',onBack:()=>{},templateAction:{label:'套用到插入表单',enabled:true,run:apply},upsertOption:vi.fn(),deleteOptions:vi.fn(),copyOption:vi.fn(),upsertTemplate:vi.fn(),deleteTemplates:vi.fn(),copyTemplate:vi.fn(),resetCatalogDefaults:vi.fn()}
    const Manager=createMaterialFormsService().DataManager
    const view=render(<Manager binding={binding}/>)
    fireEvent.mouseDown(view.getByRole('tab',{name:/物料模板表/}),{button:0,ctrlKey:false})
    fireEvent.click(view.getByTitle('套用到插入表单'))
    await waitFor(()=>expect(apply).toHaveBeenCalledWith(expect.objectContaining({id:'one'})))
  })
})
