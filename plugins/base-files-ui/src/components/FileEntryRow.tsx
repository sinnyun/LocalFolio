import * as React from 'react'
import { Archive, Star, StickyNote } from 'lucide-react'
import { cn, useFolioFileDrag, type FolioFileDragTarget } from '@folio/base-ui-kit/client'
import { rpcCall } from '@folio/base-contract/rpc'
import type { CollectionItemRenderLayout } from '@folio/base-collection-ui/client'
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
import { useFilesExtensions } from '../extension-registry.js'
import { FileEntryExtensionBadges } from './FilesExtensionSlot.js'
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
  readonly onPointerEnter: (entry: FileEntry) => void
  readonly onPointerLeave: (entry: FileEntry) => void
  readonly onDragStart: (entry: FileEntry, event: React.DragEvent<HTMLButtonElement>) => void
  readonly onDragEnd: (entry: FileEntry) => void
  readonly onContextMenu: (entry: FileEntry, event: React.MouseEvent<HTMLButtonElement>) => void
  /** 宿主是否提供文件拖拽能力；没有时不要显示成可拖。 */
  readonly draggable: boolean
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
  onPointerEnter,
  onPointerLeave,
  onDragStart,
  onDragEnd,
  onContextMenu,
  draggable,
}: FileEntryCardProps): React.ReactElement {
  const meta = useFileMetaRecord(entry.path)
  const thumbRevision = useFileThumbRevision(entry.path)
  const extensions = useFilesExtensions()
  const badgeExtensions = React.useMemo(
    () => extensions.filter(ext => typeof ext.renderCardBadges === 'function'),
    [extensions],
  )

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
    draggable: draggable && !entry.isDir,
    'data-lf-file-item': entry.path,
    'data-selected': selected ? 'true' : undefined,
    'data-cut': cut ? 'true' : undefined,
    'aria-selected': selected,
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => onSelect(entry, event),
    onDoubleClick: () => onOpen(entry),
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => onPointerDown(entry, event),
    onPointerEnter: () => onPointerEnter(entry),
    onPointerLeave: () => onPointerLeave(entry),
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
        <div className="min-w-0">
          {metaBadges}
          {badgeExtensions.length > 0 ? (
            <FileEntryExtensionBadges entry={entry} extensions={badgeExtensions} />
          ) : null}
        </div>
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
        {badgeExtensions.length > 0 ? (
          <FileEntryExtensionBadges entry={entry} extensions={badgeExtensions} />
        ) : null}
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
  readonly openQuickPreview: (entry: FileEntry) => void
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
  handleEntryPointerEnter: (entry: FileEntry) => void
  handleEntryPointerLeave: (entry: FileEntry) => void
  handleEntryDragStart: (entry: FileEntry, event: React.DragEvent<HTMLButtonElement>) => void
  handleEntryDragEnd: (entry: FileEntry) => void
  handleEntryContextMenu: (
    entry: FileEntry,
    event: React.MouseEvent<HTMLButtonElement>,
  ) => void
  handlePaneKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
}

function findGridNeighbor(
  pane: HTMLElement | null,
  path: string,
  key: string,
): string | undefined {
  const items = Array.from(pane?.querySelectorAll<HTMLElement>('[data-lf-collection-item]') ?? [])
  const current = items.find(item => item.dataset.lfCollectionItem === path)
  if (!current) return undefined
  const rect = current.getBoundingClientRect()
  const x = rect.left + rect.width / 2
  const y = rect.top + rect.height / 2
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight'
  const sign = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1
  let nearest: string | undefined
  let minScore = Infinity
  for (const item of items) {
    if (item === current) continue
    const candidate = item.getBoundingClientRect()
    const dx = candidate.left + candidate.width / 2 - x
    const dy = candidate.top + candidate.height / 2 - y
    const forward = sign * (horizontal ? dx : dy)
    if (forward < 1) continue
    const sideways = Math.abs(horizontal ? dy : dx)
    const overlaps = horizontal
      ? candidate.top < rect.bottom && candidate.bottom > rect.top
      : candidate.left < rect.right && candidate.right > rect.left
    const score = forward + sideways * 2 + (overlaps ? 0 : 10000)
    if (score < minScore) {
      minScore = score
      nearest = item.dataset.lfCollectionItem
    }
  }
  return nearest
}

