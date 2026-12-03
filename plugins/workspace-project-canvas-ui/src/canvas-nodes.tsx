import * as React from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, Clock, GitBranch, Plus, Trash2 } from 'lucide-react'
import type {
  ProjectCanvasAsset,
  ProjectCanvasFreshness,
  ProjectCanvasReference,
  ProjectCanvasRelationEndpoint,
  ProjectCanvasStage,
} from '@folio/base-contract/project-canvas'
import { ReferenceCard, StackCard } from './cards.js'
import { useProjectCanvas } from './context.js'
import { stageLabel, type BrowseEntry } from './model.js'
import { StagePreview } from './stage-preview.js'
import { DeleteStageDialog, StageDialog } from './stage-dialog.js'
import type { CreateFileTarget } from './create-file-dialog.js'
import { useIsDropTarget, type DropStore } from './drop-store.js'
import type { LaneNode, ReferenceNode, StackNode, StageNode, StagingNode } from './canvas-graph.js'

const statusName = { pending: '未开始', active: '进行中', done: '已完成' } as const

export interface FolderTrayTarget {
  readonly folderRef: ProjectCanvasReference
  readonly folderAsset: ProjectCanvasAsset
  readonly branchId: string
  readonly stageId: string | null
}

export const StageLayoutContext = React.createContext<{
  readonly toggleStage: (stageId: string) => void
  readonly expandStage: (stageId: string) => void
  readonly zoomToDetail: () => void
  readonly openTray: (stackId: string) => void
  readonly openFolderTray: (target: FolderTrayTarget) => void
  readonly focusCard: (target: { readonly kind: 'asset' | 'stack'; readonly id: string; readonly branchId: string }) => void
  readonly focusedNodeId?: string
  readonly dropStore: DropStore
  readonly entries: readonly BrowseEntry[]
  readonly entriesByPath: ReadonlyMap<string, BrowseEntry>
  readonly freshness?: Readonly<Record<string, ProjectCanvasFreshness>>
  readonly linkingFrom?: { readonly branchId: string; readonly endpoint: ProjectCanvasRelationEndpoint; readonly label: string }
  readonly completeLink: (branchId: string, endpoint: ProjectCanvasRelationEndpoint) => void
  readonly openCreateFile: (target: CreateFileTarget) => void
}>(null!)

function LaneGraphNode({ data }: NodeProps<LaneNode>) {
  const { branch, count, completed } = data
  const { view, selectBranch, saving } = useProjectCanvas()
  const [adding, setAdding] = React.useState(false)
  const sourceStage = view?.document.stages.find(stage => stage.id === branch.sourceStageId)

  return <section
    className="pc-lane"
    data-branch-id={branch.id}
    data-archived={branch.archived || undefined}
    aria-label={'泳道 ' + branch.name}
  >
    <header className="pc-lane-header">
      <div className="pc-lane-title">
        <GitBranch size={15} aria-hidden />
        <strong>{branch.name}</strong>
        <span className="pc-lane-progress">{completed}/{count} 完成</span>
        {branch.archived && <span className="pc-pill">已归档</span>}
        {sourceStage && view && (
          <button type="button" className="pc-text-button nodrag" disabled={saving}
            onClick={() => void selectBranch(sourceStage.branchId, sourceStage.id)}>
            派生自 {stageLabel(view.document, sourceStage.id)}
          </button>
        )}
      </div>
      <button type="button" className="pc-text-button nodrag" disabled={saving}
        aria-label={'在 ' + branch.name + ' 添加阶段'}
        onClick={() => setAdding(true)}>
        <Plus size={14} aria-hidden /> 添加阶段
      </button>
    </header>
    {adding && <StageDialog mode="add" branchId={branch.id} close={() => setAdding(false)} />}
  </section>
}

function StagingGraphNode({ data }: NodeProps<StagingNode>) {
  const { count, overview } = data
  const { dropStore } = React.useContext(StageLayoutContext)
  const over = useIsDropTarget(dropStore, target => target?.kind === 'staging')
  return <section
    className="pc-staging"
    data-shared-staging="true"
    data-drop-active={over || undefined}
    aria-label="全局暂存区"
  >
    <header className="pc-staging-head">
      <span>全局暂存区</span>
      <small>{count}</small>
    </header>
    <p className="pc-staging-sub">所有分支共用 · 待分阶段</p>
    {count === 0 && !overview && <p className="pc-staging-empty">拖入待分阶段资料</p>}
    {over && <div className="pc-drop-hint" role="status">放入 全局暂存区</div>}
  </section>
}

