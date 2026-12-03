import * as React from 'react'
import {
  FolioButton, FolioDialog, FolioDialogContent, FolioDialogDescription, FolioDialogFooter,
  FolioDialogHeader, FolioDialogTitle, Input,
} from '@folio/base-ui-kit/client'
import type {
  ProjectCanvasAsset,
  ProjectCanvasDocument,
  ProjectCanvasReference,
  ProjectCanvasStack,
} from '@folio/base-contract/project-canvas'
import { useProjectCanvas } from './context.js'
import { basename, stackTitle } from './model.js'

export type CreateFileTarget =
  | {
      readonly kind: 'reference'
      readonly reference: ProjectCanvasReference
      readonly asset: ProjectCanvasAsset
      readonly branchId: string
      readonly stageId: string | null
    }
  | {
      readonly kind: 'stack'
      readonly stack: ProjectCanvasStack
      readonly primaryAsset: ProjectCanvasAsset
      readonly branchId: string
      readonly stageId: string | null
    }

const QUICK_EXTS = ['.md', '.txt', '.psd', '.ai', '.pdf'] as const

function dirOf(relPath: string): string {
  const slash = relPath.lastIndexOf('/')
  return slash > 0 ? relPath.slice(0, slash) : ''
}

export function CreateFileDialog({
  target,
  document,
  close,
}: {
  readonly target: CreateFileTarget
  readonly document: ProjectCanvasDocument
  readonly close: () => void
}) {
  const { createFile, saving, error } = useProjectCanvas()
  const baseAsset = target.kind === 'stack' ? target.primaryAsset : target.asset
  const sourceName = target.kind === 'stack'
    ? stackTitle(document, target.stack)
    : basename(baseAsset.relPath)

  const branchStages = document.stages.filter(stage => stage.branchId === target.branchId)
  const [relDir, setRelDir] = React.useState(() => dirOf(baseAsset.relPath))
  const [fileName, setFileName] = React.useState('')
  const [mode, setMode] = React.useState<'link' | 'merge'>('link')
  const [targetStageId, setTargetStageId] = React.useState<string>(target.stageId ?? '')
  const [linkLabel, setLinkLabel] = React.useState('')
  const [openAfter, setOpenAfter] = React.useState(true)
  const [attempted, setAttempted] = React.useState(false)

  const applyExt = (ext: string) => {
    const trimmed = fileName.trim()
    if (!trimmed) {
      const stem = basename(baseAsset.relPath).replace(/\.[^.]+$/, '')
      setFileName(stem + '-衍生' + ext)
      return
    }
    const dot = trimmed.lastIndexOf('.')
    const stem = dot > 0 ? trimmed.slice(0, dot) : trimmed
    setFileName(stem + ext)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmedName = fileName.trim()
    if (!trimmedName) return
    setAttempted(true)
    const ok = await createFile({
      relDir: relDir.trim(),
      fileName: trimmedName,
      branchId: target.branchId,
      targetStageId: mode === 'merge' ? target.stageId : (targetStageId || null),
      source: {
        kind: target.kind,
        id: target.kind === 'stack' ? target.stack.id : target.reference.id,
      },
      mode,
      ...(mode === 'link' && linkLabel.trim() ? { linkLabel: linkLabel.trim() } : {}),
      openAfter,
    })
    if (ok) close()
  }

  return <FolioDialog open onOpenChange={open => { if (!open) close() }}>
    <FolioDialogContent>
      <FolioDialogHeader>
        <FolioDialogTitle>新建并关联文件</FolioDialogTitle>
        <FolioDialogDescription>来源：{sourceName}（将在项目磁盘新建真实文件并自动关联）</FolioDialogDescription>
      </FolioDialogHeader>
      <form className="pc-form" onSubmit={event => void submit(event)}>
        <label>保存目录（相对项目根路径，留空表示根目录）
          <Input value={relDir} placeholder="例如：设计/延展" onChange={event => setRelDir(event.target.value)} />
        </label>
        <label>文件名
          <Input value={fileName} required maxLength={255} placeholder="例如：易拉宝-v1.psd 或 修改说明.md"
            onChange={event => setFileName(event.target.value)} />
        </label>
        <div className="pc-quick-exts">
          <span>快捷后缀：</span>
          {QUICK_EXTS.map(ext => (
            <button key={ext} type="button" className="pc-text-button" onClick={() => applyExt(ext)}>
              {ext}
            </button>
          ))}
        </div>
        <label>关联方式
          <select className="pc-field" value={mode} onChange={event => setMode(event.target.value as 'link' | 'merge')}>
            <option value="link">新建独立卡片并建立关联线</option>
            <option value="merge">加入当前集合并设为主显示</option>
          </select>
        </label>
        {mode === 'link' && <>
          <label>放置到阶段
            <select className="pc-field" value={targetStageId} onChange={event => setTargetStageId(event.target.value)}>
              <option value="">暂存区（未分阶段）</option>
              {branchStages.map(stage => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
            </select>
          </label>
          <label>连线说明（可选）
            <Input value={linkLabel} maxLength={120} placeholder="例如：延展设计 / 修改需求"
              onChange={event => setLinkLabel(event.target.value)} />
          </label>
        </>}
        <label className="pc-form-check">
          <input type="checkbox" checked={openAfter} onChange={event => setOpenAfter(event.target.checked)} />
          创建后立即用默认程序打开
        </label>
        {attempted && error && <span className="pc-form-error" role="alert">{error}</span>}
        <FolioDialogFooter>
          <FolioButton type="submit" disabled={!fileName.trim() || saving}>
            {saving ? '正在创建…' : '创建并关联'}
          </FolioButton>
        </FolioDialogFooter>
      </form>
    </FolioDialogContent>
  </FolioDialog>
}
