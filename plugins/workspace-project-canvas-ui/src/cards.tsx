import * as React from 'react'
import {
  AlertTriangle, Eye, File, FileCode2, FilePlus2, Folder, FolderOpen, Layers, LocateFixed, Sparkles,
} from 'lucide-react'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
  FolioButton, FolioDialog, FolioDialogContent, FolioDialogDescription, FolioDialogFooter,
  FolioDialogHeader, FolioDialogTitle, Input,
} from '@folio/base-ui-kit/client'
import { MoreHorizontal } from 'lucide-react'
import {
  inferProjectCanvasFileRole,
  PROJECT_CANVAS_CATEGORIES,
  type ProjectCanvasAsset,
  type ProjectCanvasBranch,
  type ProjectCanvasCardStatus,
  type ProjectCanvasFreshness,
  type ProjectCanvasReference,
  type ProjectCanvasStage,
  type ProjectCanvasStack,
  type ProjectCanvasView,
} from '@folio/base-contract/project-canvas'
import { useCanvasFiles, useProjectCanvas } from './context.js'
import {
  basename,
  browseEntries,
  CARD_STATUS_LABEL,
  FRESHNESS_LABEL,
  stackTitle,
  stageLabel,
  writeDrag,
  type BrowseEntry,
} from './model.js'