function StageGraphNode({ data }: NodeProps<StageNode>) {
  const { stage, color, preview, itemCount, hiddenCount, folded, overview } = data
  const { view, highlightedStage, run, saving } = useProjectCanvas()
  const { toggleStage, expandStage, zoomToDetail, dropStore, entriesByPath } = React.useContext(StageLayoutContext)
  const [mode, setMode] = React.useState<'edit' | 'add' | 'fork' | 'delete' | null>(null)
  const toggle = React.useCallback(() => toggleStage(stage.id), [toggleStage, stage.id])
  const over = useIsDropTarget(dropStore, target => target?.kind === 'stage' && target.stageId === stage.id)
  if (!view) return null
  const { document } = view
  const branchStages = document.stages.filter(item => item.branchId === stage.branchId)
  const index = branchStages.findIndex(item => item.id === stage.id)
  const StatusIcon = stage.status === 'done' ? Check : Clock

  return <section
    className="pc-stage"
    aria-label={stage.name}
    data-stage-id={stage.id}
    data-branch-id={stage.branchId}
    data-status={stage.status}
    data-folded={folded || undefined}
    data-overview={overview || undefined}
    data-highlight={highlightedStage === stage.id || undefined}
    data-drop-active={over || undefined}
    style={{ '--pc-stage-color': color } as React.CSSProperties}
  >
    <Handle className="pc-stage-port" id="in" type="target" position={Position.Left} style={{ top: 28 }} isConnectable={false} />
    <Handle className="pc-stage-port" id="out" type="source" position={Position.Right} style={{ top: 28 }} isConnectable={false} />
    <Handle type="target" position={Position.Left} id="branch-in" style={{ top: '55%' }} isConnectable={false} />
    <Handle type="source" position={Position.Right} id="branch-out" style={{ top: '55%' }} isConnectable={false} />

    <div className="pc-stage-heading">
      <button type="button" className="pc-text-button pc-stage-title nodrag" aria-expanded={!folded}
        aria-label={(folded ? '展开阶段 ' : '折叠阶段 ') + stage.name} onClick={toggle}>
        {folded ? <ChevronRight size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
        <span className="pc-stage-dot" aria-hidden />
        <h3>{stage.name}</h3>
      </button>
      <label className="pc-status-field nodrag" data-state={stage.status}>
        <StatusIcon size={12} aria-hidden />
        <select aria-label={stage.name + '状态'} value={stage.status} disabled={saving}
          onChange={event => void run({ type: 'updateStage', stageId: stage.id, status: event.target.value as ProjectCanvasStage['status'] })}>
          {Object.entries(statusName).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
    </div>

    <div className="pc-stage-sub">
      <span className="pc-stage-note" title={stage.note}>{stage.note || `${itemCount} 项`}</span>
      <div className="pc-stage-tools nodrag">
        <button type="button" className="pc-text-button" disabled={saving} onClick={() => setMode('edit')}>编辑</button>
        <button type="button" className="pc-icon" disabled={saving || index <= 0} aria-label={'提前 ' + stage.name} title="向左前移"
          onClick={() => void run({ type: 'moveStage', stageId: stage.id, direction: -1 })}><ArrowLeft size={13} aria-hidden /></button>
        <button type="button" className="pc-icon" disabled={saving || index >= branchStages.length - 1} aria-label={'延后 ' + stage.name} title="向右后移"
          onClick={() => void run({ type: 'moveStage', stageId: stage.id, direction: 1 })}><ArrowRight size={13} aria-hidden /></button>
        <button type="button" className="pc-icon" disabled={saving} aria-label={'在 ' + stage.name + ' 后插入阶段'} title="在此后插入阶段"
          onClick={() => setMode('add')}><Plus size={14} aria-hidden /></button>
        <button type="button" className="pc-icon pc-fork" disabled={saving} aria-label={'从 ' + stage.name + ' 派生版本'} title="从此阶段派生版本"
          onClick={() => setMode('fork')}><GitBranch size={14} aria-hidden /></button>
        <button type="button" className="pc-icon pc-stage-delete" disabled={saving || branchStages.length <= 1}
          aria-label={'删除阶段 ' + stage.name} title={branchStages.length <= 1 ? '至少保留一个阶段' : '删除阶段'}
          onClick={() => itemCount > 0 ? setMode('delete') : void run({ type: 'removeStage', stageId: stage.id })}>
          <Trash2 size={13} aria-hidden />
        </button>
      </div>
    </div>

    {(folded || overview) && (
      <StagePreview name={stage.name} items={preview} entries={entriesByPath} open={overview ? zoomToDetail : toggle} />
    )}
    {!folded && !overview && hiddenCount > 0 && (
      <button type="button" className="pc-stage-more nodrag" onClick={() => expandStage(stage.id)}>
        展开其余 {hiddenCount} 项
      </button>
    )}
    {over && <div className="pc-drop-hint" role="status">{'放入 ' + stageLabel(document, stage.id)}</div>}
    {mode === 'delete' && <DeleteStageDialog stage={stage} itemCount={itemCount} close={() => setMode(null)} />}
    {mode && mode !== 'delete' && <StageDialog mode={mode} stage={stage} branchId={stage.branchId} close={() => setMode(null)} />}
  </section>
}

function ReferenceGraphNode({ id, data, selected }: NodeProps<ReferenceNode>) {
  const { asset, reference, stage, branchId } = data
  const { entries, entriesByPath, focusCard, focusedNodeId, dropStore, freshness, linkingFrom, completeLink, openCreateFile, openFolderTray } =
    React.useContext(StageLayoutContext)
  const { saving } = useProjectCanvas()
  const mergeOver = useIsDropTarget(dropStore, target =>
    target?.kind === 'merge' && target.mergeKind === 'reference' && target.mergeId === reference.id)
  const focus = React.useCallback((assetId: string) => {
    if (linkingFrom) {
      completeLink(branchId, { kind: 'asset', id: assetId })
      return
    }
    focusCard({ kind: 'asset', id: assetId, branchId })
  }, [branchId, completeLink, focusCard, linkingFrom])

  return <div
    className="pc-reference-node"
    data-selected={selected || undefined}
    data-focused={focusedNodeId === id || undefined}
    data-drop-merge={mergeOver || undefined}
  >
    <Handle className="pc-link-port" id="link-in" type="target" position={Position.Left} isConnectable={!saving} />
    <Handle className="pc-link-port" id="link-out" type="source" position={Position.Right} isConnectable={!saving} />
    <ReferenceCard
      reference={reference}
      asset={asset}
      stage={stage}
      branchId={branchId}
      entry={entriesByPath.get(asset.relPath)}
      entries={entries}
      freshness={freshness?.['ref:' + reference.id]}
      focus={focus}
      onCreateFile={() => openCreateFile({
        kind: 'reference', reference, asset, branchId, stageId: stage?.id ?? null,
      })}
      onOpenFolder={() => openFolderTray({
        folderRef: reference, folderAsset: asset, branchId, stageId: stage?.id ?? null,
      })}
    />
    {mergeOver && <div className="pc-merge-hint" role="status">合并并设为新主显示</div>}
  </div>
}

function StackGraphNode({ id, data, selected }: NodeProps<StackNode>) {
  const { stack, primaryRef, primaryAsset, members, stage, branchId } = data
  const { entriesByPath, openTray, focusedNodeId, dropStore, freshness, linkingFrom, completeLink, openCreateFile } =
    React.useContext(StageLayoutContext)
  const { saving } = useProjectCanvas()
  const mergeOver = useIsDropTarget(dropStore, target =>
    target?.kind === 'merge' && target.mergeKind === 'stack' && target.mergeId === stack.id)

  return <div
    className="pc-reference-node"
    data-selected={selected || undefined}
    data-focused={focusedNodeId === id || undefined}
    data-drop-merge={mergeOver || undefined}
    onClickCapture={event => {
      if (!linkingFrom) return
      event.stopPropagation()
      completeLink(branchId, { kind: 'stack', id: stack.id })
    }}
  >
    <Handle className="pc-link-port" id="link-in" type="target" position={Position.Left} isConnectable={!saving} />
    <Handle className="pc-link-port" id="link-out" type="source" position={Position.Right} isConnectable={!saving} />
    <StackCard
      stack={stack}
      primaryRef={primaryRef}
      primaryAsset={primaryAsset}
      members={members}
      stage={stage}
      branchId={branchId}
      entry={entriesByPath.get(primaryAsset.relPath)}
      freshness={freshness?.['stack:' + stack.id]}
      openTray={openTray}
      onCreateFile={() => openCreateFile({
        kind: 'stack', stack, primaryAsset, branchId, stageId: stage?.id ?? null,
      })}
    />
    {mergeOver && <div className="pc-merge-hint" role="status">加入集合并设为主显示</div>}
  </div>
}

export const canvasNodeTypes = {
  lane: React.memo(LaneGraphNode),
  staging: React.memo(StagingGraphNode),
  stage: React.memo(StageGraphNode),
  reference: React.memo(ReferenceGraphNode),
  stack: React.memo(StackGraphNode),
}
