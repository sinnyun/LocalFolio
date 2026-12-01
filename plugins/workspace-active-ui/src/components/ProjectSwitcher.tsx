import * as React from 'react'
import {
  FolioButton,
  FolioDialog,
  FolioDialogContent,
  FolioDialogDescription,
  FolioDialogFooter,
  FolioDialogHeader,
  FolioDialogTitle,
  FolioDropdownMenu,
  FolioDropdownMenuContent,
  FolioDropdownMenuItem,
  FolioDropdownMenuLabel,
  FolioDropdownMenuSeparator,
  FolioDropdownMenuTrigger,
  FolioInput,
  cn,
} from '@folio/base-ui-kit/client'
import {
  ChevronDown,
  Ellipsis,
  FolderPlus,
  FolderSync,
  Pencil,
  TriangleAlert,
  Trash2,
} from 'lucide-react'
import type { ActiveProjectView } from '../types.js'

export interface ProjectSwitcherProps {
  readonly projects: readonly ActiveProjectView[]
  readonly selectedPath: string | null
  readonly loading: boolean
  readonly onSelect: (path: string) => void
  readonly onAdd: () => void
  readonly onRename: (path: string, displayName: string) => void
  readonly onRelink: (path: string) => void
  readonly onRemove: (path: string) => void
}

/** 路径太长时只留「盘符 + … + 末两段」，避免左栏被撑开。 */
function shortenPath(rawPath: string): string {
  if (rawPath.length <= 34) return rawPath
  const parts = rawPath.split(/[\\/]+/).filter(Boolean)
  if (parts.length <= 3) return rawPath
  return `${parts[0]}\\…\\${parts.slice(-2).join('\\')}`
}

/**
 * 项目下拉：这个工作区唯一的项目管理入口。
 *
 * 一个触发器负责「切换」，一个 `⋯` 负责「改当前这个」——把两项职责分开，
 * 免得在同一个菜单里既有选择又有破坏性操作。
 */
