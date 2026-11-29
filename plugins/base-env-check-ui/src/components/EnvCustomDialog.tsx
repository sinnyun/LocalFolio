import * as React from 'react'
import { FolioButton, FolioDialog, FolioDialogContent, FolioDialogFooter, FolioDialogHeader, FolioDialogTitle, FolioInput } from '@folio/base-ui-kit/client'
import type { EnvCustomDraft } from '../env-check-state.js'

export interface EnvCustomDialogProps {
  readonly open: boolean
  readonly draft: EnvCustomDraft
  readonly saving: boolean
  readonly onDraftChange: (next: EnvCustomDraft) => void
  readonly onClose: () => void
  readonly onSubmit: (draft: EnvCustomDraft) => void
}

function Field({
  label,
  hint,
  children,
}: {
  readonly label: string
  readonly hint?: string
  readonly children: React.ReactNode
}): React.ReactElement {
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      {children}
      {hint ? <span className="text-[10px] text-muted-foreground">{hint}</span> : null}
    </label>
  )
}

export function EnvCustomDialog({
  open,
  draft,
  saving,
  onDraftChange,
  onClose,
  onSubmit,
}: EnvCustomDialogProps): React.ReactElement {
  const patch = (next: Partial<EnvCustomDraft>): void => onDraftChange({ ...draft, ...next })
  const canSubmit = draft.name.trim().length > 0 && draft.command.trim().length > 0 && !saving

  return (
    <FolioDialog open={open} onOpenChange={next => (next ? undefined : onClose())}>
      <FolioDialogContent className="w-[420px] max-w-[92vw]">
        <FolioDialogHeader>
          <FolioDialogTitle>{draft.id ? '编辑自定义检测项' : '新增自定义检测项'}</FolioDialogTitle>
        </FolioDialogHeader>

        <div className="grid gap-2.5">
          <Field label="名称">
            <FolioInput
              size="sm"
              value={draft.name}
              placeholder="例如 Bandizip"
              onChange={event => patch({ name: event.target.value })}
            />
          </Field>
          <Field label="命令或绝对路径" hint="裸命令名走 PATH 解析；也可以填 C:\\Tools\\foo.exe">
            <FolioInput
              size="sm"
              value={draft.command}
              placeholder="foo.exe 或 C:\\Tools\\foo.exe"
              onChange={event => patch({ command: event.target.value })}
            />
          </Field>
          <Field label="版本参数" hint="空格分隔；留空表示只检测文件是否存在（不会启动 GUI 程序）">
            <FolioInput
              size="sm"
              value={draft.versionArgsText}
              placeholder="--version"
              onChange={event => patch({ versionArgsText: event.target.value })}
            />
          </Field>
          <Field label="最低版本（可空）" hint="不填则不判定版本是否达标">
            <FolioInput
              size="sm"
              value={draft.minimumVersion}
              placeholder="1.2.0"
              onChange={event => patch({ minimumVersion: event.target.value })}
            />
          </Field>
          <Field label="官网 / 下载页（可空）">
            <FolioInput
              size="sm"
              value={draft.homepage}
              placeholder="https://example.com/download"
              onChange={event => patch({ homepage: event.target.value })}
            />
          </Field>
        </div>

        <FolioDialogFooter>
          <FolioButton size="sm" variant="ghost" onClick={onClose} disabled={saving}>
            取消
          </FolioButton>
          <FolioButton
            size="sm"
            variant="primary"
            disabled={!canSubmit}
            onClick={() => onSubmit(draft)}
          >
            {saving ? '保存中…' : '保存'}
          </FolioButton>
        </FolioDialogFooter>
      </FolioDialogContent>
    </FolioDialog>
  )
}
