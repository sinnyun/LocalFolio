import * as React from 'react'
import {
  FolioButton, FolioDialog, FolioDialogContent, FolioDialogDescription, FolioDialogFooter,
  FolioDialogHeader, FolioDialogTitle, Input,
} from '@folio/base-ui-kit/client'
import { rpcCall } from '@folio/base-contract/rpc'
import type { ProjectCanvasCommand, ProjectCanvasStage } from '@folio/base-contract/project-canvas'
import { useProjectCanvas } from './context.js'

const statusName = { pending: '未开始', active: '进行中', done: '已完成' } as const

export function StageDialog({ mode, stage, branchId, close }: {
  readonly mode: 'edit' | 'add' | 'fork'
  readonly stage?: ProjectCanvasStage
  readonly branchId: string
  readonly close: () => void
}) {
  const { run, saving, view, error } = useProjectCanvas()
  const [name, setName] = React.useState(mode === 'edit' ? stage?.name ?? '' : '')
  const [note, setNote] = React.useState(stage?.note ?? '')
  const [status, setStatus] = React.useState<ProjectCanvasStage['status']>(stage?.status ?? 'pending')
  const [start, setStart] = React.useState('')
  const [templateStageId, setTemplateStageId] = React.useState(stage?.id ?? '')
  const [copyRemaining, setCopyRemaining] = React.useState(true)
  const [attempted, setAttempted] = React.useState(false)
  const title = mode === 'edit' ? '编辑阶段' : mode === 'fork' ? '新建版本分支' : '添加阶段'

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    setAttempted(true)
    let command: ProjectCanvasCommand
    if (mode === 'edit' && stage) command = { type: 'updateStage', stageId: stage.id, name: trimmed, note: note.trim(), status }
    else if (mode === 'fork' && stage) command = {
      type: 'fork', sourceStageId: stage.id, name: trimmed, startStageName: start.trim() || undefined,
      templateStageId: templateStageId || undefined, copyRemaining,
    }
    else command = { type: 'addStage', branchId, name: trimmed, afterStageId: stage?.id }
    if (await run(command)) close()
  }

  return <FolioDialog open onOpenChange={open => { if (!open) close() }}>
    <FolioDialogContent>
      <FolioDialogHeader>
        <FolioDialogTitle>{title}</FolioDialogTitle>
        <FolioDialogDescription>{mode === 'fork' ? '派生来源：' + (stage?.name ?? '') :
          mode === 'add' ? (stage ? '插入到「' + stage.name + '」之后' : '在当前泳道末尾加入阶段') :
          '更新阶段名称、状态和当前任务'}</FolioDialogDescription>
      </FolioDialogHeader>
      <form className="pc-form" onSubmit={event => void submit(event)}>
        <label>{mode === 'fork' ? '分支名称' : '阶段名称'}
          <Input value={name} required maxLength={120} onChange={event => setName(event.target.value)} />
        </label>
        {mode === 'edit' && <>
          <label>阶段状态
            <select className="pc-field" value={status} onChange={event => setStatus(event.target.value as ProjectCanvasStage['status'])}>
              {Object.entries(statusName).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>当前任务
            <textarea className="pc-field" rows={4} value={note} maxLength={2000}
              onChange={event => setNote(event.target.value)} />
          </label>
        </>}
        {mode === 'fork' && <>
          <label>从流程中的哪个阶段开始
            <select className="pc-field" value={templateStageId} onChange={event => setTemplateStageId(event.target.value)}>
              {view?.document.stages.filter(item => item.branchId === branchId).map(item =>
                <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label>起始阶段的新名称
            <Input value={start} maxLength={120} placeholder="沿用原阶段名称" onChange={event => setStart(event.target.value)} />
          </label>
          <label className="pc-form-check"><input type="checkbox" checked={copyRemaining}
            onChange={event => setCopyRemaining(event.target.checked)} /> 沿用来源分支的后续阶段</label>
        </>}
        {attempted && error && <span className="pc-form-error" role="alert">{error}</span>}
        <FolioDialogFooter>
          <FolioButton type="submit" disabled={!name.trim() || saving}>{mode === 'edit' ? '保存' : '创建'}</FolioButton>
        </FolioDialogFooter>
      </form>
    </FolioDialogContent>
  </FolioDialog>
}

export function DeleteStageDialog({
  stage,
  itemCount,
  close,
}: {
  readonly stage: ProjectCanvasStage
  readonly itemCount: number
  readonly close: () => void
}) {
  const { run, saving, error } = useProjectCanvas()
  const [attempted, setAttempted] = React.useState(false)
  return <FolioDialog open onOpenChange={open => { if (!open && !saving) close() }}>
    <FolioDialogContent>
      <FolioDialogHeader>
        <FolioDialogTitle>删除阶段「{stage.name}」</FolioDialogTitle>
        <FolioDialogDescription>
          {itemCount > 0
            ? `该阶段内的 ${itemCount} 项文件与集合不会丢失，将自动移回当前泳道左侧「暂存区」。`
            : '确认删除该空阶段吗？如果有从该阶段派生的版本分支，将自动改挂到相邻阶段。'}
        </FolioDialogDescription>
      </FolioDialogHeader>
      {attempted && error && <span className="pc-form-error" role="alert">{error}</span>}
      <FolioDialogFooter>
        <FolioButton variant="outline" disabled={saving} onClick={close}>取消</FolioButton>
        <FolioButton disabled={saving} onClick={async () => {
          setAttempted(true)
          if (await run({ type: 'removeStage', stageId: stage.id })) close()
        }}>{saving ? '正在删除…' : '确认删除'}</FolioButton>
      </FolioDialogFooter>
    </FolioDialogContent>
  </FolioDialog>
}

interface Library {
  readonly id: string
  readonly rootPath: string
  readonly name: string
}

interface LibrariesView {
  readonly libraries: readonly Library[]
  readonly projects: readonly { readonly path: string; readonly libraryId: string }[]
}

export function ArchiveDialog({ close }: { readonly close: () => void }) {
  const { view, rootPath, queueArchive, error: queueError } = useProjectCanvas()
  const [libraries, setLibraries] = React.useState<readonly Library[]>([])
  const [selected, setSelected] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [loaded, setLoaded] = React.useState(false)
  const [attempted, setAttempted] = React.useState(false)

  React.useEffect(() => {
    if (view?.archived) return
    const controller = new AbortController()
    void rpcCall<LibrariesView>('projects.libraries.list', {}, { signal: controller.signal })
      .then(result => {
        const normalizePath = (value: string) => value.replaceAll('\\', '/').replace(/\/$/, '').toLowerCase()
        const path = normalizePath(rootPath)
        const parentPath = path.slice(0, path.lastIndexOf('/'))
        const registered = result.projects.find(project => normalizePath(project.path) === path)
        const choices = result.libraries.filter(library =>
          library.id === registered?.libraryId || normalizePath(library.rootPath) === parentPath)
        setLibraries(choices)
        if (registered) setSelected(registered.libraryId)
        else if (choices.length === 1) setSelected(choices[0]!.id)
      })
      .catch(() => { if (!controller.signal.aborted) setError('无法加载项目库') })
      .finally(() => { if (!controller.signal.aborted) setLoaded(true) })
    return () => controller.abort()
  }, [rootPath, view?.archived])

  return <FolioDialog open onOpenChange={open => { if (!open && !busy) close() }}>
    <FolioDialogContent>
      <FolioDialogHeader>
        <FolioDialogTitle>{view?.archived ? '增量追加归档' : '加入项目库并打包'}</FolioDialogTitle>
        <FolioDialogDescription>打包后保留源文件，继续复用已有清单和缩略图。</FolioDialogDescription>
      </FolioDialogHeader>
      {!view?.archived && <label className="pc-form">选择包含当前项目目录的项目库
        {loaded && !libraries.length ? <span role="status">{error || '未找到包含此项目目录的项目库，可先在项目库中登记上级目录。'}</span> :
          <select className="pc-field" value={selected} disabled={busy || !loaded} onChange={event => setSelected(event.target.value)}>
            <option value="">{loaded ? '选择项目库' : '正在加载项目库…'}</option>
            {libraries.map(library => <option key={library.id} value={library.id}>{library.name}</option>)}
          </select>}
      </label>}
      {attempted && queueError && <span className="pc-form-error" role="alert">{queueError}</span>}
      <FolioDialogFooter>
        <FolioButton disabled={busy || (!view?.archived && !selected)} onClick={async () => {
          setAttempted(true)
          setBusy(true)
          if (await queueArchive(selected || undefined)) close()
          else setBusy(false)
        }}>{busy ? '正在提交…' : '提交到归档队列'}</FolioButton>
      </FolioDialogFooter>
    </FolioDialogContent>
  </FolioDialog>
}
