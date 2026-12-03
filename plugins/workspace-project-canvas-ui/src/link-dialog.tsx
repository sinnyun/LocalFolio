import * as React from 'react'
import {
  FolioButton, FolioDialog, FolioDialogContent, FolioDialogDescription, FolioDialogFooter,
  FolioDialogHeader, FolioDialogTitle, Input,
} from '@folio/base-ui-kit/client'
import type { ProjectCanvasDocument } from '@folio/base-contract/project-canvas'
import type { CanvasEdge } from './canvas-graph.js'
import { useProjectCanvas } from './context.js'
import { branchReferences, stackTitle } from './model.js'

export function EdgeDialog({ edge, document, close }: {
  readonly edge: CanvasEdge
  readonly document: ProjectCanvasDocument
  readonly close: () => void
}) {
  const { run, saving, error } = useProjectCanvas()
  const data = edge.data
  const branchId = data?.branchId ?? document.activeBranchId
  const targetBranchId = data?.targetBranchId ?? branchId
  const encodeEndpoint = (kind: 'asset' | 'stack', id: string) => kind + ':' + id
  const [source, setSource] = React.useState(
    data?.sourceEndpoint ? encodeEndpoint(data.sourceEndpoint.kind, data.sourceEndpoint.id) : '',
  )
  const [target, setTarget] = React.useState(
    data?.targetEndpoint ? encodeEndpoint(data.targetEndpoint.kind, data.targetEndpoint.id) : '',
  )
  const [label, setLabel] = React.useState(typeof edge.label === 'string' ? edge.label : '')
  const [query, setQuery] = React.useState('')

  if (!data?.linkId || data.kind !== 'link') return null
  const linkId = data.linkId

  const term = query.trim().toLowerCase()
  const optionsForBranch = (bId: string, selectedValue: string) => {
    const branchStacks = (document.stacks ?? []).filter(stack => stack.branchId === bId)
    const stackedRefIds = new Set(branchStacks.flatMap(stack => stack.memberRefIds))
    const currentAssets = new Set(branchReferences(document, bId)
      .filter(ref => ref.current && ref.visible && !stackedRefIds.has(ref.id))
      .map(ref => ref.assetId))
    return [
      ...branchStacks
        .filter(stack => !term || stackTitle(document, stack).toLowerCase().includes(term))
        .map(stack => ({ value: 'stack:' + stack.id, name: '[集合] ' + stackTitle(document, stack) })),
      ...document.assets
        .filter(asset => (currentAssets.has(asset.id) || 'asset:' + asset.id === selectedValue)
          && (!term || asset.relPath.toLowerCase().includes(term)))
        .map(asset => ({ value: 'asset:' + asset.id, name: asset.relPath })),
    ]
  }
  const sourceOptions = optionsForBranch(branchId, source)
  const targetOptions = optionsForBranch(targetBranchId, target)

  const parseEndpoint = (value: string) => {
    const colon = value.indexOf(':')
    const kind = value.slice(0, colon) as 'asset' | 'stack'
    return { kind, id: value.slice(colon + 1) }
  }

  return <FolioDialog open onOpenChange={open => { if (!open) close() }}>
    <FolioDialogContent>
      <FolioDialogHeader>
        <FolioDialogTitle>编辑关联线</FolioDialogTitle>
        <FolioDialogDescription>调整起点、终点或连线说明</FolioDialogDescription>
      </FolioDialogHeader>
      <form className="pc-form" onSubmit={async event => {
        event.preventDefault()
        if (data.legacy) {
          const src = parseEndpoint(source)
          const tgt = parseEndpoint(target)
          if (src.kind === 'asset' && tgt.kind === 'asset') {
            if (await run({
              type: 'connect', kind: 'related', branchId, source: src.id, targets: [tgt.id],
              replaceId: linkId, label: label.trim(),
            })) close()
            return
          }
          await run({ type: 'disconnect', kind: 'related', branchId, id: linkId })
          if (await run({
            type: 'linkNodes', branchId, source: src, targets: [tgt], label: label.trim() || undefined,
          })) close()
          return
        }
        if (await run({
          type: 'linkNodes',
          branchId,
          ...(targetBranchId !== branchId ? { targetBranchId } : {}),
          source: parseEndpoint(source),
          targets: [parseEndpoint(target)],
          replaceId: linkId,
          label: label.trim() || undefined,
        })) close()
      }}>
        <Input aria-label="搜索端点文件" placeholder="搜索文件或集合"
          value={query} onChange={event => setQuery(event.target.value)} />
        <label>起点<select className="pc-field" value={source} onChange={event => setSource(event.target.value)}>
          {sourceOptions.map(option => <option key={option.value} value={option.value}>{option.name}</option>)}
        </select></label>
        <label>终点<select className="pc-field" value={target} onChange={event => setTarget(event.target.value)}>
          {targetOptions.map(option => <option key={option.value} value={option.value}>{option.name}</option>)}
        </select></label>
        <label>连线标签<Input value={label} maxLength={120} onChange={event => setLabel(event.target.value)} /></label>
        {error && <span role="alert" className="pc-form-error">{error}</span>}
        <FolioDialogFooter><FolioButton type="submit" disabled={saving || !source || !target || (branchId === targetBranchId && source === target)}>保存</FolioButton></FolioDialogFooter>
      </form>
    </FolioDialogContent>
  </FolioDialog>
}
