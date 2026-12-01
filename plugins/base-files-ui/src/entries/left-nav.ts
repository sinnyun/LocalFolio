/**
 * `left-nav` —— 文件浏览器专用的左栏：收藏夹、标签、快捷文件夹、驱动器、懒加载文件树。
 *
 * 这是两个工作区之间**唯一**的界面分叉点：进行中项目工作区不选这块，
 * 它自己的左栏是「项目下拉 + 项目树」。
 */
export { FilesSidebar } from '../components/FilesSidebar.js'
export { SidebarSection } from '../components/SidebarSection.js'
export type { SidebarSectionProps, SidebarSectionAction, SidebarSectionActionProps } from '../components/SidebarSection.js'
export { FavoritesManagerDialog } from '../components/FavoritesManagerDialog.js'
export { TagManagerDialog } from '../components/TagManagerDialog.js'
export { QuickFoldersManagerDialog } from '../components/QuickFoldersManagerDialog.js'
