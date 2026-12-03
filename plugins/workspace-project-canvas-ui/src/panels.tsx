import * as React from 'react'
import { Archive, CheckCircle2, ChevronRight, Eye, FolderOpen, GitBranch, Layers3, Pencil, RefreshCw, Search } from 'lucide-react'
import {
  FolioButton, FolioDialog, FolioDialogContent, FolioDialogDescription, FolioDialogFooter, FolioDialogHeader, FolioDialogTitle, Input,
} from '@folio/base-ui-kit/client'
import { type ProjectCanvasBranch, type ProjectCanvasReference, type ProjectCanvasStack } from '@folio/base-contract/project-canvas'
import { useProjectCanvas } from './context.js'
import { StackFile, useCanvasEntries } from './cards.js'
import { CARD_TRANSFER, readDrag, stageLabel } from './model.js'
import { computeStageLayoutMeta } from './stage-layout.js'

function EditBranch({ branch, close }: { readonly branch: ProjectCanvasBranch; readonly close: () => void }) {
  const { run, saving } = useProjectCanvas()
  const [value, setValue] = React.useState(branch.name)
  return <FolioDialog open onOpenChange={open => { if (!open) close() }}>
    <FolioDialogContent>
      <FolioDialogHeader>
        <FolioDialogTitle>重命名版本分支</FolioDialogTitle>
        <FolioDialogDescription>派生关系、阶段和文件历史都会保留。</FolioDialogDescription>
      </FolioDialogHeader>
      <form className="pc-form" onSubmit={async event => {
        event.preventDefault()
        const label = value.trim()
        if (label && await run({ type: 'updateBranch', branchId: branch.id, name: label })) close()
      }}>
        <label>分支名称<Input value={value} maxLength={120} required onChange={event => setValue(event.target.value)} /></label>
        <FolioDialogFooter><FolioButton type="submit" disabled={saving || !value.trim()}>保存</FolioButton></FolioDialogFooter>
      </form>
    </FolioDialogContent>
  </FolioDialog>
}

export function ProjectCanvasBranches() {
  const { projects, rootPath, selectProject, view, loading, saving, selectBranch, refresh, run } = useProjectCanvas()
  const [editBranch, setEditBranch] = React.useState<ProjectCanvasBranch | null>(null)
  const document = view?.document
  const orderedBranches = document ? [...document.branches].sort((a, b) => Number(a.archived) - Number(b.archived)) : []
  return <aside className="pc-sidebar">
    <div className="pc-sidebar-project">
      <label htmlFor="pc-project-root">进行中项目</label>
      <div className="pc-sidebar-select">
        <div className="pc-select-leading"><FolderOpen size={15} aria-hidden /></div>
        <select id="pc-project-root" className="pc-field" value={rootPath} disabled={saving || !projects.length}
          onChange={event => selectProject(event.target.value)}>
          <option value="" disabled>{loading ? '正在加载…' : '选择项目'}</option>
          {projects.map(project => <option key={project.path} value={project.path} disabled={project.missing}>
            {project.displayName}{project.missing ? '（目录失联）' : ''}
          </option>)}
        </select>
      </div>
      {rootPath && <small title={rootPath}>{rootPath}</small>}
      {!loading && !projects.length && <p>先在「进行中项目」添加项目文件夹。</p>}
      <button type="button" className="pc-text-button" disabled={saving || loading} onClick={() => void refresh()}>
        <RefreshCw size={13} aria-hidden /> {rootPath ? '刷新项目资料' : '重新加载'}
      </button>
    </div>

    {document && <section className="pc-sidebar-branches" aria-label="版本分支">
      <h3>版本分支 <span>{document.branches.length}</span></h3>
      <ul>
        {orderedBranches.map(branch => {
          const active = branch.id === document.activeBranchId
          const stages = document.stages.filter(stage => stage.branchId === branch.id)
          const done = stages.filter(stage => stage.status === 'done').length
          const current = stages.filter(stage => stage.status === 'active')
          const source = document.stages.find(stage => stage.id === branch.sourceStageId)
          return <li key={branch.id} data-active={active || undefined}>
            <button className="pc-sidebar-branch" aria-current={active ? 'true' : undefined} disabled={saving}
              onClick={() => void selectBranch(branch.id, current[0]?.id ?? stages[0]?.id)}>
              <GitBranch size={15} aria-hidden />
              <span><strong>{branch.name}</strong>
                <small>{branch.archived ? '已归档 · ' : ''}{done}/{stages.length} 个阶段完成</small>
              </span>
              {active && <ChevronRight size={14} aria-hidden />}
            </button>
            {active && <div className="pc-branch-detail">
              {current[0] && <p title={current[0].note}>{current[0].name}{current[0].note ? ' · ' + current[0].note : ''}</p>}
              {source && <button className="pc-text-button" disabled={saving}
                onClick={() => void selectBranch(source.branchId, source.id)}>
                <GitBranch size={13} aria-hidden /><span>{stageLabel(document, source.id)}</span>
              </button>}
              <div className="pc-branch-actions">
                <button className="pc-text-button" disabled={saving} onClick={() => setEditBranch(branch)}>
                  <Pencil size={12} aria-hidden /> 重命名
                </button>
                <button className="pc-text-button" disabled={saving}
                  onClick={() => void run({ type: 'updateBranch', branchId: branch.id, archived: !branch.archived })}>
                  <Archive size={12} aria-hidden /> {branch.archived ? '重新启用' : '归档分支'}
                </button>
              </div>
            </div>}
          </li>
        })}
      </ul>
    </section>}
    {editBranch && <EditBranch branch={editBranch} close={() => setEditBranch(null)} />}
  </aside>
}

