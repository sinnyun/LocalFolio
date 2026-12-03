import * as React from 'react'
import {
  Check, Eye, FileCode2, FolderOpen, Layers, LocateFixed, Sparkles, Star, Unlink, X,
} from 'lucide-react'
import { FolioButton, Input } from '@folio/base-ui-kit/client'
import {
  inferProjectCanvasFileRole,
  type ProjectCanvasAsset,
  type ProjectCanvasDocument,
  type ProjectCanvasFreshness,
  type ProjectCanvasReference,
  type ProjectCanvasRelationEndpoint,
  type ProjectCanvasStack,
  type ProjectCanvasView,
} from '@folio/base-contract/project-canvas'
import { useProjectCanvas } from './context.js'
import { FileThumbnail } from './cards.js'
import { basename, FRESHNESS_LABEL, stackTitle, stageLabel, writeDrag, type BrowseEntry } from './model.js'

export function StackTray({
  stack,
  view,
  entriesByPath,
  freshness,
  onClose,
}: {
  readonly stack: ProjectCanvasStack
  readonly view: ProjectCanvasView
  readonly entriesByPath: ReadonlyMap<string, BrowseEntry>
  readonly freshness?: ProjectCanvasFreshness
  readonly onClose: () => void
}) {
  const { run, saving, file, locateAsset } = useProjectCanvas()
  const document = view.document
  const [editingTitle, setEditingTitle] = React.useState(false)
  const [titleInput, setTitleInput] = React.useState(stackTitle(document, stack))

  React.useEffect(() => {
    setTitleInput(stackTitle(document, stack))
    setEditingTitle(false)
  }, [stack.id, stack.title, document])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const assets = React.useMemo(() => new Map(document.assets.map(item => [item.id, item])), [document.assets])
  const references = React.useMemo(() => new Map(document.references.map(item => [item.id, item])), [document.references])

  const members = stack.memberRefIds.flatMap(refId => {
    const ref = references.get(refId)
    const asset = ref ? assets.get(ref.assetId) : undefined
    if (!ref || !asset) return []
    const role = ref.role ?? inferProjectCanvasFileRole(asset.relPath)
    return [{ ref, asset, role }]
  })

  const reviewMembers = members.filter(item => item.role === 'review')
  const sourceMembers = members.filter(item => item.role === 'source')

  // For review-bundle stacks: collect all upstream items linked to this stack
  const includedItems = React.useMemo(() => {
    if (stack.kind !== 'review-bundle') return []
    const items: Array<{
      readonly key: string
      readonly label: string
      readonly sublabel: string
      readonly assetId: string
      readonly branchId: string
      readonly sourceAsset?: ProjectCanvasAsset
    }> = []
    const seen = new Set<string>()
    const addEndpoint = (endpoint: ProjectCanvasRelationEndpoint, sourceBranchId: string) => {
      const key = sourceBranchId + ':' + endpoint.kind + ':' + endpoint.id
      if (seen.has(key)) return
      seen.add(key)
      if (endpoint.kind === 'stack') {
        const upstream = document.stacks?.find(item => item.id === endpoint.id)
        if (!upstream) return
        const primary = references.get(upstream.primaryRefId)
        const primaryAsset = primary ? assets.get(primary.assetId) : undefined
        if (!primaryAsset) return
        const sourceMember = upstream.memberRefIds
          .map(id => references.get(id))
          .filter((ref): ref is ProjectCanvasReference => Boolean(ref))
          .map(ref => ({ ref, asset: assets.get(ref.assetId) }))
          .find(pair => pair.asset && (pair.ref.role ?? inferProjectCanvasFileRole(pair.asset.relPath)) === 'source')?.asset
        items.push({
          key,
          label: stackTitle(document, upstream),
          sublabel: stageLabel(document, upstream.stageId),
          assetId: primaryAsset.id,
          branchId: upstream.branchId,
          sourceAsset: sourceMember,
        })
      } else {
        const asset = assets.get(endpoint.id)
        if (!asset) return
        const ref = document.references.find(item => item.assetId === asset.id && item.current && item.visible)
        items.push({
          key,
          label: basename(asset.relPath),
          sublabel: ref ? stageLabel(document, ref.stageId) : '',
          assetId: asset.id,
          branchId: sourceBranchId,
        })
      }
    }
    for (const link of document.links ?? []) {
      if ((link.targetBranchId ?? link.branchId) === stack.branchId
        && link.target.kind === 'stack' && link.target.id === stack.id) {
        addEndpoint(link.source, link.branchId)
      }
    }
    const memberAssetIds = new Set(members.map(m => m.asset.id))
    for (const link of document.fileLinks ?? []) {
      if (link.branchId === stack.branchId && memberAssetIds.has(link.target)) {
        addEndpoint({ kind: 'asset', id: link.source }, link.branchId)
      }
    }
    return items
  }, [assets, document, members, references, stack])

  const renderMemberRow = (item: { ref: ProjectCanvasReference; asset: ProjectCanvasAsset; role: 'source' | 'review' }) => {
    const isPrimary = stack.primaryRefId === item.ref.id
    const entry = entriesByPath.get(item.asset.relPath)
    const missing = !entry
    const name = basename(item.asset.relPath)
    return <li
      key={item.ref.id}
      className="pc-tray-item"
      data-primary={isPrimary || undefined}
      draggable={!saving}
      onDragStart={event => writeDrag(event.dataTransfer, { kind: item.asset.kind, relPath: item.asset.relPath })}
    >
      <div className="pc-tray-thumb">
        <FileThumbnail entry={entry ?? item.asset} view={view} />
      </div>
      <div className="pc-tray-info">
        <strong title={item.asset.relPath}>
          {name}
          {isPrimary && <span className="pc-tray-primary"><Star size={10} aria-hidden /> 主显示</span>}
        </strong>
        <small>{missing ? '文件已失联' : item.asset.relPath}</small>
      </div>
      <div className="pc-tray-actions">
        {!isPrimary && (
          <button type="button" className="pc-text-button" disabled={saving}
            onClick={() => void run({ type: 'setStackPrimary', stackId: stack.id, referenceId: item.ref.id })}>
            设为主显示
          </button>
        )}
        {!missing && item.asset.kind === 'file' && (
          <button type="button" className="pc-icon" title="QuickLook 预览" aria-label={'预览 ' + name}
            onClick={() => void file(item.asset.relPath, 'preview')}>
            <Eye size={13} />
          </button>
        )}
        {!missing && (
          <button type="button" className="pc-icon" title="打开" aria-label={'打开 ' + name}
            onClick={() => void file(item.asset.relPath, 'open')}>
            <FolderOpen size={13} />
          </button>
        )}
        {stack.kind === 'design' && (
          <button type="button" className="pc-text-button" disabled={saving}
            onClick={() => void run({
              type: 'setReferenceRole',
              referenceId: item.ref.id,
              role: item.role === 'source' ? 'review' : 'source',
            })}>
            {item.role === 'source' ? '改审阅' : '改源'}
          </button>
        )}
        <button type="button" className="pc-icon" title="移出集合" aria-label={'移出 ' + name} disabled={saving}
          onClick={() => void run({ type: 'detachFromStack', stackId: stack.id, referenceId: item.ref.id })}>
          <Unlink size={13} />
        </button>
      </div>
    </li>
  }

  return <aside className="pc-tray nodrag nowheel" aria-label="集合版本托盘">
    <header className="pc-tray-header">
      <div className="pc-tray-title">
        <Layers size={15} aria-hidden />
        {editingTitle ? (
          <form className="pc-tray-rename" onSubmit={async event => {
            event.preventDefault()
            if (await run({ type: 'updateStack', stackId: stack.id, title: titleInput })) setEditingTitle(false)
          }}>
            <Input value={titleInput} maxLength={160} aria-label="集合名称"
              onChange={event => setTitleInput(event.target.value)} />
            <FolioButton type="submit" size="sm" disabled={saving}><Check size={13} /></FolioButton>
          </form>
        ) : (
          <button type="button" className="pc-text-button pc-tray-name" title="点击重命名集合"
            onClick={() => setEditingTitle(true)}>
            <strong>{stackTitle(document, stack)}</strong>
          </button>
        )}
      </div>
      <div className="pc-tray-head-right">
        <select
          className="pc-field"
          aria-label="集合类型"
          value={stack.kind}
          disabled={saving}
          onChange={event => void run({
            type: 'updateStack',
            stackId: stack.id,
            kind: event.target.value as ProjectCanvasStack['kind'],
          })}
        >
          <option value="design">物料集合</option>
          <option value="review-bundle">审阅合集</option>
        </select>
        <button type="button" className="pc-icon" aria-label="关闭版本托盘" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
    </header>

    {freshness && (
      <div className="pc-tray-alert" role="status">
        <span><Sparkles size={13} aria-hidden /> {FRESHNESS_LABEL[freshness.reason]}</span>
        <button type="button" className="pc-text-button" disabled={saving}
          onClick={() => void run({ type: 'updateStack', stackId: stack.id, acknowledge: true })}>
          标记已同步
        </button>
      </div>
    )}

    <div className="pc-tray-body">
      {stack.kind === 'design' ? (
        <>
          <section className="pc-tray-section">
            <h4>审阅 / 输出文件 <span>{reviewMembers.length}</span></h4>
            {reviewMembers.length ? <ul className="pc-tray-list">{reviewMembers.map(renderMemberRow)}</ul>
              : <p className="pc-drawer-empty">暂无审阅文件，可拖入导出图/PDF</p>}
          </section>
          <section className="pc-tray-section">
            <h4>设计源文件 <span>{sourceMembers.length}</span></h4>
            {sourceMembers.length ? <ul className="pc-tray-list">{sourceMembers.map(renderMemberRow)}</ul>
              : <p className="pc-drawer-empty">暂无源文件（PSD / AI / CDR 等）</p>}
          </section>
        </>
      ) : (
        <>
          <section className="pc-tray-section">
            <h4>汇总审阅版本 <span>{members.length}</span></h4>
            <ul className="pc-tray-list">{members.map(renderMemberRow)}</ul>
          </section>
          <section className="pc-tray-section">
            <h4>包含的物料 <span>{includedItems.length}</span></h4>
            {includedItems.length === 0 ? (
              <p className="pc-drawer-empty">将上游物料关联到此合集后，可在此快速定位并打开源文件。</p>
            ) : (
              <ul className="pc-tray-list">
                {includedItems.map(item => (
                  <li key={item.key} className="pc-tray-item">
                    <div className="pc-tray-info">
                      <strong>{item.label}</strong>
                      <small>{item.sublabel}</small>
                    </div>
                    <div className="pc-tray-actions">
                      <button type="button" className="pc-text-button"
                        onClick={() => locateAsset(item.assetId, item.branchId)}>
                        <LocateFixed size={12} aria-hidden /> 定位
                      </button>
                      {item.sourceAsset && (
                        <button type="button" className="pc-icon" title={'打开源文件 ' + basename(item.sourceAsset.relPath)}
                          onClick={() => void file(item.sourceAsset!.relPath, 'open')}>
                          <FileCode2 size={13} />
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  </aside>
}
