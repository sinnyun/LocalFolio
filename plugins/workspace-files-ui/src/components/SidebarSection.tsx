import * as React from 'react'
import { ChevronRight } from 'lucide-react'
import {
  Collapsible,
  CollapsibleContent,
  SidebarGroup,
  cn,
} from '@folio/base-ui-kit/client'

const SECTIONS_STORAGE_KEY = 'folio.files.sidebar.sections.v1'

type SectionOpenMap = Record<string, boolean>

function readOpenMap(): SectionOpenMap {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(SECTIONS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    const result: SectionOpenMap = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'boolean') result[key] = value
    }
    return result
  } catch {
    return {}
  }
}

function writeOpen(sectionId: string, open: boolean): void {
  if (typeof window === 'undefined') return
  try {
    const current = readOpenMap()
    if (current[sectionId] === open) return
    current[sectionId] = open
    window.localStorage.setItem(SECTIONS_STORAGE_KEY, JSON.stringify(current))
  } catch {
    // 忽略存储配额 / 隐私模式错误；折叠状态只是界面偏好。
  }
}

export interface SidebarSectionActionProps {
  readonly label: string
  readonly title?: string
  readonly active?: boolean
  readonly onClick: () => void
  readonly children: React.ReactNode
  readonly dataAttr?: Record<string, string>
}

/** 侧栏分区标题右侧的小图标按钮，和分组标题保持同一行。 */
export function SidebarSectionAction({
  label,
  title,
  active,
  onClick,
  children,
  dataAttr,
}: SidebarSectionActionProps): React.ReactElement {
  return (
    <button
      type="button"
      aria-label={label}
      title={title ?? label}
      aria-pressed={active}
      onClick={event => {
        event.stopPropagation()
        onClick()
      }}
      className={cn(
        'flex size-5 shrink-0 items-center justify-center rounded-md text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        active && 'bg-sidebar-accent text-sidebar-accent-foreground',
      )}
      {...dataAttr}
    >
      {children}
    </button>
  )
}

export interface SidebarSectionProps {
  readonly sectionId: string
  readonly title: string
  readonly defaultOpen?: boolean
  /** 用于保留 `data-lf-files-*` 标记，例如传 `favorites` 得到 `data-lf-files-favorites`。 */
  readonly marker?: string
  readonly actions?: React.ReactNode
  readonly className?: string
  readonly contentClassName?: string
  readonly children: React.ReactNode
}

/**
 * 左侧栏的可折叠分区：标题行整行点击展开 / 折叠，右侧放该分区的操作按钮。
 * 展开状态写在 localStorage 里，按分区 id 记住（不跟随工作区会话）。
 */
export function SidebarSection({
  sectionId,
  title,
  defaultOpen = true,
  marker,
  actions,
  className,
  contentClassName,
  children,
}: SidebarSectionProps): React.ReactElement {
  const [open, setOpen] = React.useState<boolean>(() => readOpenMap()[sectionId] ?? defaultOpen)

  React.useEffect(() => {
    writeOpen(sectionId, open)
  }, [open, sectionId])

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <SidebarGroup
        data-lf-sidebar-section={sectionId}
        className={className}
        {...(marker ? { [`data-lf-files-${marker}`]: '' } : {})}
      >
        <div className="flex h-8 items-center gap-0.5 px-2 group-data-[collapsible=icon]:hidden">
          <button
            type="button"
            data-lf-sidebar-section-toggle={sectionId}
            aria-expanded={open}
            aria-label={open ? `折叠${title}` : `展开${title}`}
            onClick={() => setOpen(value => !value)}
            className="flex h-6 min-w-0 flex-1 items-center gap-1 rounded-md px-0.5 text-left text-xs font-medium text-sidebar-foreground/70 transition-colors hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:outline-none"
          >
            <ChevronRight
              size={12}
              className={cn(
                'shrink-0 text-muted-foreground transition-transform duration-150',
                open && 'rotate-90',
              )}
            />
            <span className="truncate">{title}</span>
          </button>
          {actions ? <div className="flex shrink-0 items-center gap-0.5">{actions}</div> : null}
        </div>
        <CollapsibleContent className={contentClassName}>{children}</CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  )
}
