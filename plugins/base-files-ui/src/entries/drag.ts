/**
 * `drag` —— 拖出到系统、拖拽载荷预热与跨工作区 `materialize`。
 *
 * 注意：拖拽会话由 `useFileEntryInteractions` 在卡片层建立，载荷交给
 * `useFolioFileDrag`（`@folio/base-ui-kit/client`）管理；边界情况下的实体路径由
 * `files.project.materialize` 兜底。没有独立模块。
 */
export { useFileEntryInteractions } from '../components/FileEntryRow.js'
export type { FileEntryInteractions, FileEntryInteractionsOptions } from '../components/FileEntryRow.js'
