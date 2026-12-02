import * as React from 'react'
import type { EditableTable, FolioTableEditorService, TaskSnapshot } from '@folio/base-contract'
import { rpcCall } from '@folio/base-contract/rpc'
import { Button, Input } from '@folio/base-ui-kit/client'
import type { StyleGroupSummary } from '../types.js'
import { BatchPreview, type BatchLayoutPreview } from './BatchPreview.js'

const normalize = (value: string) => value.trim().replace(/^\$/, '').toLowerCase()
const initialLayout = { columns: 3, gapX: 5, gapY: 5, margin: 5 }
const settings = [
  ['columns', '每行组数'],
  ['gapX', '横向间隙（mm）'],
  ['gapY', '纵向间隙（mm）'],
  ['margin', '页边距（mm）'],
] as const

export function BatchTemplateView({ style, defaults, editor, canGenerate }: {
  style: StyleGroupSummary
  defaults: Record<string, string | null>
  editor: FolioTableEditorService
  canGenerate: boolean
}) {
  const [table, setTable] = React.useState<EditableTable>({ columns: [], rows: [] })
  const [overrides, setOverrides] = React.useState<Record<string, string>>({})
  const [layout, setLayout] = React.useState(initialLayout)
  const [preview, setPreview] = React.useState<{ key: string; result: BatchLayoutPreview } | null>(null)
  const [focusedRowId, setFocusedRowId] = React.useState<string>()
  const [previewError, setPreviewError] = React.useState('')
  const [previewAttempt, setPreviewAttempt] = React.useState(0)
  const [result, setResult] = React.useState('')
  const [error, setError] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)
  const selected = React.useMemo(() => table.rows.flatMap((row, index) => row.selected ? [{ row, number: index + 1 }] : []), [table.rows])
  const rowNumbers = React.useMemo(() => selected.map(item => item.number), [selected])
  const validLayout = settings.every(([key]) =>
    Number.isFinite(layout[key]) && layout[key] >= (key === 'columns' ? 1 : 0) &&
    layout[key] <= (key === 'columns' ? 5000 : 10000)) && Number.isInteger(layout.columns)
  const count = selected.length
  const key = JSON.stringify([style.id, layout, count, previewAttempt])
  const currentPreview = preview?.key === key ? preview.result : null

  const selectedColumn = (variable: StyleGroupSummary['variables'][number]) => {
    const override = overrides[variable.key]
    if (override === '') return ''
    if (table.columns.some(column => column.id === override)) return override
    const matches = table.columns.filter(column => {
      const label = normalize(column.label)
      return label === normalize(variable.label) || label === normalize(variable.key)
    })
    return matches.length === 1 ? matches[0].id : ''
  }

  React.useEffect(() => {
    setPreviewError('')
    if (!count || !validLayout) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void rpcCall<BatchLayoutPreview>('tracedraw.batch.preview', { styleId: style.id, layout, count }, { signal: controller.signal })
        .then(value => { if (!controller.signal.aborted) setPreview({ key, result: value }) })
        .catch(cause => {
          if (!controller.signal.aborted) {
            setPreview(null)
            setPreviewError(cause instanceof Error ? cause.message : String(cause))
          }
        })
    }, 160)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [count, key, layout, style.id, validLayout])

  async function submit(): Promise<void> {
    if (!currentPreview || submitting) return
    setError('')
    setResult('')
    setSubmitting(true)
    const mappings = style.variables.map(variable => [variable.key, selectedColumn(variable)] as const)
    try {
      const records = selected.map(({ row, number }) => ({
        rowNumber: number,
        values: Object.fromEntries(mappings.map(([field, column]) => [
          field, defaults[field] === null ? null : column ? row.cells[column] ?? '' : defaults[field] ?? '',
        ])),
      }))
      await rpcCall<TaskSnapshot>('tracedraw.batch.generate', {
        styleId: style.id, layout, revision: currentPreview.revision, records,
      }, { idempotencyKey: crypto.randomUUID() })
      setResult(`已提交 ${count} 组的单页拼版任务。可在任务监控查看进度。`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-4">
      <editor.Editor value={table} onChange={setTable} disabled={submitting} focusedRowId={focusedRowId}
        onFocusedRowHandled={() => setFocusedRowId(undefined)} />
      {table.columns.length > 0 && style.variables.length > 0 && (
        <fieldset className="flex flex-wrap gap-3 rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">表格列映射</legend>
          {style.variables.map(variable => (
            <label key={variable.key} className="grid gap-1 text-xs">
              {variable.label}
              <select className="h-9 rounded-md border bg-background px-2 text-sm"
                disabled={submitting || defaults[variable.key] === null}
                value={defaults[variable.key] === null ? '' : selectedColumn(variable)}
                onChange={event => setOverrides(previous => ({ ...previous, [variable.key]: event.target.value }))}
              >
                <option value="">{defaults[variable.key] === null ? '隐藏' : '使用填写值或模板默认值'}</option>
                {table.columns.map(column => <option key={column.id} value={column.id}>{column.label}</option>)}
              </select>
            </label>
          ))}
        </fieldset>
      )}
      <fieldset className="flex flex-wrap gap-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">单页排版</legend>
        {settings.map(([field, label]) => (
          <label key={field} className="grid gap-1 text-xs">
            {label}
            <Input className="w-28" type="number" min={field === 'columns' ? 1 : 0}
              max={field === 'columns' ? 5000 : 10000} step={field === 'columns' ? 1 : 'any'}
              disabled={submitting} value={Number.isNaN(layout[field]) ? '' : layout[field]}
              onChange={event => {
                const number = event.currentTarget.valueAsNumber
                setLayout(previous => ({ ...previous, [field]: number }))
              }}
            />
          </label>
        ))}
      </fieldset>
      {!validLayout && <p role="alert" className="text-sm text-destructive">请输入有效的每行组数、间隙和页边距。</p>}
      {previewError && <p role="alert" className="text-sm text-destructive">{previewError}</p>}
      {currentPreview && (
        <BatchPreview layout={currentPreview} rowNumbers={rowNumbers} onSelect={index => setFocusedRowId(selected[index].row.id)} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" disabled={!validLayout || !count || submitting}
          onClick={() => setPreviewAttempt(value => value + 1)}>刷新排版预览</Button>
        <Button type="button" disabled={!canGenerate || !currentPreview || submitting} onClick={() => void submit()}>
          {submitting ? '正在提交…' : '生成单页图稿'}
        </Button>
        {!canGenerate && <span className="text-xs text-muted-foreground">连接 TraceDraw 后可生成图稿。</span>}
        {result && <span role="status" className="text-sm text-primary">{result}</span>}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  )
}