function LazyCardMenu({
  ariaLabel,
  disabled,
  align = 'start',
  sideOffset,
  children,
}: {
  readonly ariaLabel: string
  readonly disabled?: boolean
  readonly align?: 'start' | 'end'
  readonly sideOffset?: number
  readonly children: React.ReactNode
}) {
  const [mounted, setMounted] = React.useState(false)
  const [open, setOpen] = React.useState(false)

  if (!mounted) {
    return (
      <button
        type="button"
        className="pc-icon"
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded="false"
        disabled={disabled}
        onPointerDown={event => {
          if (disabled || event.button !== 0 || event.ctrlKey) return
          setMounted(true)
          setOpen(true)
        }}
        onClick={() => {
          if (disabled) return
          setMounted(true)
          setOpen(true)
        }}
      >
        <MoreHorizontal size={15} aria-hidden />
      </button>
    )
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button type="button" className="pc-icon" aria-label={ariaLabel} disabled={disabled}>
          <MoreHorizontal size={15} aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} sideOffset={sideOffset}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function FileThumbnail({ entry, view }: { readonly entry: BrowseEntry; readonly view: ProjectCanvasView }) {
  const [failed, setFailed] = React.useState(false)
  React.useEffect(() => setFailed(false), [entry.relPath, entry.thumbnailUrl, view.projectId])
  if (entry.kind === 'folder') return <span className="pc-thumbnail pc-folder"><Folder size={17} aria-hidden /></span>
  if (entry.thumbnailUrl && !failed) {
    return <img className="pc-thumbnail" src={entry.thumbnailUrl}
      alt="" draggable={false} loading="lazy" decoding="async" onError={() => setFailed(true)} />
  }
  return <span className="pc-thumbnail"><File size={16} aria-hidden /></span>
}

function RelinkDialog({ asset, entries, open, setOpen }: {
  readonly asset: ProjectCanvasAsset
  readonly entries: readonly BrowseEntry[]
  readonly open: boolean
  readonly setOpen: (open: boolean) => void
}) {
  const { run, saving } = useProjectCanvas()
  const [query, setQuery] = React.useState('')
  const [replacement, setReplacement] = React.useState('')
  const options = entries.filter(entry => entry.kind === asset.kind &&
    entry.relPath.toLowerCase().includes(query.trim().toLowerCase()))
  return <FolioDialog open={open} onOpenChange={setOpen}>
    <FolioDialogContent>
      <FolioDialogHeader>
        <FolioDialogTitle>重新关联{asset.kind === 'folder' ? '文件夹' : '文件'}</FolioDialogTitle>
        <FolioDialogDescription>选择项目中的新路径。已有阶段和流转历史会保留。</FolioDialogDescription>
      </FolioDialogHeader>
      <Input value={query} onChange={event => setQuery(event.target.value)} aria-label="搜索路径" placeholder="搜索项目路径" />
      <select className="pc-field" aria-label="替换路径" value={replacement}
        onChange={event => setReplacement(event.target.value)}>
        <option value="">选择新路径</option>
        {options.slice(0, 200).map(entry => <option key={entry.relPath} value={entry.relPath}>{entry.relPath}</option>)}
      </select>
      {options.length > 200 && <small>缩小搜索范围以显示其他路径</small>}
      <FolioDialogFooter>
        <FolioButton disabled={!replacement || saving}
          onClick={async () => {
            if (await run({ type: 'relink', assetId: asset.id, relPath: replacement })) setOpen(false)
          }}>重新关联</FolioButton>
      </FolioDialogFooter>
    </FolioDialogContent>
  </FolioDialog>
}

export const ReferenceCard = React.memo(function ReferenceCard({
  reference,
  asset,
  stage,
  branchId: explicitBranchId,
  entry,
  entries,
  freshness,
  focus,
  onCreateFile,
  onOpenFolder,
}: {
  readonly reference: ProjectCanvasReference
  readonly asset: ProjectCanvasAsset
  readonly stage?: ProjectCanvasStage
  readonly branchId?: string
  readonly entry?: BrowseEntry
  readonly entries: readonly BrowseEntry[]
  readonly freshness?: ProjectCanvasFreshness
  readonly focus?: (assetId: string) => void
  readonly onCreateFile?: () => void
  readonly onOpenFolder?: () => void
}) {
  const { view, run, saving, file } = useProjectCanvas()
  const [relink, setRelink] = React.useState(false)
  const isFolder = asset.kind === 'folder'
  const folderChildCount = React.useMemo(() => {
    if (!isFolder) return 0
    const prefix = asset.relPath + '/'
    return entries.filter(child => child.relPath.startsWith(prefix) && !child.relPath.slice(prefix.length).includes('/')).length
  }, [asset.relPath, entries, isFolder])
  if (!view) return null
  const actual = entry?.kind === asset.kind ? entry : undefined
  const item = actual ?? asset
  const missing = !actual
  const name = basename(asset.relPath)
  const branchId = explicitBranchId ?? stage?.branchId ?? reference.branchId ?? view.document.activeBranchId
  const status: ProjectCanvasCardStatus = reference.status ?? 'active'
  const branchStages = view.document.stages.filter(target => target.branchId === branchId && target.id !== stage?.id)

  return <div
    className={isFolder ? 'pc-reference pc-folder-card' : 'pc-reference'}
    data-missing={missing || undefined}
    data-status={status}
    data-node-id={'reference:' + reference.id}
    data-merge-kind="reference"
    data-merge-id={reference.id}
    data-branch-id={branchId}
    data-stage-id={stage?.id ?? ''}
  >
    {isFolder && (
      <div className="pc-folder-ribbon">
        <span><FolderOpen size={10} aria-hidden /> 文件夹</span>
        <span>{folderChildCount} 项</span>
      </div>
    )}
    <div className="pc-card-row">
      <button
        type="button"
        className="pc-file-label"
        title={asset.relPath}
        onClick={() => {
          if (missing) setRelink(true)
          else if (focus) focus(asset.id)
          else if (isFolder && onOpenFolder) onOpenFolder()
          else if (!isFolder) void file(asset.relPath, 'preview')
        }}
        onDoubleClick={() => {
          if (missing) return
          if (isFolder && onOpenFolder) onOpenFolder()
          else if (!isFolder) void file(asset.relPath, 'preview')
        }}
      >
        <FileThumbnail entry={item} view={view} />
        <span className="pc-file-caption">
          <span>{name}</span>
          {missing && <small className="pc-badge-error"><AlertTriangle size={10} aria-hidden /> 文件已失联</small>}
        </span>
      </button>
      <div className="pc-reference-actions nodrag">
        <LazyCardMenu ariaLabel={name + ' 的操作'} disabled={saving} sideOffset={4}>
          {!missing && !isFolder && <DropdownMenuItem onSelect={() => void file(asset.relPath, 'preview')}>预览 (QuickLook)</DropdownMenuItem>}
          {!missing && isFolder && onOpenFolder && <DropdownMenuItem onSelect={onOpenFolder}>整理文件夹 ({folderChildCount})</DropdownMenuItem>}
          {!missing && <DropdownMenuItem onSelect={() => void file(asset.relPath, 'open')}>打开</DropdownMenuItem>}
          {!missing && <DropdownMenuItem onSelect={() => void file(asset.relPath, 'reveal')}>在文件夹中定位</DropdownMenuItem>}
          {onCreateFile && <DropdownMenuItem onSelect={onCreateFile}>新建关联文件…</DropdownMenuItem>}
          {!missing && branchStages.length > 0 && <DropdownMenuSeparator />}
          {!missing && branchStages.map(target => <DropdownMenuItem key={target.id}
            onSelect={() => void run({ type: 'move', stageId: target.id, referenceIds: [reference.id] })}>
            {'移至 ' + target.name}
          </DropdownMenuItem>)}
          <DropdownMenuSeparator />
          {(['active', 'approved', 'ordered', 'cancelled'] as const).filter(s => s !== status).map(nextStatus => (
            <DropdownMenuItem key={nextStatus}
              onSelect={() => void run({ type: 'setCardStatus', target: { kind: 'reference', id: reference.id }, status: nextStatus })}>
              {'标为' + CARD_STATUS_LABEL[nextStatus]}
            </DropdownMenuItem>
          ))}
          {freshness && <DropdownMenuItem onSelect={() => void run({
            type: 'setCardStatus', target: { kind: 'reference', id: reference.id }, acknowledge: true,
          })}>标记已同步</DropdownMenuItem>}
          {missing && <DropdownMenuItem onSelect={() => setRelink(true)}>重新关联…</DropdownMenuItem>}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void run({ type: 'visible', referenceId: reference.id, visible: false })}>从画布收回</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void run({ type: 'remove', referenceId: reference.id })}>移除引用</DropdownMenuItem>
        </LazyCardMenu>
      </div>
    </div>
    <div className="pc-card-meta">
      {isFolder && !missing && onOpenFolder && (
        <button type="button" className="pc-folder-badge nodrag" onClick={onOpenFolder}>
          <FolderOpen size={10} aria-hidden /> 整理内容
        </button>
      )}
      {status !== 'active' && <span className="pc-pill" data-pill={status}>{CARD_STATUS_LABEL[status]}</span>}
      {freshness && <span className="pc-pill pc-pill--warn" title={freshness.details?.join('、')}>
        <Sparkles size={10} aria-hidden /> {FRESHNESS_LABEL[freshness.reason]}
      </span>}
    </div>
    {relink && <RelinkDialog asset={asset} entries={entries} open={relink} setOpen={setRelink} />}
  </div>
})

