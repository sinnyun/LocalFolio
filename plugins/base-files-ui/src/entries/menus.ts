/**
 * `menus` —— 右键菜单解析（条目菜单与空白处窗格菜单）与窗口级同步层。
 *
 * 注意：菜单目前由 `useFilesSync` 在挂载期向 `ctx.folioInteractions` 注册，没有独立的
 * 槽位。外来扩展的菜单项走 `ctx.folioFiles.registerExtension().getFileContextMenuActions`。
 */
export { useFilesSync } from '../hooks/use-files-sync.js'