export function ProjectSwitcher({
  projects,
  selectedPath,
  loading,
  onSelect,
  onAdd,
  onRename,
  onRelink,
  onRemove,
}: ProjectSwitcherProps): React.ReactElement {
  const selected = projects.find(project => project.path === selectedPath) ?? null
  const [renameOpen, setRenameOpen] = React.useState(false)
  const [dangerOpen, setDangerOpen] = React.useState(false)
  const [draftName, setDraftName] = React.useState('')

  const openRename = React.useCallback(() => {
    setDraftName(selected?.displayName ?? '')
    setRenameOpen(true)
  }, [selected])

  const submitRename = React.useCallback(() => {
    if (!selected) return
    const next = draftName.trim()
    if (next === '' || next === selected.displayName) {
      setRenameOpen(false)
      return
    }
    onRename(selected.path, next)
    setRenameOpen(false)
  }, [draftName, onRename, selected])

  return (
    <div data-lf-active-switcher="" className="flex flex-col gap-1 border-b border-border px-2 py-1.5">
      <div className="flex items-center gap-1">
        <FolioDropdownMenu>
          <FolioDropdownMenuTrigger asChild>
            <FolioButton
              type="button"
              variant="ghost"
              size="sm"
              data-lf-active-switcher-trigger=""
              className="h-auto min-w-0 flex-1 justify-start gap-1.5 px-1.5 py-1"
              title={selected?.path ?? '选择一个进行中项目'}
            >
              <ChevronDown size={13} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 text-left">
                <span className="block truncate text-xs font-medium">
                  {selected?.displayName ?? (loading ? '正在读取…' : '选择一个项目')}
                </span>
                <span className="block truncate text-[10px] text-muted-foreground">
                  {selected ? shortenPath(selected.path) : '还没有进行中项目'}
                </span>
              </span>
            </FolioButton>
          </FolioDropdownMenuTrigger>
          <FolioDropdownMenuContent align="start" className="min-w-64">
            <FolioDropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
              进行中项目
            </FolioDropdownMenuLabel>
            {projects.length === 0 ? (
              <div className="px-2 py-1.5 text-xs text-muted-foreground">还没有标记任何文件夹</div>
            ) : (
              projects.map(project => (
                <FolioDropdownMenuItem
                  key={project.path}
                  data-lf-active-project-item={project.path}
                  className={cn('flex flex-col items-start gap-0.5', project.missing && 'text-destructive')}
                  onSelect={() => onSelect(project.path)}
                >
                  <span className="flex w-full items-center gap-1.5">
                    {project.missing ? (
                      <TriangleAlert size={12} aria-hidden="true" className="shrink-0" />
                    ) : null}
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">
                      {project.displayName}
                    </span>
                    {project.path === selectedPath ? (
                      <span className="text-[10px] text-muted-foreground">当前</span>
                    ) : null}
                  </span>
                  <span className="w-full truncate text-[10px] text-muted-foreground">
                    {project.missing ? '文件夹不见了' : shortenPath(project.path)}
                  </span>
                </FolioDropdownMenuItem>
              ))
            )}
            <FolioDropdownMenuSeparator />
            <FolioDropdownMenuItem onSelect={onAdd} className="gap-2 text-xs">
              <FolderPlus size={13} aria-hidden="true" />
              添加文件夹…
            </FolioDropdownMenuItem>
          </FolioDropdownMenuContent>
        </FolioDropdownMenu>

        <FolioDropdownMenu>
          <FolioDropdownMenuTrigger asChild>
            <FolioButton
              type="button"
              variant="ghost"
              size="icon"
              aria-label="当前项目的操作"
              title="当前项目的操作"
              disabled={selected === null}
            >
              <Ellipsis size={14} />
            </FolioButton>
          </FolioDropdownMenuTrigger>
          <FolioDropdownMenuContent align="end" className="min-w-48">
            <FolioDropdownMenuItem onSelect={openRename} className="gap-2 text-xs">
              <Pencil size={13} aria-hidden="true" />
              重命名显示名…
            </FolioDropdownMenuItem>
            <FolioDropdownMenuItem
              onSelect={() => {
                if (selected) onRelink(selected.path)
              }}
              className="gap-2 text-xs"
            >
              <FolderSync size={13} aria-hidden="true" />
              重新选择文件夹…
            </FolioDropdownMenuItem>
            <FolioDropdownMenuSeparator />
            <FolioDropdownMenuItem
              onSelect={() => setDangerOpen(true)}
              className="gap-2 text-xs text-destructive"
            >
              <Trash2 size={13} aria-hidden="true" />
              从列表移除
            </FolioDropdownMenuItem>
          </FolioDropdownMenuContent>
        </FolioDropdownMenu>
      </div>

      <FolioDialog open={renameOpen} onOpenChange={setRenameOpen}>
        <FolioDialogContent>
          <FolioDialogHeader>
            <FolioDialogTitle>重命名进行中项目</FolioDialogTitle>
            <FolioDialogDescription>
              只改这里的显示名，磁盘上的文件夹名不会变。
            </FolioDialogDescription>
          </FolioDialogHeader>
          <FolioInput
            autoFocus
            value={draftName}
            maxLength={120}
            data-lf-active-rename-input=""
            onChange={event => setDraftName(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault()
                submitRename()
              }
            }}
          />
          <FolioDialogFooter>
            <FolioButton variant="ghost" onClick={() => setRenameOpen(false)}>
              取消
            </FolioButton>
            <FolioButton onClick={submitRename}>保存</FolioButton>
          </FolioDialogFooter>
        </FolioDialogContent>
      </FolioDialog>

      <FolioDialog open={dangerOpen} onOpenChange={setDangerOpen}>
        <FolioDialogContent>
          <FolioDialogHeader>
            <FolioDialogTitle>从列表移除？</FolioDialogTitle>
            <FolioDialogDescription>
              只删除这里的一条记录，磁盘上的文件夹与文件都不会被改动。
            </FolioDialogDescription>
          </FolioDialogHeader>
          <FolioDialogFooter>
            <FolioButton variant="ghost" onClick={() => setDangerOpen(false)}>
              取消
            </FolioButton>
            <FolioButton
              variant="danger"
              data-lf-active-remove-confirm=""
              onClick={() => {
                if (selected) onRemove(selected.path)
                setDangerOpen(false)
              }}
            >
              移除
            </FolioButton>
          </FolioDialogFooter>
        </FolioDialogContent>
      </FolioDialog>
    </div>
  )
}
