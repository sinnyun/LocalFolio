import * as React from 'react'
import { FolioSwitch, Input } from '@folio/base-ui-kit/client'
import type { MaterialFormProps } from '@folio/base-contract/material-forms'
import type { MaterialFieldCategory, MaterialFields } from '@folio/base-contract/materials'
import { QuickPickComboBox } from './QuickPickComboBox.js'

const fields: readonly [MaterialFieldCategory,string][] = [['title','物料标题'],['material','材质'],['craft','工艺'],['size','尺寸'],['quantity','数量'],['note','备注']]
export function MaterialForm({fields: value, catalog, projectName, onChange, onCommit, onSaveOption}: MaterialFormProps): React.ReactElement {
  const latest = React.useRef(value)
  latest.current = value
  function update<K extends keyof MaterialFields>(key: K, text: MaterialFields[K], commit = false) {
    const next = {...latest.current, [key]:text}
    latest.current = next
    onChange(next)
    if (commit) onCommit?.(next)
  }
  return <div data-lf-material-form="" className="space-y-3">
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {fields.map(([key,label])=><QuickPickComboBox key={key} id={`field-${key}`} label={label} value={value[key]}
        projectOptions={catalog.projectOptions.filter(o=>o.category===key)} defaultOptions={catalog.defaultOptions.filter(o=>o.category===key)}
        allowAppend={key==='craft'||key==='note'} onChange={v=>update(key,v)} onCommit={v=>update(key,v,true)}
        onSaveToProject={onSaveOption ? v=>onSaveOption(key,v) : undefined}/>) }
    </div>
    <div className="flex items-center justify-between gap-3"><span className="text-xs">显示项目名称</span>
      <FolioSwitch aria-label="显示项目名称" checked={value.showProjectName} onCheckedChange={v=>update('showProjectName',Boolean(v),true)}/></div>
    {value.showProjectName ? <label className="block space-y-1 text-xs">项目名称
      <Input aria-label="项目名称" value={value.projectNameOverride} placeholder={projectName || '输入项目名称'}
        onChange={e=>update('projectNameOverride',e.target.value)} onBlur={()=>onCommit?.(latest.current)}/></label> : null}
  </div>
}
