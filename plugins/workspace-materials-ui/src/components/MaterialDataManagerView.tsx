import * as React from 'react'
import { useMaterials } from '../context.js'
export function MaterialDataManagerView(): React.ReactElement {
  const ctx = useMaterials()
  const Manager = ctx.forms?.DataManager
  if (!Manager) return <p role="alert">共享物料表单能力未加载，请启用基础物料表单插件。</p>
  const file = ctx.projectFiles[0]
  return <Manager binding={{...ctx, onBack:()=>ctx.setViewLayer('pages'),
    templateAction:{label:'用此模板在项目首个文件新建一页',enabled:Boolean(file),run:async tpl=>{
      if (file) await ctx.addPage(file.fileId,{...tpl,title:tpl.title||tpl.name})
    }}}}/>
}
