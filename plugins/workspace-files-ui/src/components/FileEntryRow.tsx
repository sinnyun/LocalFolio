import * as React from 'react'
import { Archive, Star, StickyNote } from 'lucide-react'
import { cn, toast } from '@folio/base-ui-kit/client'
import { rpcCall } from '@folio/base-contract/rpc'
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
  isArchiveEntry,
  toNativeScreenPoint,
} from '../format.js'
import type { FileEntry, PaneId, PaneState, TagDef } from '../types.js'
import type { FilesOpsValue } from '../hooks/use-files-ops.js'
import { FileThumbnail } from './FileIcon.js'

export interface FileEntryCardProps {
  readonly entry: FileEntry
  readonly layout: CollectionItemRenderLayout
  readonly selected: boolean
  readonly cut: boolean
  readonly isTagMode: boolean
  readonly tagById: ReadonlyMap<string, TagDef>
  readonly onSelect: (entry: FileEntry, event: React.MouseEvent<HTMLButtonElement>) => void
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
  cut,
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

  const archiveBadge = entry.archiveOnly ? (
    <span
      data-lf-entry-archive=""
      title="在归档包内，双击或拖出时按需提取"
      className="inline-flex shrink-0 items-center gap-0.5 rounded bg-sky-500/15 px-1 py-0.5 text-[10px] font-medium text-sky-600 dark:text-sky-400"
    >
      <Archive size={9} />
      <span>归档</span>
    </span>
  ) : null

  const interactionProps = {
    type: 'button' as const,
    draggable: !entry.isDir,
    'data-lf-file-item': entry.path,
    'data-selected': selected ? 'true' : undefined,
    'data-cut': cut ? 'true' : undefined,
    'aria-selected': selected,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => onSelect(entry, event),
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
          cut && 'opacity-50',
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
          {archiveBadge}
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
        cut && 'opacity-50',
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
        <div className="flex min-w-0 items-center gap-1 text-[10px] tabular-nums text-muted-foreground">
          <span className="truncate">
            {parentInfo
              ? `${parentInfo.parentName} · ${entry.isDir ? '文件夹' : formatBytes(entry.size)}`
              : entry.isDir
                ? '文件夹'
                : `${formatBytes(entry.size)} · ${categoryLabel(entry.category)}`}
          </span>
          {archiveBadge}
        </div>
        {metaBadges}
      </div>
    </button>
  )
})

export interface FileEntryInteractionsOptions {
  readonly paneId: PaneId
  readonly pane: PaneState
  readonly orderedEntries: readonly FileEntry[]
  readonly interactions: FilesActionsValue['interactions']
  readonly ops: FilesOpsValue
  readonly navigatePane: FilesActionsValue['navigatePane']
  readonly previewEntry: FilesActionsValue['previewEntry']
  readonly selectEntry: FilesActionsValue['selectEntry']
  readonly selectAll: FilesActionsValue['selectAll']
  readonly clearSelection: FilesActionsValue['clearSelection']
  readonly goBack: FilesActionsValue['goBack']
  readonly goForward: FilesActionsValue['goForward']
  readonly goUp: FilesActionsValue['goUp']
  readonly startPathEdit: () => void
  readonly paneSectionRef: React.MutableRefObject<HTMLElement | null>
}

