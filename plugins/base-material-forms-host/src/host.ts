import type { Context } from '@deepseek-ai/cordis'
import { createMaterialCatalogService } from './catalog.js'
export const name = 'base-material-forms-host'
export const inject = ['folioStorage', 'folioRuntime'] as const
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.provide('folioMaterialCatalog', createMaterialCatalogService(ctx.folioStorage,
    () => ctx.folioRuntime.events.emitInvalidate('material-forms', 'catalog'))), 'shared material catalog')
}
export default {name, inject, apply}
