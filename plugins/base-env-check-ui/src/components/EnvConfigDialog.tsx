import * as React from 'react'
import {
  FolioButton,
  FolioDialog,
  FolioDialogContent,
  FolioDialogDescription,
  FolioDialogFooter,
  FolioDialogHeader,
  FolioDialogTitle,
  FolioInput,
} from '@folio/base-ui-kit/client'
import type { EnvConfigField } from '@folio/base-contract'

export interface EnvConfigDialogProps {
  readonly open: boolean
  readonly itemName: string
  readonly fields: readonly EnvConfigField[]
  readonly values: Readonly<Record<string, string>>
  readonly saving: boolean
  readonly onChange: (fieldId: string, value: string) => void
  readonly onClose: () => void
  readonly onSubmit: () => void
}

/**
 * 依赖软件的通用配置表单。
 *
 * 字段完全由依赖插件给出（`EnvItemConfig.fields`），面板不认识任何具体软件；
 * 新增一个可配置项只需要在 catalog 里描述字段，不必改这里。
 */
export function EnvConfigDialog({
  open,
  itemName,
  fields,
  values,
  saving,
  onChange,
  onClose,
  onSubmit,
}: EnvConfigDialogProps): React.ReactElement {
  return (
    <FolioDialog open={open} onOpenChange={next => (next ? undefined : onClose())}>
      <FolioDialogContent className="w-[460px] max-w-[92vw]">
        <FolioDialogHeader>
          <FolioDialogTitle>{itemName} 配置</FolioDialogTitle>
          <FolioDialogDescription>
            这些字段由拥有该软件的插件保存；留空表示回到自动探测。
          </FolioDialogDescription>
        </FolioDialogHeader>

        <div className="grid gap-2.5">
          {fields.map(field => (
            <label key={field.id} className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">{field.label}</span>
              {field.kind === 'select' ? (
                <select
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                  value={values[field.id] ?? field.value ?? ''}
                  onChange={event => onChange(field.id, event.target.value)}
                >
                  {(field.options ?? []).map(option => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : (
                <FolioInput
                  size="sm"
                  value={values[field.id] ?? ''}
                  placeholder={field.placeholder ?? ''}
                  spellCheck={false}
                  onChange={event => onChange(field.id, event.target.value)}
                />
              )}
              {field.hint ? (
                <span className="text-[10px] text-muted-foreground">{field.hint}</span>
              ) : null}
            </label>
          ))}
        </div>

        <FolioDialogFooter>
          <FolioButton size="sm" variant="ghost" onClick={onClose} disabled={saving}>
            取消
          </FolioButton>
          <FolioButton size="sm" variant="primary" disabled={saving} onClick={onSubmit}>
            {saving ? '保存中…' : '保存'}
          </FolioButton>
        </FolioDialogFooter>
      </FolioDialogContent>
    </FolioDialog>
  )
}
