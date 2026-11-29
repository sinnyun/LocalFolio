import * as React from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Columns2,
  Pencil,
  RefreshCw,
  Search,
  Star,
  X,
} from 'lucide-react'
import {
  Badge,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  Input,
  cn,
} from '@folio/base-ui-kit/client'
import type { PaneId, PaneState, TagDef } from '../types.js'

export interface FilePaneToolbarProps {
  readonly paneId: PaneId
  readonly pane: PaneState
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly canGoUp: boolean
  readonly dualPane: boolean
  readonly activeTag: TagDef | null
  readonly isCurrentFav: boolean
  /** 父组件递增该值即可让工具栏进入路径编辑态（Ctrl+L / 点击面包屑）。 */
  readonly editPathSignal: number
  onBack: () => void
  onForward: () => void
  onUp: () => void
  onRefresh: () => void
  onNavigate: (path: string) => void
  onToggleDualPane: () => void
  onCloseSecondary: () => void
  onToggleFavorite: () => void
  onManageTags: () => void
  onSearch: () => void
}

export function FilePaneToolbar({
  paneId,
  pane,
  canGoBack,
  canGoForward,
  canGoUp,
  dualPane,
  activeTag,
  isCurrentFav,
  editPathSignal,
  onBack,
  onForward,
  onUp,
  onRefresh,
  onNavigate,
  onToggleDualPane,
  onCloseSecondary,
  onToggleFavorite,
  onManageTags,
  onSearch,
}: FilePaneToolbarProps): React.ReactElement {
  const [editingPath, setEditingPath] = React.useState(false)
  const [pathDraft, setPathDraft] = React.useState(pane.path)
  const pathContainerRef = React.useRef<HTMLFormElement | null>(null)

  React.useEffect(() => {
    if (!editingPath) setPathDraft(pane.path)
  }, [pane.path, editingPath])

  React.useEffect(() => {
    if (editPathSignal <= 0) return
    setPathDraft(pane.path)
    setEditingPath(true)
  }, [editPathSignal, pane.path])

  React.useEffect(() => {
    if (!editingPath) return
    const input = pathContainerRef.current?.querySelector('input')
    input?.focus()
    input?.select()
  }, [editingPath, editPathSignal])

  const startPathEdit = (): void => {
    setPathDraft(pane.path)
    setEditingPath(true)
  }

  const submitPathEdit = (): void => {
    const trimmed = pathDraft.trim()
    setEditingPath(false)
    if (trimmed && (pane.mode !== 'directory' || trimmed !== pane.path)) {
      onNavigate(trimmed)
    }
  }

  const visibleBreadcrumbs = React.useMemo(() => {
    if (pane.breadcrumbs.length <= 5) return pane.breadcrumbs
    return [pane.breadcrumbs[0], ...pane.breadcrumbs.slice(-4)]
  }, [pane.breadcrumbs])
  const breadcrumbsCollapsed = pane.breadcrumbs.length > 5

  return (
    <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-border bg-background px-2">
      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          variant="ghost"
          size="icon-xs"
          data-lf-files-back={paneId}
          aria-label="后退"
          title="后退 (Alt+←)"
          disabled={!canGoBack}
          onClick={onBack}
        >
          <ArrowLeft size={14} />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          data-lf-files-forward={paneId}
          aria-label="前进"
          title="前进 (Alt+→)"
          disabled={!canGoForward}
          onClick={onForward}
        >
          <ArrowRight size={14} />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          data-lf-files-up={paneId}
          aria-label={pane.mode === 'tag' ? '返回目录' : '上一级'}
          title={pane.mode === 'tag' ? '返回目录' : '上一级 (Alt+↑)'}
          disabled={!canGoUp}
          onClick={onUp}
        >
          <ArrowUp size={14} />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          data-lf-files-refresh={paneId}
          aria-label="刷新"
          title="刷新"
          onClick={onRefresh}
        >
          <RefreshCw size={13} className={cn(pane.loading && 'animate-spin')} />
        </Button>
      </div>

      {/* 面包屑导航 / 标签聚合头 / 搜索头 / 可编辑输入 */}
      <div className="flex min-w-0 flex-1 items-center">
        {editingPath ? (
          <form
            ref={pathContainerRef}
            className="flex w-full items-center gap-1"
            onSubmit={event => {
              event.preventDefault()
              submitPathEdit()
            }}
          >
            <Input
              data-lf-files-path-input={paneId}
              aria-label="输入文件夹路径"
              value={pathDraft}
              onChange={event => setPathDraft(event.target.value)}
              onBlur={() => setEditingPath(false)}
              onKeyDown={event => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  setPathDraft(pane.path)
                  setEditingPath(false)
                }
              }}
              className="h-7 font-mono text-xs"
            />
          </form>
        ) : pane.mode === 'tag' ? (
          <div
            data-lf-pane-tag-header={paneId}
            className="flex h-7 min-w-0 flex-1 items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-2 text-xs"
          >
            <div className="flex min-w-0 items-center gap-2">
              {activeTag ? (
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: activeTag.color }}
                />
              ) : null}
              <span className="truncate font-semibold">
                标签聚合：{activeTag?.name ?? pane.activeTagId}
              </span>
              <Badge variant="secondary" className="px-1.5 py-0 text-[10px] tabular-nums">
                {pane.totalEntries}
              </Badge>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={onManageTags}
                className="h-6 px-1.5 text-[11px]"
              >
                管理标签
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                data-lf-files-edit-path={paneId}
                aria-label="输入目录路径"
                title="输入目录路径 (Ctrl+L)"
                onClick={startPathEdit}
              >
                <Pencil size={12} />
              </Button>
            </div>
          </div>
        ) : pane.mode === 'search' ? (
          <div
            data-lf-pane-search-header={paneId}
            className="flex h-7 min-w-0 flex-1 items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-2 text-xs"
          >
            <div className="flex min-w-0 items-center gap-2">
              <Search size={12} className="shrink-0 text-muted-foreground" />
              <span className="truncate font-semibold">搜索：{pane.searchQuery}</span>
              <Badge variant="secondary" className="px-1.5 py-0 text-[10px] tabular-nums">
                {pane.totalEntries}
              </Badge>
              <span className="hidden min-w-0 truncate font-mono text-[10px] text-muted-foreground lg:inline">
                {pane.searchRoot}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-6 px-1.5 text-[11px]"
                onClick={onSearch}
              >
                重新搜索
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-6 px-1.5 text-[11px]"
                onClick={onUp}
              >
                返回目录
              </Button>
            </div>
          </div>
        ) : (
          <div
            data-lf-files-breadcrumbs={paneId}
            onClick={event => {
              if ((event.target as HTMLElement).closest('button, a')) return
              startPathEdit()
            }}
            className="flex h-7 min-w-0 flex-1 cursor-text items-center justify-between gap-1 rounded-md border border-border bg-muted/30 px-2 hover:border-ring/50"
          >
            <div className="no-scrollbar min-w-0 flex-1 overflow-x-auto">
              <Breadcrumb>
                <BreadcrumbList className="flex-nowrap gap-1 text-xs sm:gap-1">
                  {visibleBreadcrumbs.map((crumb, idx) => {
                    const isLast = idx === visibleBreadcrumbs.length - 1
                    return (
                      <React.Fragment key={crumb.path}>
                        {idx === 1 && breadcrumbsCollapsed ? (
                          <>
                            <BreadcrumbSeparator />
                            <BreadcrumbItem>
                              <span className="px-1 text-muted-foreground">…</span>
                            </BreadcrumbItem>
                          </>
                        ) : null}
                        {idx > 0 ? <BreadcrumbSeparator /> : null}
                        <BreadcrumbItem className="shrink-0">
                          {isLast ? (
                            <BreadcrumbPage className="max-w-44 truncate font-medium">
                              {crumb.name}
                            </BreadcrumbPage>
                          ) : (
                            <BreadcrumbLink asChild>
                              <button
                                type="button"
                                data-lf-breadcrumb-item={crumb.path}
                                onClick={event => {
                                  event.stopPropagation()
                                  onNavigate(crumb.path)
                                }}
                                className="max-w-36 truncate rounded px-1 py-0.5 hover:bg-muted hover:text-foreground"
                              >
                                {crumb.name}
                              </button>
                            </BreadcrumbLink>
                          )}
                        </BreadcrumbItem>
                      </React.Fragment>
                    )
                  })}
                </BreadcrumbList>
              </Breadcrumb>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              {pane.path ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  data-lf-pane-fav-toggle={paneId}
                  aria-label={isCurrentFav ? '取消收藏当前目录' : '收藏当前目录'}
                  title={isCurrentFav ? '已收藏，点击取消收藏' : '收藏当前目录'}
                  onClick={event => {
                    event.stopPropagation()
                    onToggleFavorite()
                  }}
                >
                  <Star size={12} className={cn(isCurrentFav && 'fill-amber-400 text-amber-500')} />
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                data-lf-files-edit-path={paneId}
                aria-label="编辑路径"
                title="编辑路径 (Ctrl+L)"
                onClick={event => {
                  event.stopPropagation()
                  startPathEdit()
                }}
              >
                <Pencil size={12} />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* 双栏控制 */}
      {paneId === 'left' ? (
        <Button
          variant={dualPane ? 'secondary' : 'ghost'}
          size="sm"
          data-lf-files-dual-toggle=""
          aria-pressed={dualPane}
          title={dualPane ? '关闭双栏视图' : '开启双栏视图'}
          onClick={onToggleDualPane}
          className="h-7 shrink-0 gap-1 px-2 text-xs"
        >
          <Columns2 size={13} />
          <span className="hidden xl:inline">{dualPane ? '双栏' : '分栏'}</span>
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="icon-xs"
          data-lf-files-close-right=""
          aria-label="关闭右栏"
          title="关闭右栏"
          onClick={onCloseSecondary}
        >
          <X size={13} />
        </Button>
      )}
    </div>
  )
}
