/**
 * `search` —— 递归搜索。
 *
 * 注意：递归搜索目前并在导航模型里（`useFilesNavigation` 的 `mode: 'search'`），
 * 没有独立模块。这个入口先按导航模型导出，等
 * `.scratch/active-projects/issues/04-internal-decoupling.md` 把导航 hook 拆成
 * `use-directory-loader` / `use-tag-view` / `use-search-view` / `use-tree` 之后，
 * 这里会换成 `useSearchView`。
 */
export { useFilesNavigation } from '../hooks/use-files-navigation.js'
export type { FilesNavigation, LoadDirectoryOptions, LoadTagViewOptions } from '../hooks/use-files-navigation.js'
