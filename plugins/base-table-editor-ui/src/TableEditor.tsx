import * as React from 'react'
import type { EditableTable, TableEditorProps } from '@folio/base-contract'
import { Button, Input } from '@folio/base-ui-kit/client'
import { parseDelimited } from './delimited.js'

const pageSize = 25

export function TableEditor({ value, onChange, disabled, focusedRowId, onFocusedRowHandled, maxRows = 5000, cellErrors }: TableEditorProps) {
  const [error, setError] = React.useState('')
  const [pageIndex, setPageIndex] = React.useState(0)
  const [loading, setLoading] = React.useState(false)
  const fileInput = React.useRef<HTMLInputElement>(null)
  const pages = Math.max(1, Math.ceil(value.rows.length / pageSize))
  const page = Math.min(pageIndex, pages - 1)
  const start = page * pageSize
  const blocked = disabled || loading
  const rowSelector = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (!focusedRowId) return
    const rowIndex = value.rows.findIndex(row => row.id === focusedRowId)
    if (rowIndex < 0) return
    const targetPage = Math.floor(rowIndex / pageSize)
    if (page !== targetPage) setPageIndex(targetPage)
    else {
      rowSelector.current?.focus()
      onFocusedRowHandled?.()
    }
  }, [focusedRowId, onFocusedRowHandled, page, value.rows])

  function importText(text: string, separator: ',' | '\t'): void {
    setError('')
    try {
      const next = parseDelimited(text, separator, maxRows)
      onChange(next)
      setPageIndex(0)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  async function importFile(file: File): Promise<void> {
    setLoading(true)
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('CSV 文件大小不能超过 8 MB。')
      const data = await file.arrayBuffer()
      let text: string
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(data)
      } catch {
        text = new TextDecoder('gb18030', { fatal: true }).decode(data)
      }
      importText(text, ',')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }

  function setRow(rowId: string, update: Partial<EditableTable['rows'][number]>): void {
    onChange({ ...value, rows: value.rows.map(row => row.id === rowId ? { ...row, ...update } : row) })
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="粘贴表格"
          placeholder="从 Excel 粘贴，首行为列名"
          readOnly
          disabled={blocked}
          className="min-w-40 flex-1"
          onPaste={event => {
            event.preventDefault()
            const text = event.clipboardData.getData('text/plain')
            importText(text, text.includes('\t') ? '\t' : ',')
          }}
        />
        <input
          ref={fileInput}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void importFile(file)
          }}
        />
        <Button type="button" variant="outline" size="sm" disabled={blocked} onClick={() => fileInput.current?.click()}>
          {loading ? '读取中…' : '导入 CSV'}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={blocked || value.columns.length >= 256} onClick={() =>
          onChange({ ...value, columns: [...value.columns, { id: crypto.randomUUID(), label: `列 ${value.columns.length + 1}` }] })
        }>添加列</Button>
        <Button type="button" variant="outline" size="sm" disabled={blocked || !value.columns.length || value.rows.length >= maxRows} onClick={() => {
          onChange({ ...value, rows: [...value.rows, { id: crypto.randomUUID(), selected: true, cells: {} }] })
          setPageIndex(Math.floor(value.rows.length / pageSize))
        }}>添加行</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {value.columns.length > 0 && (
        <div className="overflow-auto rounded-lg border">
          <table className="w-full text-sm" aria-label="可编辑数据表">
            <thead className="bg-muted">
              <tr>
                <th className="p-2">
                  <input type="checkbox" aria-label="选择全部行" disabled={blocked || !value.rows.length}
                    checked={value.rows.length > 0 && value.rows.every(row => row.selected)}
                    onChange={event => {
                      const selected = event.currentTarget.checked
                      onChange({ ...value, rows: value.rows.map(row => ({ ...row, selected })) })
                    }}
                  />
                </th>
                {value.columns.map((column, index) => (
                  <th key={column.id} className="min-w-32 p-1">
                    <div className="flex items-center gap-1">
                      <Input aria-label={`列 ${index + 1} 的名称`} value={column.label} disabled={blocked}
                        onChange={event => {
                          const label = event.currentTarget.value
                          onChange({ ...value, columns: value.columns.map(item => item.id === column.id ? { ...item, label } : item) })
                        }}
                      />
                      <Button type="button" variant="ghost" size="sm" aria-label={`删除列 ${column.label}`} disabled={blocked}
                        onClick={() => onChange({
                          columns: value.columns.filter(item => item.id !== column.id),
                          rows: value.rows.map(row => {
                            const cells = { ...row.cells }
                            delete cells[column.id]
                            return { ...row, cells }
                          }),
                        })}
                      >×</Button>
                    </div>
                  </th>
                ))}
                <th scope="col" className="p-2">操作</th>
              </tr>
            </thead>
            <tbody>
              {value.rows.slice(start, start + pageSize).map((row, index) => (
                <tr key={row.id} className="border-t">
                  <td className="whitespace-nowrap p-2">
                    <label className="flex items-center gap-2">
                      <input ref={row.id === focusedRowId ? rowSelector : undefined} type="checkbox" aria-label={`选择第 ${start + index + 1} 行`} checked={row.selected} disabled={blocked}
                        onChange={event => setRow(row.id, { selected: event.currentTarget.checked })}
                      />
                      {start + index + 1}
                    </label>
                  </td>
                  {value.columns.map(column => {
                    const cellError = cellErrors?.[row.id]?.[column.id]
                    return (
                      <td key={column.id} className="p-1">
                        <textarea rows={1} className="block min-h-9 w-full rounded-md border border-input bg-background px-2 py-1 text-sm"
                          aria-label={`第 ${start + index + 1} 行 ${column.label}`} value={row.cells[column.id] ?? ''} disabled={blocked}
                          aria-invalid={Boolean(cellError)} title={cellError}
                          onChange={event => setRow(row.id, { cells: { ...row.cells, [column.id]: event.currentTarget.value } })}
                        />
                        {cellError && <small className="text-destructive">{cellError}</small>}
                      </td>
                    )
                  })}
                  <td className="p-1">
                    <Button type="button" variant="ghost" size="sm" disabled={blocked} aria-label={`删除第 ${start + index + 1} 行`}
                      onClick={() => onChange({ ...value, rows: value.rows.filter(item => item.id !== row.id) })}
                    >删除</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>已选 {value.rows.filter(row => row.selected).length} / {value.rows.length} 行</span>
        {pages > 1 && (
          <>
            <Button type="button" variant="ghost" size="sm" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>上一屏</Button>
            <span>{page + 1} / {pages}</span>
            <Button type="button" variant="ghost" size="sm" disabled={page === pages - 1} onClick={() => setPageIndex(page + 1)}>下一屏</Button>
          </>
        )}
      </div>
    </div>
  )
}