export interface FileEntryInteractions {
  handleEntryOpen: (entry: FileEntry) => void
  handleEntrySelect: (entry: FileEntry, event: React.MouseEvent<HTMLElement>) => void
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
  pane,
  orderedEntries,
  interactions,
  ops,
  navigatePane,
  previewEntry,
  selectEntry,
  selectAll,
  clearSelection,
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
      } else {
        // 所有文件都交给系统 Quick Look 预览，不再区分图片与文档。
        void previewEntry(entry)
      }
    },
    [navigatePane, previewEntry, paneId],
  )

  const handleEntrySelect = React.useCallback(
    (entry: FileEntry, event: React.MouseEvent<HTMLElement>): void => {
      const mode = event.shiftKey
        ? 'range'
        : event.ctrlKey || event.metaKey
          ? 'toggle'
          : 'replace'
      selectEntry(
        paneId,
        entry,
        mode,
        orderedEntries.map(item => item.path),
      )
    },
    [orderedEntries, paneId, selectEntry],
  )

  const dragSessionsRef = React.useRef<Map<string, FolioFileDragSession>>(new Map())
  const materializedRef = React.useRef<Map<string, string>>(new Map())
  const materializingRef = React.useRef<Map<string, Promise<string | null>>>(new Map())
  const archiveDragHintRef = React.useRef<Set<string>>(new Set())

  React.useEffect(() => {
    return () => {
      for (const session of dragSessionsRef.current.values()) {
        session.dispose()
      }
      dragSessionsRef.current.clear()
    }
  }, [])

  /** 归档内条目要先提取成实体文件，拖到资源管理器才会真的带出文件。 */
  const materializeEntry = React.useCallback((entry: FileEntry): Promise<string | null> => {
    if (!isArchiveEntry(entry)) return Promise.resolve(entry.path)
    const cached = materializedRef.current.get(entry.path)
    if (cached) return Promise.resolve(cached)
    const pending = materializingRef.current.get(entry.path)
    if (pending) return pending
    const promise = rpcCall<{
      readonly results: ReadonlyArray<{ readonly path: string; readonly localPath: string | null }>
    }>('files.project.materialize', { paths: [entry.path] })
      .then(res => {
        const localPath = res.results?.find(item => item.path === entry.path)?.localPath ?? null
        if (localPath) materializedRef.current.set(entry.path, localPath)
        return localPath
      })
      .catch(() => null)
      .finally(() => {
        materializingRef.current.delete(entry.path)
      })
    materializingRef.current.set(entry.path, promise)
    return promise
  }, [])

  const createDragSession = React.useCallback(
    (entry: FileEntry, localPath: string | null): FolioFileDragSession | null => {
      if (!interactions) return null
      return interactions.createFileDragSession(
        {
          kind: 'url',
          url: buildDownloadUrl(entry),
          name: entry.name,
          mediaType: entry.mime,
        },
        { paths: localPath ? [localPath] : [], sourceWorkspace: 'files' },
      )
    },
    [interactions],
  )

  const handleEntryPointerDown = React.useCallback(
    (entry: FileEntry, event: React.PointerEvent<HTMLButtonElement>): void => {
      if (event.button !== 0 || entry.isDir || !interactions) return
      const prev = dragSessionsRef.current.get(entry.path)
      if (prev) {
        prev.dispose()
        dragSessionsRef.current.delete(entry.path)
      }

      if (isArchiveEntry(entry)) {
        // 按下就先提取：等用户真的拖动时多半已经拿到实体路径，原生拖出即可工作。
        void materializeEntry(entry).then(localPath => {
          if (!localPath) return
          const existing = dragSessionsRef.current.get(entry.path)
          existing?.dispose()
          const session = createDragSession(entry, localPath)
          if (!session) return
          dragSessionsRef.current.set(entry.path, session)
          session.prepare()
        })
        return
      }

      const session = createDragSession(entry, entry.path)
      if (!session) return
      dragSessionsRef.current.set(entry.path, session)
      session.prepare()
    },
    [createDragSession, interactions, materializeEntry],
  )

  const handleEntryDragStart = React.useCallback(
    (entry: FileEntry, event: React.DragEvent<HTMLButtonElement>): void => {
      if (entry.isDir || !interactions || !event.dataTransfer) return
      let session = dragSessionsRef.current.get(entry.path)
      if (!session) {
        if (isArchiveEntry(entry)) {
          // 首次拖出时提取可能还没完成，先继续提取并用 URL 兜底，下次拖动就是原生文件。
          void materializeEntry(entry)
          if (!archiveDragHintRef.current.has(entry.path)) {
            archiveDragHintRef.current.add(entry.path)
            toast({
              title: '归档文件正在提取',
              description: '首次拖出需要先从归档解出文件，稍候再拖一次即可直接拖到资源管理器。',
              tone: 'neutral',
            })
          }
        }
        session = createDragSession(entry, isArchiveEntry(entry) ? null : entry.path) ?? undefined
        if (session) dragSessionsRef.current.set(entry.path, session)
      }
      if (!session) return
      const continueBrowserDrag = session.start(event.dataTransfer, event.currentTarget)
      if (!continueBrowserDrag) {
        // Electron Desktop native drag took over; cancel browser drag so OS drag proceeds.
        event.preventDefault()
      }
    },
    [createDragSession, interactions, materializeEntry],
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
      if (!pane.selectedPaths.includes(entry.path)) {
        selectEntry(
          paneId,
          entry,
          'replace',
          orderedEntries.map(item => item.path),
        )
      }
      interactions.openContextMenu(
        {
          kind: 'folio.files.entry',
          value: { paneId, path: entry.path, ...toNativeScreenPoint(event) },
        },
        { x: event.clientX, y: event.clientY },
      )
    },
    [interactions, orderedEntries, pane.selectedPaths, paneId, selectEntry],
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

    const selectedPaths = pane.selectedPaths
    const primaryPath = pane.selectedPath ?? selectedPaths[selectedPaths.length - 1] ?? null
    const primary = orderedEntries.find(item => item.path === primaryPath) ?? null

    if (event.altKey && event.key === 'ArrowLeft') {
      event.preventDefault()
      void goBack(paneId)
      return
    }
    if (event.altKey && event.key === 'ArrowRight') {
      event.preventDefault()
      void goForward(paneId)
      return
    }
    if ((event.altKey && event.key === 'ArrowUp') || event.key === 'Backspace') {
      event.preventDefault()
      void goUp(paneId)
      return
    }

    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase()
      if (key === 'a') {
        event.preventDefault()
        selectAll(paneId, orderedEntries)
        return
      }
      if (key === 'c') {
        event.preventDefault()
        ops.copySelection(paneId)
        return
      }
      if (key === 'x') {
        event.preventDefault()
        ops.cutSelection(paneId)
        return
      }
      if (key === 'v') {
        event.preventDefault()
        void ops.pasteInto(paneId)
        return
      }
      if (event.shiftKey && key === 'n') {
        event.preventDefault()
        ops.requestNewFolder()
        return
      }
    }

    if (event.key === 'Escape') {
      clearSelection(paneId)
      return
    }
    if (event.key === 'F2') {
      event.preventDefault()
      if (selectedPaths.length === 1) ops.requestRename(selectedPaths[0]!)
      return
    }
    if (event.key === 'Delete') {
      event.preventDefault()
      if (selectedPaths.length > 0) ops.requestDelete(selectedPaths, event.shiftKey)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (primary) handleEntryOpen(primary)
      return
    }

    const navigationKey =
      event.key === 'ArrowDown' ||
      event.key === 'ArrowRight' ||
      event.key === 'ArrowUp' ||
      event.key === 'ArrowLeft' ||
      event.key === 'Home' ||
      event.key === 'End'
    if (!navigationKey || orderedEntries.length === 0) return
    event.preventDefault()
    const currentIndex = primaryPath
      ? orderedEntries.findIndex(item => item.path === primaryPath)
      : -1
    let nextIndex = currentIndex
    if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = orderedEntries.length - 1
    else if (currentIndex < 0) nextIndex = 0
    else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIndex = Math.min(orderedEntries.length - 1, currentIndex + 1)
    } else {
      nextIndex = Math.max(0, currentIndex - 1)
    }
    const next = orderedEntries[nextIndex]
    if (!next) return
    selectEntry(
      paneId,
      next,
      'replace',
      orderedEntries.map(item => item.path),
    )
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