export function useFileEntryInteractions({
  paneId,
  pane,
  orderedEntries,
  interactions,
  ops,
  navigatePane,
  previewEntry,
  openQuickPreview,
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
        paneSectionRef.current?.focus({ preventScroll: true })
        void navigatePane(paneId, entry.path)
      } else {
        // 所有文件都交给系统 Quick Look 预览，不再区分图片与文档。
        void previewEntry(entry)
      }
    },
    [navigatePane, previewEntry, paneId, paneSectionRef],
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

  const fileDrag = useFolioFileDrag(interactions)
  const materializedRef = React.useRef<Map<string, string>>(new Map())
  const materializingRef = React.useRef<Map<string, Promise<string | null>>>(new Map())

  /** 归档内条目要先提取成实体文件，才能补上跨工作区拖拽用的磁盘路径。 */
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

  const dragTargetFor = React.useCallback(
    (entry: FileEntry): FolioFileDragTarget => ({
      key: entry.path,
      source: {
        kind: 'url',
        url: buildDownloadUrl(entry),
        name: entry.name,
        mediaType: entry.mime,
      },
      fallbackPaths: isArchiveEntry(entry) ? undefined : [entry.path],
      sourceWorkspace: 'files',
      size: entry.size,
      resolveFallbackPaths: isArchiveEntry(entry)
        ? () => materializeEntry(entry).then(localPath => (localPath ? [localPath] : null))
        : undefined,
    }),
    [materializeEntry],
  )

  const handleEntryPointerDown = React.useCallback(
    (entry: FileEntry, event: React.PointerEvent<HTMLButtonElement>): void => {
      if (entry.isDir) return
      fileDrag.onPointerDown(dragTargetFor(entry), event)
    },
    [dragTargetFor, fileDrag],
  )

  const handleEntryPointerEnter = React.useCallback(
    (entry: FileEntry): void => {
      if (entry.isDir) return
      fileDrag.onPointerEnter(dragTargetFor(entry))
    },
    [dragTargetFor, fileDrag],
  )

  const handleEntryPointerLeave = React.useCallback(
    (entry: FileEntry): void => {
      if (entry.isDir) return
      fileDrag.onPointerLeave(dragTargetFor(entry))
    },
    [dragTargetFor, fileDrag],
  )

  const handleEntryDragStart = React.useCallback(
    (entry: FileEntry, event: React.DragEvent<HTMLButtonElement>): void => {
      if (entry.isDir) return
      fileDrag.onDragStart(dragTargetFor(entry), event)
    },
    [dragTargetFor, fileDrag],
  )

  const handleEntryDragEnd = React.useCallback(
    (entry: FileEntry): void => {
      if (entry.isDir) return
      fileDrag.onDragEnd(dragTargetFor(entry))
    },
    [dragTargetFor, fileDrag],
  )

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

  const handlePaneKeyDown = (event: React.KeyboardEvent<HTMLElement>): void => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return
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
    const fromFileSurface = event.target === paneSectionRef.current ||
      (event.target instanceof HTMLElement && event.target.closest('[data-lf-file-item]'))
    if (event.key === ' ' && fromFileSurface && !event.altKey && !event.ctrlKey &&
      !event.metaKey && primary && !primary.isDir) {
      event.preventDefault()
      if (!event.repeat) openQuickPreview(primary)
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
    else if (pane.viewMode !== 'list' && primaryPath) {
      const neighbor = findGridNeighbor(paneSectionRef.current, primaryPath, event.key)
      const index = orderedEntries.findIndex(item => item.path === neighbor)
      if (index < 0) return
      nextIndex = index
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIndex = Math.min(orderedEntries.length - 1, currentIndex + 1)
    } else {
      nextIndex = Math.max(0, currentIndex - 1)
    }
    const next = orderedEntries[nextIndex]
    if (!next) return
    paneSectionRef.current?.focus({ preventScroll: true })
    selectEntry(
      paneId,
      next,
      event.shiftKey ? 'range' : 'replace',
      event.shiftKey ? orderedEntries.map(item => item.path) : undefined,
    )
  }

  return {
    handleEntryOpen,
    handleEntrySelect,
    handleEntryPointerDown,
    handleEntryPointerEnter,
    handleEntryPointerLeave,
    handleEntryDragStart,
    handleEntryDragEnd,
    handleEntryContextMenu,
    handlePaneKeyDown,
  }
}
