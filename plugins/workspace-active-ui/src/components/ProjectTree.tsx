import * as React from 'react'
import { FolioButton, cn } from '@folio/base-ui-kit/client'
import {
  ChevronDown,
  ChevronRight,
  CornerUpLeft,
  Folder,
  Loader2,
  TriangleAlert,
} from 'lucide-react'
import { TREE_MAX_RENDERED_NODES } from '../limits.js'
import type { ProjectTreeApi } from '../hooks/use-project-tree.js'

export interface ProjectTreeProps {
  readonly rootPath: string | null
  readonly rootLabel: string
  readonly tree: ProjectTreeApi
  /** 中区当前所在目录，用于高亮。 */
  readonly currentPath: string | null
  readonly onNavigate: (path: string) => void
  readonly onBackToRoot: () => void
}

function isInside(rootPath: string, targetPath: string): boolean {
  const root = rootPath.replace(/[\\/]+$/, '').toLowerCase()
  const target = targetPath.replace(/[\\/]+$/, '').toLowerCase()
  return target === root || target.startsWith(`${root}\\`) || target.startsWith(`${root}/`)
}

interface RowProps {
  readonly path: string
  readonly name: string
  readonly depth: number
  readonly hasSubdirs: boolean
  readonly tree: ProjectTreeApi
  readonly currentPath: string | null
  readonly onNavigate: (path: string) => void
  readonly budget: { remaining: number }
}

function TreeRow({
  path,
  name,
  depth,
  hasSubdirs,
  tree,
  currentPath,
  onNavigate,
  budget,
}: RowProps): React.ReactElement | null {
  if (budget.remaining <= 0) return null
  budget.remaining -= 1

  const expanded = tree.expanded.has(path)
  const loading = tree.loading.has(path)
  const failure = tree.failures.get(path)
  const active = currentPath !== null && currentPath.replace(/[\\/]+$/, '') === path.replace(/[\\/]+$/, '')
  const children = expanded ? (tree.children.get(path) ?? null) : null

  return (
    <div data-lf-active-tree-node={path}>
      <div
        className={cn(
          'group flex items-center gap-1 rounded-sm pr-1 hover:bg-accent/60',
          active && 'bg-primary/10 text-primary',
        )}
        style={{ paddingLeft: depth * 12 + 2 }}
      >
        {hasSubdirs ? (
          <button
            type="button"
            aria-label={expanded ? `折叠 ${name}` : `展开 ${name}`}
            aria-expanded={expanded}
            data-lf-active-tree-toggle={path}
            className="flex size-4 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
            onClick={event => {
              event.stopPropagation()
              tree.toggle(path)
            }}
          >
            {loading ? (
              <Loader2 size={11} className="animate-spin" aria-hidden="true" />
            ) : expanded ? (
              <ChevronDown size={12} aria-hidden="true" />
            ) : (
              <ChevronRight size={12} aria-hidden="true" />
            )}
          </button>
        ) : (
          <span className="size-4 shrink-0" aria-hidden="true" />
        )}

        <button
          type="button"
          data-lf-active-tree-open={path}
          className="flex min-w-0 flex-1 items-center gap-1 py-0.5 text-left text-xs"
          title={path}
          onClick={() => onNavigate(path)}
        >
          <Folder size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{name}</span>
        </button>

        {failure ? (
          <TriangleAlert
            size={11}
            aria-label={failure === 'timeout' ? '展开超时' : '展开失败'}
            className="shrink-0 text-amber-500"
          />
        ) : null}
      </div>

      {children === null
        ? null
        : children.map(child => (
            <TreeRow
              key={child.path}
              path={child.path}
              name={child.name}
              depth={depth + 1}
              hasSubdirs={child.hasSubdirs}
              tree={tree}
              currentPath={currentPath}
              onNavigate={onNavigate}
              budget={budget}
            />
          ))}
    </div>
  )
}

/**
 * 项目文件树：树根钉住当前项目。
 *
 * 中区可以自由导航到项目外——那时树不动，只在顶部出一条「回到 <项目名>」的提示条。
 * 这是刻意的：树是「项目内的稳定坐标系」，跟着中区跑会让整棵树重排。
 */
export function ProjectTree({
  rootPath,
  rootLabel,
  tree,
  currentPath,
  onNavigate,
  onBackToRoot,
}: ProjectTreeProps): React.ReactElement {
  const outside = rootPath !== null && currentPath !== null && !isInside(rootPath, currentPath)
  const budget = React.useRef({ remaining: TREE_MAX_RENDERED_NODES })
  budget.current = { remaining: TREE_MAX_RENDERED_NODES }

  const rootChildren = rootPath === null ? undefined : tree.children.get(rootPath)

  return (
    <div data-lf-active-tree="" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 px-2 py-1">
        <span className="min-w-0 flex-1 truncate text-[10px] font-medium tracking-wide text-muted-foreground">
          {rootLabel === '' ? '文件树' : rootLabel}
        </span>
        {tree.expandingAll ? (
          <>
            <span className="text-[10px] text-muted-foreground">{tree.expandProgress}</span>
            <FolioButton
              type="button"
              variant="ghost"
              size="icon"
              aria-label="取消展开"
              title="取消展开"
              onClick={tree.cancelExpandAll}
            >
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
            </FolioButton>
          </>
        ) : (
          <FolioButton
            type="button"
            variant="ghost"
            size="icon"
            aria-label="全部展开"
            title="全部展开（超过上限会停下并提示）"
            data-lf-active-expand-all=""
            disabled={rootPath === null}
            onClick={tree.expandAll}
          >
            <ChevronDown size={13} />
          </FolioButton>
        )}
      </div>

      {tree.expandNotice ? (
        <div className="px-2 pb-1 text-[10px] text-amber-600 dark:text-amber-400">
          {tree.expandNotice}
        </div>
      ) : null}

      {outside ? (
        <button
          type="button"
          data-lf-active-outside-notice=""
          className="mx-2 mb-1 flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-1 text-left text-[10px] text-amber-700 dark:text-amber-300"
          onClick={onBackToRoot}
        >
          <CornerUpLeft size={11} aria-hidden="true" className="shrink-0" />
          <span className="min-w-0 flex-1 truncate">当前位置在项目外 · 回到 {rootLabel}</span>
        </button>
      ) : null}

      <div className="min-h-0 flex-1 overflow-auto px-1 pb-2" data-lf-active-tree-scroll="">
        {rootPath === null ? (
          <div className="px-2 py-3 text-xs text-muted-foreground">
            先在上方选择一个进行中项目。
          </div>
        ) : rootChildren === undefined ? (
          <div className="flex items-center gap-1.5 px-2 py-3 text-xs text-muted-foreground">
            <Loader2 size={12} className="animate-spin" aria-hidden="true" />
            正在读取项目文件夹…
          </div>
        ) : rootChildren.length === 0 ? (
          <div className="px-2 py-3 text-xs text-muted-foreground">这个项目里还没有子文件夹。</div>
        ) : (
          rootChildren.map(child => (
            <TreeRow
              key={child.path}
              path={child.path}
              name={child.name}
              depth={0}
              hasSubdirs={child.hasSubdirs}
              tree={tree}
              currentPath={currentPath}
              onNavigate={onNavigate}
              budget={budget.current}
            />
          ))
        )}

        {tree.truncated ? (
          <div className="px-2 py-2 text-[10px] text-muted-foreground">
            节点太多，只渲染了前 {TREE_MAX_RENDERED_NODES} 个，请折叠一些分组。
          </div>
        ) : null}
      </div>
    </div>
  )
}
