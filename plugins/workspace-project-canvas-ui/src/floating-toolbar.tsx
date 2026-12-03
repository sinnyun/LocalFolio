import * as React from 'react'
import {
  CheckCircle2, Eye, FileCode2, FilePlus2, FolderOpen, Layers, Link2, Pencil, Sparkles, Trash2, Undo2,
} from 'lucide-react'
import type {
  ProjectCanvasCardStatus,
  ProjectCanvasFreshness,
  ProjectCanvasRelationEndpoint,
} from '@folio/base-contract/project-canvas'
import { inferProjectCanvasFileRole } from '@folio/base-contract/project-canvas'
import { useProjectCanvas } from './context.js'
import type { CanvasEdge, ReferenceNode, StackNode } from './canvas-graph.js'
import type { CreateFileTarget } from './create-file-dialog.js'
import { CARD_STATUS_LABEL } from './model.js'

export function FloatingToolbar({
  selectedCards,
  selectedEdge,
  freshness,
  linkingFrom,
  onStartLink,
  onCancelLink,
  onOpenTray,
  onCreateFile,
  onEditEdge,
  onDeleteEdge,
}: {
  readonly selectedCards: readonly (ReferenceNode | StackNode)[]
  readonly selectedEdge?: CanvasEdge
  readonly freshness?: Readonly<Record<string, ProjectCanvasFreshness>>
  readonly linkingFrom?: { readonly branchId: string; readonly endpoint: ProjectCanvasRelationEndpoint; readonly label: string }
  readonly onStartLink: (branchId: string, endpoint: ProjectCanvasRelationEndpoint, label: string) => void
  readonly onCancelLink: () => void
  readonly onOpenTray: (stackId: string) => void
  readonly onCreateFile: (target: CreateFileTarget) => void
  readonly onEditEdge: () => void
  readonly onDeleteEdge: () => void
}) {
  const { run, saving, file } = useProjectCanvas()

  if (linkingFrom) {
    return <div className="pc-floating-bar nodrag" role="region" aria-label="连线模式">
      <span>正在从 <strong>{linkingFrom.label}</strong> 连线 — 请点击目标卡片或集合</span>
      <button type="button" className="pc-text-button" onClick={onCancelLink}>取消</button>
    </div>
  }

  if (selectedEdge && selectedEdge.data?.kind === 'link') {
    return <div className="pc-floating-bar nodrag" role="region" aria-label="连线操作">
      <button type="button" className="pc-text-button" disabled={saving} onClick={onEditEdge}>
        <Pencil size={13} aria-hidden /> 编辑连线
      </button>
      <button type="button" className="pc-text-button pc-text-danger" disabled={saving} onClick={onDeleteEdge}>
        <Trash2 size={13} aria-hidden /> 删除连线
      </button>
    </div>
  }

  if (selectedCards.length === 0) return null

  if (selectedCards.length >= 2) {
    const first = selectedCards[0]!
    const sameStage = selectedCards.every(node =>
      node.data.branchId === first.data.branchId
      && (node.data.stage?.id ?? null) === (first.data.stage?.id ?? null))
    const refIds = selectedCards.flatMap(node =>
      node.type === 'reference' ? [node.data.reference.id] : node.data.stack.memberRefIds)
    const mergeTargets = selectedCards.slice(1).flatMap(node =>
      node.type === 'reference'
        ? [{ referenceId: node.data.reference.id }]
        : node.data.stack.memberRefIds.map(referenceId => ({ referenceId })))
    const anchorTarget = first.type === 'stack'
      ? { kind: 'stack' as const, id: first.data.stack.id }
      : { kind: 'reference' as const, id: first.data.reference.id }

    const mergeAs = (stackKind: 'design' | 'review-bundle') => {
      if (!sameStage || !mergeTargets.length) return
      void run({
        type: 'mergeStack',
        branchId: first.data.branchId,
        stageId: first.data.stage?.id ?? null,
        target: anchorTarget,
        incoming: mergeTargets,
        stackKind,
      })
    }

    return <div className="pc-floating-bar nodrag" role="region" aria-label="多选操作">
      <span>已选 {selectedCards.length} 项</span>
      {sameStage && <>
        <button type="button" className="pc-text-button" disabled={saving} onClick={() => mergeAs('design')}>
          <Layers size={13} aria-hidden /> 合并为物料集合
        </button>
        <button type="button" className="pc-text-button" disabled={saving} onClick={() => mergeAs('review-bundle')}>
          <Layers size={13} aria-hidden /> 合并为审阅合集
        </button>
      </>}
      <button type="button" className="pc-text-button" disabled={saving}
        onClick={() => void run({ type: 'visibleMany', referenceIds: refIds, visible: false })}>
        <Undo2 size={13} aria-hidden /> 批量收回
      </button>
    </div>
  }

  const single = selectedCards[0]!
  if (single.type === 'stack') {
    const { stack, primaryAsset, members, branchId } = single.data
    const status: ProjectCanvasCardStatus = stack.status ?? 'active'
    const stale = freshness?.['stack:' + stack.id]
    const primarySource = members.filter(m =>
      (m.reference.role ?? inferProjectCanvasFileRole(m.asset.relPath)) === 'source').at(-1)
    return <div className="pc-floating-bar nodrag" role="region" aria-label="集合操作">
      <button type="button" className="pc-text-button" onClick={() => onOpenTray(stack.id)}>
        <Layers size={13} aria-hidden /> 展开版本 ({members.length})
      </button>
      {stack.kind === 'design' && primarySource && (
        <button type="button" className="pc-text-button" disabled={saving}
          onClick={() => void file(primarySource.asset.relPath, 'open')}>
          <FileCode2 size={13} aria-hidden /> 打开主源文件
        </button>
      )}
      {stale && (
        <button type="button" className="pc-text-button" disabled={saving}
          onClick={() => void run({ type: 'updateStack', stackId: stack.id, acknowledge: true })}>
          <Sparkles size={13} aria-hidden /> 标记已同步
        </button>
      )}
      <button type="button" className="pc-text-button" disabled={saving}
        onClick={() => onStartLink(branchId, { kind: 'stack', id: stack.id }, stack.title ?? primaryAsset.relPath)}>
        <Link2 size={13} aria-hidden /> 建立关联
      </button>
      <button type="button" className="pc-text-button" disabled={saving}
        onClick={() => onCreateFile({
          kind: 'stack',
          stack,
          primaryAsset,
          branchId,
          stageId: single.data.stage?.id ?? null,
        })}>
        <FilePlus2 size={13} aria-hidden /> 新建关联文件
      </button>
      <select
        className="pc-field"
        aria-label="集合状态"
        value={status}
        disabled={saving}
        onChange={event => void run({
          type: 'updateStack', stackId: stack.id, status: event.target.value as ProjectCanvasCardStatus,
        })}
      >
        {Object.entries(CARD_STATUS_LABEL).map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </select>
    </div>
  }

  const { reference, asset, branchId } = single.data
  const status: ProjectCanvasCardStatus = reference.status ?? 'active'
  const stale = freshness?.['ref:' + reference.id]
  return <div className="pc-floating-bar nodrag" role="region" aria-label="文件操作">
    {asset.kind === 'file' && (
      <button type="button" className="pc-text-button" onClick={() => void file(asset.relPath, 'preview')}>
        <Eye size={13} aria-hidden /> 预览
      </button>
    )}
    <button type="button" className="pc-text-button" disabled={saving} onClick={() => void file(asset.relPath, 'open')}>
      <FolderOpen size={13} aria-hidden /> 打开
    </button>
    <button type="button" className="pc-text-button" disabled={saving}
      onClick={() => onStartLink(branchId, { kind: 'asset', id: asset.id }, asset.relPath)}>
      <Link2 size={13} aria-hidden /> 建立关联
    </button>
    <button type="button" className="pc-text-button" disabled={saving}
      onClick={() => onCreateFile({
        kind: 'reference',
        reference,
        asset,
        branchId,
        stageId: single.data.stage?.id ?? null,
      })}>
      <FilePlus2 size={13} aria-hidden /> 新建关联文件
    </button>
    {stale && (
      <button type="button" className="pc-text-button" disabled={saving}
        onClick={() => void run({
          type: 'setCardStatus', target: { kind: 'reference', id: reference.id }, acknowledge: true,
        })}>
        <CheckCircle2 size={13} aria-hidden /> 标记已同步
      </button>
    )}
    <select
      className="pc-field"
      aria-label="文件状态"
      value={status}
      disabled={saving}
      onChange={event => void run({
        type: 'setCardStatus',
        target: { kind: 'reference', id: reference.id },
        status: event.target.value as ProjectCanvasCardStatus,
      })}
    >
      {Object.entries(CARD_STATUS_LABEL).map(([value, label]) => (
        <option key={value} value={value}>{label}</option>
      ))}
    </select>
    <button type="button" className="pc-text-button" disabled={saving}
      onClick={() => void run({ type: 'visible', referenceId: reference.id, visible: false })}>
      <Undo2 size={13} aria-hidden /> 收回
    </button>
  </div>
}
