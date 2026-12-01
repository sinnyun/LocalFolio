import type { Context } from '@deepseek-ai/cordis'
import type { FolioMaterialFormsService } from '@folio/base-contract/material-forms'
import { MaterialDataManager } from './components/MaterialDataManager.js'
import { MaterialForm } from './components/MaterialForm.js'
export const name = 'base-material-forms-ui'
export const inject = ['folioUi'] as const
export function createMaterialFormsService(): FolioMaterialFormsService { return {DataManager:MaterialDataManager, Form:MaterialForm} }
export function apply(ctx: Context): void {
  ctx.effect(()=>ctx.provide('folioMaterialForms',createMaterialFormsService()),'shared material forms')
}
export default {name,inject,apply}