export const StackCard = React.memo(function StackCard({
  stack,
  primaryRef,
  primaryAsset,
  members,
  stage,
  branchId,
  entry,
  freshness,
  openTray,
  onCreateFile,
}: {
  readonly stack: ProjectCanvasStack
  readonly primaryRef: ProjectCanvasReference
  readonly primaryAsset: ProjectCanvasAsset
  readonly members: readonly { readonly reference: ProjectCanvasReference; readonly asset: ProjectCanvasAsset }[]
  readonly stage?: ProjectCanvasStage
  readonly branchId: string
  readonly entry?: BrowseEntry
  readonly freshness?: ProjectCanvasFreshness
  readonly openTray: (stackId: string) => void
  readonly onCreateFile?: () => void
}) {
  const { view, run, saving, file } = useProjectCanvas()
  if (!view) return null

  const actual = entry?.kind === primaryAsset.kind ? entry : undefined
  const missing = !actual
  const status: ProjectCanvasCardStatus = stack.status ?? 'active'
  const title = stackTitle(view.document, stack)

  const sourceMembers = members.filter(item =>
    (item.reference.role ?? inferProjectCanvasFileRole(item.asset.relPath)) === 'source')
  const reviewCount = members.length - sourceMembers.length
  const primarySource = sourceMembers.at(-1)
  const branchStages = view.document.stages.filter(target => target.branchId === branchId && target.id !== stage?.id)

  return <div
    className="pc-reference pc-stack-card"
    data-kind={stack.kind}
    data-status={status}
    data-missing={missing || undefined}
    data-node-id={'stack:' + stack.id}
    data-merge-kind="stack"
    data-merge-id={stack.id}
    data-branch-id={branchId}
    data-stage-id={stage?.id ?? ''}
  >
    <div className="pc-stack-ribbon">
      <span>
        <Layers size={10} aria-hidden />
        {stack.kind === 'review-bundle' ? '审阅合集' : '物料集合'}
      </span>
      <span>{members.length} 项</span>
    </div>
    <div className="pc-card-row">
      <button
        type="button"
        className="pc-file-label"
        title={title + '（主显示：' + primaryAsset.relPath + '）'}
        onDoubleClick={() => { if (!missing && primaryAsset.kind === 'file') void file(primaryAsset.relPath, 'preview') }}
      >
        <FileThumbnail entry={actual ?? primaryAsset} view={view} />
        <span className="pc-file-caption">
          <span>{title}</span>
          {missing && <small className="pc-badge-error"><AlertTriangle size={10} aria-hidden /> 主文件已失联</small>}
        </span>
      </button>
      <div className="pc-reference-actions nodrag">
        {stack.kind === 'design' && primarySource && (
          <button
            type="button"
            className="pc-icon"
            title={'打开主源文件：' + basename(primarySource.asset.relPath)}
            aria-label={'打开主源文件 ' + basename(primarySource.asset.relPath)}
            disabled={saving}
            onClick={() => void file(primarySource.asset.relPath, 'open')}
          >
            <FileCode2 size={14} aria-hidden />
          </button>
        )}
        {onCreateFile && (
          <button
            type="button"
            className="pc-icon"
            title="新建关联文件"
            aria-label={'基于 ' + title + ' 新建关联文件'}
            disabled={saving}
            onClick={onCreateFile}
          >
            <FilePlus2 size={14} aria-hidden />
          </button>
        )}
        <LazyCardMenu ariaLabel={title + ' 集合操作'} disabled={saving} sideOffset={4}>
          <DropdownMenuItem onSelect={() => openTray(stack.id)}>展开版本 ({members.length})</DropdownMenuItem>
          {onCreateFile && <DropdownMenuItem onSelect={onCreateFile}>新建关联文件…</DropdownMenuItem>}
          {!missing && primaryAsset.kind === 'file' && (
            <DropdownMenuItem onSelect={() => void file(primaryAsset.relPath, 'preview')}>预览主显示</DropdownMenuItem>
          )}
          {primarySource && (
            <DropdownMenuItem onSelect={() => void file(primarySource.asset.relPath, 'open')}>打开主源文件</DropdownMenuItem>
          )}
          {!missing && <DropdownMenuItem onSelect={() => void file(primaryAsset.relPath, 'open')}>打开主显示</DropdownMenuItem>}
          <DropdownMenuSeparator />
          {branchStages.map(target => (
            <DropdownMenuItem key={target.id}
              onSelect={() => void run({
                type: 'advanceStack', stackId: stack.id, targetBranchId: branchId, targetStageId: target.id,
              })}>
              {'将主显示推进到 ' + target.name}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          {(['active', 'approved', 'ordered', 'cancelled'] as const).filter(s => s !== status).map(nextStatus => (
            <DropdownMenuItem key={nextStatus}
              onSelect={() => void run({ type: 'updateStack', stackId: stack.id, status: nextStatus })}>
              {'标为' + CARD_STATUS_LABEL[nextStatus]}
            </DropdownMenuItem>
          ))}
          {freshness && <DropdownMenuItem onSelect={() => void run({
            type: 'updateStack', stackId: stack.id, acknowledge: true,
          })}>标记已同步</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => void run({
            type: 'updateStack',
            stackId: stack.id,
            kind: stack.kind === 'design' ? 'review-bundle' : 'design',
          })}>
            {stack.kind === 'design' ? '转为审阅合集' : '转为物料集合'}
          </DropdownMenuItem>
        </LazyCardMenu>
      </div>
    </div>
    <div className="pc-card-meta">
      <button type="button" className="pc-stack-badge nodrag" onClick={() => openTray(stack.id)}
        aria-label={'展开集合 ' + title}>
        <Layers size={10} aria-hidden />
        {stack.kind === 'review-bundle'
          ? `审阅合集 · ${members.length}版`
          : `源${sourceMembers.length} 审${reviewCount}`}
      </button>
      {status !== 'active' && <span className="pc-pill" data-pill={status}>{CARD_STATUS_LABEL[status]}</span>}
      {freshness && <span className="pc-pill pc-pill--warn" title={freshness.details?.join('、')}>
        <Sparkles size={10} aria-hidden /> {FRESHNESS_LABEL[freshness.reason]}
      </span>}
    </div>
  </div>
})

export const StackFile = React.memo(function StackFile({
  entry,
  placements,
  category,
  view,
  stageById,
  branchById,
  stackByRefId,
  stageColorById,
}: {
  readonly entry: BrowseEntry
  readonly placements: readonly ProjectCanvasReference[]
  readonly category: string
  readonly view: ProjectCanvasView
  readonly stageById?: ReadonlyMap<string, ProjectCanvasStage>
  readonly branchById?: ReadonlyMap<string, ProjectCanvasBranch>
  readonly stackByRefId?: ReadonlyMap<string, ProjectCanvasStack>
  readonly stageColorById?: ReadonlyMap<string, string>
}) {
  const { run, file, saving, locateAsset } = useProjectCanvas()
  const name = basename(entry.relPath)
  const inCanvas = placements.map(ref => {
    const stage = ref.stageId
      ? (stageById ? stageById.get(ref.stageId) : view.document.stages.find(candidate => candidate.id === ref.stageId))
      : undefined
    const stack = stackByRefId
      ? stackByRefId.get(ref.id)
      : view.document.stacks?.find(candidate => candidate.memberRefIds.includes(ref.id))
    return { ref, stage, stack, branchId: stage?.branchId ?? ref.branchId }
  })
  const attachment = (inCanvas.find(place => place.branchId === view.document.activeBranchId) ?? inCanvas[0])?.ref
  const visible = inCanvas.filter(place => place.ref.visible)
  const primaryPlace = visible.find(place => place.branchId === view.document.activeBranchId) ?? visible[0]
  const accentColor = primaryPlace
    ? (primaryPlace.stage ? (stageColorById?.get(primaryPlace.stage.id) ?? 'var(--pc-accent)') : 'var(--pc-accent)')
    : undefined

  return <article
    className="pc-stack-file"
    data-on-canvas={Boolean(accentColor) || undefined}
    style={accentColor ? ({ '--pc-file-stage-color': accentColor } as React.CSSProperties) : undefined}
  >
    <div className="pc-card-row" draggable={!saving}
      onDragStart={event => writeDrag(event.dataTransfer, attachment?.current
        ? { kind: 'references', ids: [attachment.id] } : { kind: entry.kind, relPath: entry.relPath })}>
      <button className="pc-file-label" title={entry.relPath}
        onClick={() => void file(entry.relPath, entry.kind === 'folder' ? 'open' : 'preview')}>
        <FileThumbnail entry={entry} view={view} />
        <span className="pc-file-caption">
          <span>{name}</span>
        </span>
      </button>
      <LazyCardMenu ariaLabel={name + ' 的资料操作'} disabled={saving} align="end">
        {entry.kind === 'file' && <DropdownMenuItem onSelect={() => void file(entry.relPath, 'preview')}>预览</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => void file(entry.relPath, 'open')}>打开</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void file(entry.relPath, 'reveal')}>定位</DropdownMenuItem>
        <DropdownMenuSeparator />
        {PROJECT_CANVAS_CATEGORIES.filter(value => value !== category).map(value => (
          <DropdownMenuItem key={value} onSelect={() => void run({
            type: 'categorize', kind: entry.kind, relPath: entry.relPath, category: value,
          })}>{'归为' + value}</DropdownMenuItem>
        ))}
      </LazyCardMenu>
    </div>
    {visible.map(({ ref, stage, stack, branchId }) => {
      const branch = branchId
        ? (branchById ? branchById.get(branchId) : view.document.branches.find(item => item.id === branchId))
        : undefined
      const chipColor = stage ? (stageColorById?.get(stage.id) ?? 'var(--pc-accent)') : 'var(--pc-accent)'
      return <button key={ref.id} className="pc-stack-locate"
        style={{ '--pc-file-stage-color': chipColor } as React.CSSProperties}
        onClick={() => locateAsset(ref.assetId, branchId)}>
        <span className="pc-locate-dot" aria-hidden />
        <LocateFixed size={13} aria-hidden /> 在画布 · {visible.length > 1 &&
          ((branch?.name ?? '') + ' › ')}
        {stage?.name ?? '暂存区'}{stack ? '（' + stackTitle(view.document, stack) + '）' : ''}
      </button>
    })}
    {attachment && !attachment.visible && <div className="pc-stack-actions">
      <button className="pc-icon" aria-label={'恢复 ' + name + ' 到原阶段'} title="恢复到原阶段"
        disabled={saving}
        onClick={() => void run({ type: 'visible', referenceId: attachment.id, visible: true })}><Eye size={15} aria-hidden /></button>
    </div>}
  </article>
})

export function useCanvasEntries() {
  const files = useCanvasFiles()
  return React.useMemo(() => browseEntries(files), [files])
}
