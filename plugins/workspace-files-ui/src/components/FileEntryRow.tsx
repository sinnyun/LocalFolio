import * as React from 'react'
import { Star, StickyNote } from 'lucide-react'
import { cn } from '@folio/base-ui-kit/client'
import type { CollectionItemRenderLayout } from '@folio/base-collection-ui/client'
import type { FolioFileDragSession } from '@folio/base-contract'
import {
  useFileMetaRecord,
  useFileThumbRevision,
  type FilesActionsValue,
} from '../context.js'
import {
  buildDownloadUrl,
  categoryLabel,
  formatBytes,
  formatDateTime,
  getParentDirLabel,
} from '../format.js'
import type { FileEntry, PaneId, TagDef } from '../types.js'
import { FileThumbnail } from './FileIcon.js'

export interface FileEntryCardProps {
  readonly entry: FileEntry
  readonly layout: CollectionItemRenderLayout
  readonly selected: boolean
  readonly isTagMode: boolean
  readonly tagById: ReadonlyMap<string, TagDef>
  readonly onSelect: (entry: FileEntry) => void
  readonly onOpen: (entry: FileEntry) => void
  readonly onPointerDown: (entry: FileEntry, event: React.PointerEvent<HTMLButtonElement>) => void
  readonly onDragStart: (entry: FileEntry, event: React.DragEvent<HTMLButtonElement>) => void
  readonly onDragEnd: (entry: FileEntry) => void
  readonly onContextMenu: (entry: FileEntry, event: React.MouseEvent<HTMLButtonElement>) => void
}

