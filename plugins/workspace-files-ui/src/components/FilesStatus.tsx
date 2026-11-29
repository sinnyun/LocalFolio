import * as React from 'react'
import type { FrameViewProps } from '@folio/base-contract'
import {
  useFileMetaRecord,
  useFilesLayout,
  useFilesMetadataFiles,
  useFilesPane,
  useFilesSelection,
  useFilesTags,
} from '../context.js'
import { formatBytes, groupEntries } from '../format.js'

export const FilesStatus = React.memo(function FilesStatus(_props: FrameViewProps): React.ReactElement {
  const { activePaneId, dualPane } = useFilesLayout()
  const pane = useFilesPane(activePaneId)
  const { selectedEntry, selectedPaths } = useFilesSelection()
  const { tags } = useFilesTags()
  const metaFiles = useFilesMetadataFiles(pane.minRating > 0)
  const selectedMeta = useFileMetaRecord(selectedEntry?.path)

  const selectionSummary = React.useMemo(() => {
    if (selectedPaths.length <= 1) return null
    const selected = new Set(selectedPaths)
    let bytes = 0
    let folders = 0
    for (const entry of [...pane.entries, ...pane.childGroups.flatMap(group => group.entries)]) {
      if (!selected.has(entry.path)) continue
      if (entry.isDir) folders += 1
      else bytes += entry.size
    }
    return { count: selectedPaths.length, bytes, folders }
  }, [pane.childGroups, pane.entries, selectedPaths])

  const hasFilter = Boolean(
    pane.filterQuery.trim() || pane.categoryFilter !== 'all' || pane.minRating > 0,
  )

  const visibleCount = React.useMemo(() => {
    if (!hasFilter) return pane.totalEntries
    const groups = groupEntries(
      pane.entries,
      pane.groupBy,
      pane.childGroups,
      pane.sortBy,
      pane.sortDir,
      pane.filterQuery,
      pane.categoryFilter,
      new Date(),
      metaFiles,
      pane.minRating,
      pane.mode,
    )
    return groups.reduce((acc, g) => acc + g.entries.length, 0)
  }, [
    hasFilter,
    pane.totalEntries,
    pane.entries,
    pane.groupBy,
    pane.childGroups,
    pane.sortBy,
    pane.sortDir,
    pane.filterQuery,
    pane.categoryFilter,
    metaFiles,
    pane.minRating,
    pane.mode,
  ])

  const activeTag =
    pane.mode === 'tag' && pane.activeTagId
      ? tags.find(t => t.id === pane.activeTagId) ?? null
      : null

  const folderLabel =
    pane.mode === 'tag'
      ? `# ${activeTag?.name ?? pane.activeTagId}`
      : pane.mode === 'search'
        ? `搜索：${pane.searchQuery ?? ''}`
        : pane.breadcrumbs[pane.breadcrumbs.length - 1]?.name || pane.path || '加载中…'

  return (
    <div
      data-lf-files-status=""
      className="flex min-w-0 items-center gap-2 overflow-hidden whitespace-nowrap"
    >
      {dualPane ? (
        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground">
          {activePaneId === 'left' ? '左栏' : '右栏'}
        </span>
      ) : null}
      <span className="truncate font-medium text-foreground">{folderLabel}</span>
      <span aria-hidden="true" className="opacity-40">
        ·
      </span>
      <span className="tabular-nums">
        {hasFilter
          ? `筛选 ${visibleCount} / ${pane.totalEntries} 项`
          : `共 ${pane.totalEntries} 项`}
        {pane.truncated ? '（已截断）' : ''}
      </span>
      {selectionSummary ? (
        <>
          <span aria-hidden="true" className="opacity-40">
            ·
          </span>
          <span className="truncate text-foreground" data-lf-files-selection-summary="">
            已选 {selectionSummary.count} 项
            {selectionSummary.folders > 0 ? ` · ${selectionSummary.folders} 个文件夹` : ''}
            {selectionSummary.bytes > 0 ? ` · ${formatBytes(selectionSummary.bytes)}` : ''}
          </span>
        </>
      ) : selectedEntry ? (
        <>
          <span aria-hidden="true" className="opacity-40">
            ·
          </span>
          <span className="truncate text-foreground">
            已选：{selectedEntry.name}
            {!selectedEntry.isDir ? ` (${formatBytes(selectedEntry.size)})` : ''}
            {selectedMeta && selectedMeta.rating > 0 ? ` · ${selectedMeta.rating}★` : ''}
            {selectedMeta && selectedMeta.tagIds.length > 0
              ? ` · ${selectedMeta.tagIds.length} 标签`
              : ''}
          </span>
        </>
      ) : null}
    </div>
  )
})