const pageSize = 36

export function ProjectCanvasStack() {
  const { view, loading, saving, run } = useProjectCanvas()
  const entries = useCanvasEntries()
  const [query, setQuery] = React.useState('')
  const deferredQuery = React.useDeferredValue(query)
  const [over, setOver] = React.useState(false)
  const [limits, setLimits] = React.useState<Record<string, number>>({})
  const [toggledGroups, setToggledGroups] = React.useState<Record<string, boolean>>({})
  const document = view?.document

  const indexes = React.useMemo(() => {
    const stageById = new Map((document?.stages ?? []).map(stage => [stage.id, stage]))
    const branchById = new Map((document?.branches ?? []).map(branch => [branch.id, branch]))
    const stackByRefId = new Map<string, ProjectCanvasStack>()
    for (const stack of document?.stacks ?? []) {
      for (const refId of stack.memberRefIds) stackByRefId.set(refId, stack)
    }
    const stageColorById = document ? computeStageLayoutMeta(document).colorByStageId : new Map<string, string>()
    return { stageById, branchById, stackByRefId, stageColorById }
  }, [document])

  const term = deferredQuery.trim().toLowerCase()
  const grouped = React.useMemo(() => {
    const result = new Map<string, Array<{ entry: typeof entries[number]; placements: ProjectCanvasReference[]; category: string }>>()
    if (!document) return result
    const attached = new Map<string, ProjectCanvasReference[]>()
    for (const ref of document.references) {
      if (!ref.current) continue
      const placements = attached.get(ref.assetId) ?? []
      placements.push(ref)
      attached.set(ref.assetId, placements)
    }
    const assets = new Map(document.assets.map(asset => [asset.relPath, asset]))
    for (const entry of entries) {
      if (entry.kind !== 'file' || !entry.relPath.toLowerCase().includes(term)) continue
      const group = entry.relPath.includes('/') ? entry.relPath.slice(0, entry.relPath.lastIndexOf('/')) : '项目根目录'
      const asset = assets.get(entry.relPath)
      const row = { entry, placements: (asset ? attached.get(asset.id) : undefined) ?? [], category: asset?.category ?? '未分类' }
      const rows = result.get(group)
      if (rows) rows.push(row)
      else result.set(group, [row])
    }
    return result
  }, [document, entries, term])

  return <aside className="pc-stack" data-drop-active={over || undefined}
    onDragOver={event => {
      if (saving || ![...event.dataTransfer.types].includes(CARD_TRANSFER)) return
      event.preventDefault()
      setOver(true)
    }}
    onDragLeave={event => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
      setOver(false)
    }}
    onDrop={event => {
      const card = readDrag(event.dataTransfer)
      setOver(false)
      if (card?.kind !== 'references' || !card.ids.length) return
      event.preventDefault()
      void run({ type: 'visibleMany', referenceIds: [...card.ids], visible: false })
    }}>
    <div className="pc-stack-toolbar">
      <label className="pc-search">
        <Search size={14} aria-hidden />
        <Input aria-label="搜索项目资料" placeholder="搜索文件或路径" value={query}
          onChange={event => { setQuery(event.target.value); setLimits({}) }} />
      </label>
    </div>
    {!view ? <div className="pc-empty"><Layers3 size={22} aria-hidden /><p>{loading ? '正在加载资料…' : '打开一个项目以查看资料'}</p></div> :
      <div className="pc-stack-groups">
        {[...grouped].map(([group, cards], index) => {
          const limit = limits[group] || pageSize
          const isOpen = Boolean(term) || (toggledGroups[group] ?? index === 0)
          return <details
            key={group}
            className="pc-stack-group"
            open={isOpen}
            onToggle={event => {
              const nextOpen = event.currentTarget.open
              setToggledGroups(prev => prev[group] === nextOpen ? prev : { ...prev, [group]: nextOpen })
            }}
          >
            <summary><span title={group}>{group}</span><span>{cards.length}</span></summary>
            {isOpen && cards.slice(0, limit).map(({ entry, placements, category }) =>
              <StackFile
                key={entry.relPath}
                entry={entry}
                placements={placements}
                category={category}
                view={view}
                stageById={indexes.stageById}
                branchById={indexes.branchById}
                stackByRefId={indexes.stackByRefId}
                stageColorById={indexes.stageColorById}
              />)}
            {isOpen && cards.length > limit && <button className="pc-text-button" type="button"
              onClick={() => setLimits(previous => ({ ...previous, [group]: limit + pageSize }))}>加载更多</button>}
          </details>
        })}
        {grouped.size === 0 && <p className="pc-empty">未找到项目文件</p>}
      </div>}
  </aside>
}

export function ProjectCanvasStatus() {
  const { saving, error, feedback, loading, refresh, retry, canRetry, view } = useProjectCanvas()
  return <div className="pc-save-status" role="status" aria-live="polite" data-error={Boolean(error) || undefined}>
    {error ? <>
      <span title={error}>{error}</span>
      <button className="pc-text-button" type="button" onClick={() => void (canRetry ? retry() : refresh())}>重试</button>
    </> : saving ? <span>正在保存…</span> : loading ? <span>正在读取项目…</span> : feedback ? <span>{feedback}</span> :
      view ? <><CheckCircle2 size={13} aria-hidden /><span>已保存</span></> : null}
  </div>
}
