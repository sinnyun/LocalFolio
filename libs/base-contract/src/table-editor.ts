import type { ComponentType } from 'react'

export interface EditableTable {
  columns: Array<{ id: string; label: string }>
  rows: Array<{ id: string; selected: boolean; cells: Record<string, string> }>
}

export interface TableEditorProps {
  value: EditableTable
  onChange(value: EditableTable): void
  disabled?: boolean
  focusedRowId?: string
  onFocusedRowHandled?(): void
  maxRows?: number
  cellErrors?: Readonly<Record<string, Readonly<Record<string, string>>>>
}

export interface FolioTableEditorService {
  Editor: ComponentType<TableEditorProps>
}

