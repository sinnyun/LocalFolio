import type { Context } from '@deepseek-ai/cordis'
import { TableEditor } from './TableEditor.js'

export const name = 'base-table-editor-ui'
export const inject = ['folioUi'] as const

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.provide('folioTableEditor', { Editor: TableEditor }), 'shared table editor')
}

export default { name, inject, apply }

