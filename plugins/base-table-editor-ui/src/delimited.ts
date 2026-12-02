import type { EditableTable } from '@folio/base-contract'

export function parseDelimited(text: string, separator: ',' | '\t', maxRows: number): EditableTable {
  const input = text.replace(/^\uFEFF/, '')
  const records: string[][] = []
  let row: string[] = []
  let value = ''
  let quoted = false
  let closed = false

  function pushCell() {
    row.push(value)
    if (row.length > 256) throw new Error('表格最多支持 256 列。')
    value = ''
    closed = false
  }

  function pushRow() {
    const hasData = row.length > 0 || value !== '' || closed
    pushCell()
    if (hasData) records.push(row)
    if (records.length > maxRows + 1) throw new Error(`表格最多支持 ${maxRows} 行数据。`)
    row = []
  }

  for (let index = 0; index < input.length; index++) {
    const ch = input[index]
    if (quoted) {
      if (ch !== '"') value += ch
      else if (input[index + 1] === '"') {
        value += '"'
        index++
      } else {
        quoted = false
        closed = true
      }
    } else if (ch === separator) {
      pushCell()
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[index + 1] === '\n') index++
      pushRow()
    } else if (closed) {
      throw new Error('表格中引号结束后应为分隔符或换行。')
    } else if (ch === '"' && value === '') {
      quoted = true
    } else {
      value += ch
    }
  }
  if (quoted) throw new Error('表格中有未闭合的引号。')
  if (row.length || value || closed) pushRow()
  const header = records.shift()
  if (!header) throw new Error('表格为空。')
  const columnCount = records.reduce((count, cells) => Math.max(count, cells.length), header.length)
  const columns = Array.from({ length: columnCount }, (_, index) => ({
    id: crypto.randomUUID(),
    label: header[index]?.trim() || `列 ${index + 1}`,
  }))
  return {
    columns,
    rows: records.map(cells => ({
      id: crypto.randomUUID(),
      selected: true,
      cells: Object.fromEntries(columns.map((column, index) => [column.id, cells[index] ?? ''])),
    })),
  }
}