export const FileEntryCard = React.memo(function FileEntryCard({
  entry,
  layout,
  selected,
  isTagMode,
  tagById,
  onSelect,
  onOpen,
  onPointerDown,
  onDragStart,
  onDragEnd,
  onContextMenu,
}: FileEntryCardProps): React.ReactElement {
  const meta = useFileMetaRecord(entry.path)
  const thumbRevision = useFileThumbRevision(entry.path)

  const metaBadges = React.useMemo(() => {
    if (!meta) return null
    const compact = layout.mode === 'list'
    const entryTags = meta.tagIds
      .map(id => tagById.get(id))
      .filter((t): t is TagDef => Boolean(t))

    if (meta.rating === 0 && entryTags.length === 0 && !meta.note.trim()) {
      return null
    }

    return (
      <div className="flex flex-wrap items-center gap-1">
        {meta.rating > 0 ? (
          <span
            data-lf-entry-rating={String(meta.rating)}
            className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400"
          >
            <Star size={9} className="fill-current" />
            <span>{meta.rating}</span>
          </span>
        ) : null}
        {entryTags.slice(0, compact ? 2 : 3).map(tag => (
          <span
            key={tag.id}
            data-lf-entry-tag={tag.id}
            title={tag.name}
            className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted/60 px-1.5 py-0.5 text-[10px] text-foreground"
          >
            <span className="size-1.5 rounded-full" style={{ backgroundColor: tag.color }} />
            <span className="max-w-16 truncate">{tag.name}</span>
          </span>
        ))}
        {entryTags.length > (compact ? 2 : 3) ? (
          <span className="text-[10px] text-muted-foreground">
            +{entryTags.length - (compact ? 2 : 3)}
          </span>
        ) : null}
        {meta.note.trim() ? (
          <span title={meta.note} className="inline-flex text-muted-foreground">
            <StickyNote size={10} />
          </span>
        ) : null}
      </div>
    )
  }, [meta, layout.mode, tagById])

  const interactionProps = {
    type: 'button' as const,
    draggable: !entry.isDir,
    'data-lf-file-item': entry.path,
    'data-selected': selected ? 'true' : undefined,
    onClick: () => onSelect(entry),
    onDoubleClick: () => onOpen(entry),
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => onPointerDown(entry, event),
    onDragStart: (event: React.DragEvent<HTMLButtonElement>) => onDragStart(entry, event),
    onDragEnd: () => onDragEnd(entry),
    onContextMenu: (event: React.MouseEvent<HTMLButtonElement>) => onContextMenu(entry, event),
  }

  if (layout.mode === 'list') {
    return (
      <button
        {...interactionProps}
        className={cn(
          'grid h-full w-full grid-cols-[1fr_140px_76px_76px_120px] items-center gap-2 rounded px-3 text-left text-xs transition-colors hover:bg-accent/50 focus-visible:outline-none',
          selected && 'bg-accent text-accent-foreground',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <FileThumbnail
            entry={entry}
            sizePx={48}
            thumbRevision={thumbRevision}
            compact
            className="size-7 shrink-0"
          />
          <span className="truncate font-medium">{entry.name}</span>
        </div>
        <div className="min-w-0">{metaBadges}</div>
        <span className="truncate text-[11px] text-muted-foreground">
          {categoryLabel(entry.category)}
        </span>
        <span className="text-right text-[11px] tabular-nums text-muted-foreground">
          {entry.isDir ? '—' : formatBytes(entry.size)}
        </span>
        <span className="text-right text-[11px] tabular-nums text-muted-foreground">
          {formatDateTime(entry.mtimeMs)}
        </span>
      </button>
    )
  }

  const parentInfo = isTagMode ? getParentDirLabel(entry.path) : null

  return (
    <button
      {...interactionProps}
      className={cn(
        'group flex h-full w-full min-w-0 flex-col overflow-hidden rounded-lg border border-transparent bg-card/50 p-2 text-left transition-colors hover:border-border hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selected && 'border-primary/60 bg-accent ring-1 ring-primary/40',
      )}
    >
      <div className="relative min-h-0 w-full flex-1">
        <FileThumbnail
          entry={entry}
          sizePx={Math.max(96, Math.round(layout.width))}
          thumbRevision={thumbRevision}
          objectFit={layout.mode === 'grid' ? 'contain' : 'cover'}
          onAspectRatio={layout.reportAspectRatio}
          className="h-full w-full"
        />
      </div>
      <div className="mt-1.5 min-w-0 space-y-0.5">
        <div className="line-clamp-2 break-all text-xs font-medium leading-snug text-foreground">
          {entry.name}
        </div>
        <div className="truncate text-[10px] tabular-nums text-muted-foreground">
          {parentInfo
            ? `${parentInfo.parentName} · ${entry.isDir ? '文件夹' : formatBytes(entry.size)}`
            : entry.isDir
              ? '文件夹'
              : `${formatBytes(entry.size)} · ${categoryLabel(entry.category)}`}
        </div>
        {metaBadges}
      </div>
    </button>
  )
})

export interface FileEntryInteractionsOptions {
  readonly paneId: PaneId
  readonly interactions: FilesActionsValue['interactions']
  readonly navigatePane: FilesActionsValue['navigatePane']
  readonly openLightboxForEntry: FilesActionsValue['openLightboxForEntry']
  readonly selectEntry: FilesActionsValue['selectEntry']
  readonly goBack: FilesActionsValue['goBack']
  readonly goForward: FilesActionsValue['goForward']
  readonly goUp: FilesActionsValue['goUp']
  readonly startPathEdit: () => void
  readonly paneSectionRef: React.MutableRefObject<HTMLElement | null>
}

export interface FileEntryInteractions {
  handleEntryOpen: (entry: FileEntry) => void
  handleEntrySelect: (entry: FileEntry) => void
  handleEntryPointerDown: (
    entry: FileEntry,
    event: React.PointerEvent<HTMLButtonElement>,
  ) => void
  handleEntryDragStart: (entry: FileEntry, event: React.DragEvent<HTMLButtonElement>) => void
  handleEntryDragEnd: (entry: FileEntry) => void
  handleEntryContextMenu: (
    entry: FileEntry,
    event: React.MouseEvent<HTMLButtonElement>,
  ) => void
  handlePaneKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void
}

export function useFileEntryInteractions({
  paneId,
  interactions,
  navigatePane,
  openLightboxForEntry,
  selectEntry,
  goBack,
  goForward,
  goUp,
  startPathEdit,
  paneSectionRef,
}: FileEntryInteractionsOptions): FileEntryInteractions {
  const handleEntryOpen = React.useCallback(
    (entry: FileEntry): void => {
      if (entry.isDir) {
        void navigatePane(paneId, entry.path)
      } else if (entry.category === 'image') {
        openLightboxForEntry(paneId, entry)
      }
    },
    [navigatePane, openLightboxForEntry, paneId],
  )

  const handleEntrySelect = React.useCallback(
    (entry: FileEntry): void => {
      selectEntry(paneId, entry)
    },
    [paneId, selectEntry],
  )

  const dragSessionsRef = React.useRef<Map<string, FolioFileDragSession>>(new Map())

  React.useEffect(() => {
    return () => {
      for (const session of dragSessionsRef.current.values()) {
        session.dispose()
      }
      dragSessionsRef.current.clear()
    }
  }, [])

  const handleEntryPointerDown = React.useCallback(
    (entry: FileEntry, event: React.PointerEvent<HTMLButtonElement>): void => {
      if (event.button !== 0 || entry.isDir || !interactions) return
      const prev = dragSessionsRef.current.get(entry.path)
      if (prev) prev.dispose()
      const session = interactions.createFileDragSession(
        {
          kind: 'url',
          url: buildDownloadUrl(entry),
          name: entry.name,
          mediaType: entry.mime,
        },
        { paths: [entry.path], sourceWorkspace: 'files' },
      )
      dragSessionsRef.current.set(entry.path, session)
      session.prepare()
    },
    [interactions],
  )

  const handleEntryDragStart = React.useCallback(
    (entry: FileEntry, event: React.DragEvent<HTMLButtonElement>): void => {
      if (entry.isDir || !interactions || !event.dataTransfer) return
      let session = dragSessionsRef.current.get(entry.path)
      if (!session) {
        session = interactions.createFileDragSession(
          {
            kind: 'url',
            url: buildDownloadUrl(entry),
            name: entry.name,
            mediaType: entry.mime,
          },
          { paths: [entry.path], sourceWorkspace: 'files' },
        )
        dragSessionsRef.current.set(entry.path, session)
      }
      const continueBrowserDrag = session.start(event.dataTransfer, event.currentTarget)
      if (!continueBrowserDrag) {
        // Electron Desktop native drag took over; cancel browser drag so OS drag proceeds.
        event.preventDefault()
      }
    },
    [interactions],
  )

  const handleEntryDragEnd = React.useCallback((entry: FileEntry): void => {
    const session = dragSessionsRef.current.get(entry.path)
    if (session) {
      session.release()
      dragSessionsRef.current.delete(entry.path)
    }
  }, [])

  const handleEntryContextMenu = React.useCallback(
    (entry: FileEntry, event: React.MouseEvent<HTMLButtonElement>): void => {
      if (!interactions) return
      event.preventDefault()
      event.stopPropagation()
      selectEntry(paneId, entry)
      interactions.openContextMenu(
        { kind: 'folio.files.entry', value: { paneId, path: entry.path } },
        { x: event.clientX, y: event.clientY },
      )
    },
    [interactions, paneId, selectEntry],
  )

  const handlePaneKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') {
      event.preventDefault()
      startPathEdit()
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault()
      paneSectionRef.current
        ?.querySelector<HTMLInputElement>(`[data-lf-files-filter="${paneId}"]`)
        ?.focus()
      return
    }
    if (
      event.target instanceof HTMLElement &&
      event.target.closest('input, textarea, select, [contenteditable]')
    ) {
      return
    }
    if (event.altKey && event.key === 'ArrowLeft') {
      event.preventDefault()
      void goBack(paneId)
    } else if (event.altKey && event.key === 'ArrowRight') {
      event.preventDefault()
      void goForward(paneId)
    } else if ((event.altKey && event.key === 'ArrowUp') || event.key === 'Backspace') {
      event.preventDefault()
      void goUp(paneId)
    }
  }

  return {
    handleEntryOpen,
    handleEntrySelect,
    handleEntryPointerDown,
    handleEntryDragStart,
    handleEntryDragEnd,
    handleEntryContextMenu,
    handlePaneKeyDown,
  }
}
