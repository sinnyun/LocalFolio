import { describe, expect, it } from 'vitest'
import vm from 'node:vm'
import { buildMaterialFrameScript } from '../insert-material-frame.js'

describe('TraceDraw material frame script',()=>{
  it('inserts a grouped A3 frame without resizing the page and preserves literal text',()=>{
    const shapes: Array<Record<string,unknown>>=[]
    const make=(kind:string,args:unknown[])=>{
      const shape: Record<string,unknown>={kind,args,Name:'',Fill:{ApplyNoFill(){},ApplyUniformFill(){}},Outline:{SetNoOutline(){},SetProperties(){}},CreateSelection(){},AddToSelection(){}}
      shapes.push(shape);return shape
    }
    const fields={title:'中文"\n标题',showProjectName:true,projectNameOverride:'项目',material:'<svg>',craft:'UV',size:'1×2',quantity:'2',note:"'); throw new Error('injected"}
    const context={ActiveDocument:{},ActivePage:{Index:1},ActiveLayer:{CreateRectangle:(...a:unknown[])=>make('rect',a),CreateArtisticText:(...a:unknown[])=>make('text',a),CreateParagraphText:(...a:unknown[])=>make('paragraph',a)},ActiveSelection:{Group:()=>make('group',[])},Color:{RGB(){return {}}},print(){}}
    vm.runInNewContext(buildMaterialFrameScript(fields, '01'),context)
    expect(shapes[0]?.args).toEqual([0,0,420,297])
    expect(shapes.some(s=>Array.isArray(s.args)&&s.args.includes(fields.title))).toBe(true)
    expect(shapes.at(-1)?.Name).toMatch(/^LF_MATERIAL_FRAME_/)
    expect(()=>vm.runInNewContext(buildMaterialFrameScript(fields,'01'),{...context,ActiveDocument:null})).toThrow()
  })
})
