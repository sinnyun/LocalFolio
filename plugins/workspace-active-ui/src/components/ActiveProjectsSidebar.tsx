import * as React from 'react'
import type { FrameViewProps } from '@folio/base-contract'
import { useFilesActions, useFilesPane } from '@folio/base-files-ui/client'
import { useActiveProjects } from '../hooks/use-active-projects.js'
import { useProjectTree } from '../hooks/use-project-tree.js'
import { ProjectSwitcher } from './ProjectSwitcher.js'
import { ProjectTree } from './ProjectTree.js'

/**
 * 进行中项目工作区的左栏：项目下拉 + 完整项目文件树。
 *
 * 两段结构是刻意的——这里没有收藏夹 / 标签 / 快捷文件夹 / 驱动器分区，那些属于
 * 文件浏览器的左栏（`@folio/base-files-ui/client` 的 `left-nav` 部件）。
 *
 * 左栏渲染在 `FilesProvider` 内部，所以可以直接拿到导航能力：切换项目时只把**左栏**
 * 导航到项目根，右栏留给「随手浏览别处」。
 */
export const ActiveProjectsSidebar = React.memo(function ActiveProjectsSidebar(
  _props: FrameViewProps,
): React.ReactElement {
  const filesActions = useFilesActions()
  const leftPane = useFilesPane('left')

  const navigateRef = React.useRef(filesActions.navigatePane)
  navigateRef.current = filesActions.navigatePane

  const {
    projects,
    loading,
    error,
    anyCheckTimedOut,
    lastSelectedPath,
    select,
    addFromPicker,
    rename,
    relink,
    remove,
  } = useActiveProjects()

  const [selectedPath, setSelectedPath] = React.useState<string | null>(null)
  const initializedRef = React.useRef(false)
  const tree = useProjectTree({ rootPath: selectedPath })
  const treeRef = React.useRef(tree)
  treeRef.current = tree

  const selected = projects.find(project => project.path === selectedPath) ?? null

  // 首次列表到位后恢复上次选中的项目；失效则退到第一个可用项目，都没有就是空状态。
  React.useEffect(() => {
    if (initializedRef.current || loading) return
    initializedRef.current = true

    const remembered =
      lastSelectedPath === null
        ? undefined
        : projects.find(project => project.path === lastSelectedPath && !project.missing)
    const fallback = projects.find(project => !project.missing)
    const candidate = remembered ?? fallback ?? null
    if (candidate === null) return

    setSelectedPath(candidate.path)
    void navigateRef.current('left', candidate.path)
  }, [lastSelectedPath, loading, projects])

  const handleSelect = React.useCallback(
    (path: string) => {
      setSelectedPath(path)
      void navigateRef.current('left', path)
      void select(path)
    },
    [select],
  )

  const handleNavigate = React.useCallback((path: string) => {
    void navigateRef.current('left', path)
  }, [])

  const handleBackToRoot = React.useCallback(() => {
    if (selectedPath === null) return
    void navigateRef.current('left', selectedPath)
  }, [selectedPath])

  const handleRelink = React.useCallback(
    (path: string) => {
      void relink(path).then(ok => {
        if (!ok) return
        // 重新链接后路径变了，本地的选中项跟着换到新路径。
        void select(null).then(() => {
          setSelectedPath(null)
          initializedRef.current = false
        })
      })
    },
    [relink, select],
  )

  const handleRemove = React.useCallback(
    (path: string) => {
      void remove(path).then(ok => {
        if (!ok) return
        setSelectedPath(previous => (previous === path ? null : previous))
        initializedRef.current = false
      })
    },
    [remove],
  )

  React.useEffect(() => {
    if (selectedPath !== null) return
    if (initializedRef.current) return
    // 移除 / 重链之后重新挑一个。
    const fallback = projects.find(project => !project.missing)
    if (fallback === undefined) return
    initializedRef.current = true
    setSelectedPath(fallback.path)
    void navigateRef.current('left', fallback.path)
  }, [projects, selectedPath])

  return (
    <div data-lf-active-sidebar="" className="flex h-full min-h-0 w-full flex-col overflow-hidden">
      <ProjectSwitcher
        projects={projects}
        selectedPath={selectedPath}
        loading={loading}
        onSelect={handleSelect}
        onAdd={() => void addFromPicker()}
        onRename={(path, displayName) => void rename(path, displayName)}
        onRelink={handleRelink}
        onRemove={handleRemove}
      />

      {error === null ? null : (
        <div className="px-2 py-1 text-[10px] text-destructive" data-lf-active-error="">
          {error}
        </div>
      )}

      <ProjectTree
        rootPath={selectedPath}
        rootLabel={selected?.displayName ?? ''}
        tree={tree}
        currentPath={leftPane.path}
        onNavigate={handleNavigate}
        onBackToRoot={handleBackToRoot}
      />

      {anyCheckTimedOut ? (
        <div className="px-2 pb-1 text-[10px] text-muted-foreground">
          部分文件夹状态未能确认（探测超时）
        </div>
      ) : null}
    </div>
  )
})

export { ActiveProjectsSidebar as default }
