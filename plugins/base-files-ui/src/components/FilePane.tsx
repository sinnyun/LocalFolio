import * as React from 'react'
import {
  AlertTriangle,
  ArrowDownAZ,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Eye,
  EyeOff,
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FilePlus2,
  FileText,
  FileType,
  FileVideo,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Search,
  Shapes,
  Star,
} from 'lucide-react'
import {
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  cn,
} from '@folio/base-ui-kit/client'
import {
  CollectionBrowser,
  CollectionIconMenu,
  type CollectionItemRenderLayout,
} from '@folio/base-collection-ui/client'
import {
  useFilesActions,
  useFilesLayout,
  useFilesMetadataFiles,
  useFilesOps,
  useFilesPane,
  useFilesTags,
} from '../context.js'
import { groupEntries, toNativeScreenPoint } from '../format.js'
import { isBlankPaneArea, usePaneMarquee } from '../hooks/use-pane-marquee.js'
import type {
  CategoryFilter,
  FileEntry,
  FileGroup,
  GroupBy,
  PaneId,
  SortBy,
  TagDef,
} from '../types.js'
import { FileEntryCard, useFileEntryInteractions } from './FileEntryRow.js'
import { FileQuickPreview } from './FileQuickPreview.js'
import { FilePaneToolbar } from './FilePaneToolbar.js'
import { FilesExtensionSlot } from './FilesExtensionSlot.js'

export interface FilePaneProps {
  readonly paneId: PaneId
}

const CATEGORY_FILTER_OPTIONS = [
  { value: 'all', label: '全部类型', icon: Shapes },
  { value: 'folder', label: '文件夹', icon: Folder },
  { value: 'image', label: '图片', icon: FileImage },
  { value: 'video', label: '视频', icon: FileVideo },
  { value: 'audio', label: '音频', icon: FileAudio },
  { value: 'document', label: '文档', icon: FileText },
  { value: 'code', label: '代码', icon: FileCode2 },
  { value: 'archive', label: '压缩包', icon: FileArchive },
  { value: 'other', label: '其他', icon: File },
] as const

const SORT_OPTIONS = [
  { value: 'name', label: '按名称', icon: ArrowDownAZ },
  { value: 'mtime', label: '修改时间', icon: Clock },
  { value: 'size', label: '文件大小', icon: HardDrive },
  { value: 'type', label: '文件类型', icon: FileType },
  { value: 'rating', label: '按星级', icon: Star },
] as const

const RATING_FILTER_OPTIONS = [
  { value: '0', label: '全部星级' },
  { value: '1', label: '≥ 1 ★' },
  { value: '3', label: '≥ 3 ★' },
  { value: '4', label: '≥ 4 ★' },
  { value: '5', label: '仅 5 ★' },
] as const

export const FilePane = React.memo(function FilePane({ paneId }: FilePaneProps): React.ReactElement {
  const pane = useFilesPane(paneId)
  const { activePaneId, dualPane } = useFilesLayout()
  const { tags } = useFilesTags()
  const needsRatingSortFiles = pane.minRating > 0 || pane.sortBy === 'rating'
  const ratingSortMetaFiles = useFilesMetadataFiles(needsRatingSortFiles)
  const {
    interactions,
    setActivePane,
    toggleDualPane,
    closeSecondaryPane,
    navigatePane,
    goBack,
    goForward,
    goUp,
    refreshPane,
    updatePane,
    setGroupBy,
    setShowHidden,
    selectEntry,
    selectAll,
    selectPaths,
    clearSelection,
    previewEntry,
    isFavoritePath,
    addFavorite,
    removeFavorite,
    setTagManagerOpen,
    pruneMissingTaggedFiles,
  } = useFilesActions()
  const ops = useFilesOps()

  const isActive = activePaneId === paneId
  const activeTag =
    pane.mode === 'tag' && pane.activeTagId
      ? tags.find(t => t.id === pane.activeTagId) ?? null
      : null

  const tagById = React.useMemo(() => {
    const map = new Map<string, TagDef>()
    for (const t of tags) map.set(t.id, t)
    return map
  }, [tags])

  const [collapsedGroups, setCollapsedGroups] = React.useState<Set<string>>(() => new Set())
  const [editPathSignal, setEditPathSignal] = React.useState(0)
  const [previewPath, setPreviewPath] = React.useState<string | null>(null)
  const paneSectionRef = React.useRef<HTMLElement | null>(null)
  const scrollPositions = React.useRef(new WeakMap<object, number>())
  const location = pane.history[pane.historyIndex]
  const rememberScroll = React.useCallback((top: number) => {
    if (location) scrollPositions.current.set(location, top)
  }, [location])
  const restoredScroll = React.useCallback(
    () => location ? scrollPositions.current.get(location) ?? 0 : 0,
    [location],
  )

  const groups = React.useMemo(
    () =>
      groupEntries(
        pane.entries,
        pane.groupBy,
        pane.childGroups,
        pane.sortBy,
        pane.sortDir,
        pane.filterQuery,
        pane.categoryFilter,
        new Date(),
        ratingSortMetaFiles,
        pane.minRating,
        pane.mode,
      ),
    [
      pane.entries,
      pane.groupBy,
      pane.childGroups,
      pane.sortBy,
      pane.sortDir,
      pane.filterQuery,
      pane.categoryFilter,
      ratingSortMetaFiles,
      pane.minRating,
      pane.mode,
    ],
  )

  const orderedEntries = React.useMemo(
    () => groups.flatMap(group => collapsedGroups.has(group.key) ? [] : group.entries),
    [collapsedGroups, groups],
  )
  const previewIndex = previewPath ? orderedEntries.findIndex(entry => entry.path === previewPath) : -1
  const preview = orderedEntries[previewIndex]
  const stepPreview = (offset: number): void => {
    for (let index = previewIndex + offset; index >= 0 && index < orderedEntries.length; index += offset) {
      const entry = orderedEntries[index]!
      if (entry.isDir) continue
      setPreviewPath(entry.path)
      selectEntry(paneId, entry)
      break
    }
  }
  const cutPaths = React.useMemo(
    () => ops.clipboard?.mode === 'cut' ? new Set(ops.clipboard.paths) : null,
    [ops.clipboard],
  )
  const selectedPaths = React.useMemo(() => new Set(pane.selectedPaths), [pane.selectedPaths])
  const isAggregateMode = pane.mode !== 'directory'

  const canGoBack = pane.historyIndex > 0
  const canGoForward = pane.historyIndex < pane.history.length - 1
  const canGoUp = pane.mode === 'tag' || pane.mode === 'search' || Boolean(pane.parentPath)
  const hasFilter =
    Boolean(pane.filterQuery.trim()) || pane.categoryFilter !== 'all' || pane.minRating > 0
  const isCurrentFav = pane.mode === 'directory' && Boolean(pane.path) && isFavoritePath(pane.path)
  const allCollapsed = groups.length > 0 && groups.every(group => collapsedGroups.has(group.key))

  const startPathEdit = (): void => {
    setEditPathSignal(value => value + 1)
  }

  const toggleGroupCollapsed = (key: string): void => {
    setCollapsedGroups(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleAllGroups = (collapse: boolean): void => {
    setCollapsedGroups(collapse ? new Set(groups.map(group => group.key)) : new Set())
  }

  const {
    handleEntryOpen,
    handleEntrySelect,
    handleEntryPointerDown,
    handleEntryPointerEnter,
    handleEntryPointerLeave,
    handleEntryDragStart,
    handleEntryDragEnd,
    handleEntryContextMenu,
    handlePaneKeyDown,
  } = useFileEntryInteractions({
    paneId,
    pane,
    orderedEntries,
    interactions,
    ops,
    navigatePane,
    previewEntry,
    openQuickPreview: entry => setPreviewPath(entry.path),
    selectEntry,
    selectAll,
    clearSelection,
    goBack,
    goForward,
    goUp,
    startPathEdit,
    paneSectionRef,
  })

  const marquee = usePaneMarquee({
    paneId,
    paneSectionRef,
    onSelectPaths: (paths, additive) =>
      selectPaths(paneId, paths, additive ? 'add' : 'replace'),
    onClearSelection: () => clearSelection(paneId),
  })

  const handlePaneDoubleClick = (event: React.MouseEvent<HTMLElement>): void => {
    if (!isBlankPaneArea(event.target, paneId)) return
    if (!canGoUp) return
    void goUp(paneId)
  }

  const renderEntry = React.useCallback(
    (entry: FileEntry, layout: CollectionItemRenderLayout): React.ReactElement => (
      <FileEntryCard
        entry={entry}
        layout={layout}
        selected={selectedPaths.has(entry.path)}
        cut={Boolean(cutPaths?.has(entry.path))}
        isTagMode={isAggregateMode}
        tagById={tagById}
        onSelect={handleEntrySelect}
        onOpen={handleEntryOpen}
        onPointerDown={handleEntryPointerDown}
        onPointerEnter={handleEntryPointerEnter}
        onPointerLeave={handleEntryPointerLeave}
        onDragStart={handleEntryDragStart}
        onDragEnd={handleEntryDragEnd}
        onContextMenu={handleEntryContextMenu}
        draggable={Boolean(interactions)}
      />
    ),
    [
      selectedPaths,
      cutPaths,
      isAggregateMode,
      tagById,
      handleEntrySelect,
      handleEntryOpen,
      handleEntryPointerDown,
      handleEntryPointerEnter,
      handleEntryPointerLeave,
      handleEntryDragStart,
      handleEntryDragEnd,
      handleEntryContextMenu,
      interactions,
    ],
  )

  const emptyTitle = hasFilter
    ? '没有匹配的文件'
    : pane.mode === 'tag'
      ? '该标签下暂无文件'
      : pane.mode === 'search'
        ? '没有找到匹配的文件'
        : '此文件夹为空'
  const emptyDescription = hasFilter
    ? '尝试修改筛选关键词、星级或类型条件。'
    : pane.mode === 'tag'
      ? '选中任意文件并在右侧检查器中添加该标签后，文件会聚合显示在这里。'
      : pane.mode === 'search'
        ? '搜索限定在当前文件夹及其子目录，并设置了结果与时间上限；可以换关键词或缩小范围。'
        : '当前目录下没有任何文件或子文件夹。'

  return (
    <section
      ref={paneSectionRef}
      data-lf-files-pane={paneId}
      data-active={isActive ? 'true' : undefined}
      tabIndex={-1}
      onMouseDown={() => {
        if (!isActive) setActivePane(paneId)
      }}
      onPointerDown={marquee.handlePointerDown}
      onPointerMove={marquee.handlePointerMove}
      onPointerUp={marquee.handlePointerUp}
      onPointerCancel={marquee.handlePointerCancel}
      onDoubleClick={handlePaneDoubleClick}
      onContextMenu={event => {
        if (!interactions) return
        const target = event.target as HTMLElement
        if (target.closest('[data-lf-file-item]')) return
        if (target.closest('input, textarea, select, [contenteditable]')) return
        event.preventDefault()
        const dirPath =
          pane.mode === 'directory' ? pane.path : pane.mode === 'search' ? pane.searchRoot : ''
        interactions.openContextMenu(
          {
            kind: 'folio.files.pane',
            value: { paneId, path: dirPath ?? '', ...toNativeScreenPoint(event) },
          },
          { x: event.clientX, y: event.clientY },
        )
      }}
      onKeyDown={event => {
        if (event.target instanceof Node && event.currentTarget.contains(event.target)) handlePaneKeyDown(event)
      }}
      className={cn(
        'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden outline-none',
        marquee.rect && 'select-none',
        dualPane && isActive && 'ring-1 ring-inset ring-primary/35',
      )}
    >
      <FilePaneToolbar
        paneId={paneId}
        pane={pane}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        canGoUp={canGoUp}
        dualPane={dualPane}
        activeTag={activeTag}
        isCurrentFav={isCurrentFav}
        editPathSignal={editPathSignal}
        onBack={() => void goBack(paneId)}
        onForward={() => void goForward(paneId)}
        onUp={() => void goUp(paneId)}
        onRefresh={() => void refreshPane(paneId)}
        onNavigate={path => void navigatePane(paneId, path)}
        onToggleDualPane={toggleDualPane}
        onCloseSecondary={closeSecondaryPane}
        onToggleFavorite={() =>
          void (isCurrentFav ? removeFavorite({ path: pane.path }) : addFavorite(pane.path))
        }
        onManageTags={() => setTagManagerOpen(true)}
        onSearch={() =>
          ops.requestSearch(
            pane.searchRoot ?? undefined,
            pane.searchQuery ?? (pane.filterQuery || undefined),
            paneId,
          )
        }
      />

      {preview ? (
        <FileQuickPreview
          entry={preview}
          onClose={() => setPreviewPath(null)}
          onStep={stepPreview}
          onSystemPreview={() => void previewEntry(preview)}
          returnFocus={() => paneSectionRef.current?.focus()}
        />
      ) : null}

      {marquee.rect ? (
        <div
          data-lf-files-marquee={paneId}
          aria-hidden="true"
          className="pointer-events-none absolute z-20 rounded-sm border border-primary/60 bg-primary/10"
          style={{
            left: marquee.rect.left,
            top: marquee.rect.top,
            width: marquee.rect.width,
            height: marquee.rect.height,
          }}
        />
      ) : null}

      {/* Row 2+: 统一集合视图（筛选 / 分类 / 星级 / 分组 / 排序 / 四视图） */}
      <CollectionBrowser<FileGroup, FileEntry>
        groups={groups}
        getGroupKey={group => group.key}
        getGroupItems={group => group.entries}
        getGroupTitle={group => group.title}
        getGroupMeta={group => `${group.totalCount}${group.truncated ? '+' : ''} 项`}
        hasHeader={group => Boolean(group.title)}
        getItemKey={entry => entry.path}
        getItemAspectKey={entry => `files:${entry.path}`}
        getItemAspect={entry => (entry.category === 'image' ? 1 : 1.25)}
        renderItem={(entry, _group, layout) => renderEntry(entry, layout)}
        renderGroupActions={group =>
          group.isSubfolder && group.folderPath ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void navigatePane(paneId, group.folderPath!)}
              className="h-6 text-[11px] text-muted-foreground hover:text-foreground"
            >
              进入目录
            </Button>
          ) : null
        }
        collapsedKeys={collapsedGroups}
        onToggleGroupCollapsed={toggleGroupCollapsed}
        viewMode={pane.viewMode}
        onViewModeChange={mode => updatePane(paneId, { viewMode: mode })}
        viewDataAttrPrefix="data-lf-files"
        viewDataAttrValue={paneId}
        cardSize={pane.cardSize}
        onCardSizeChange={size => updatePane(paneId, { cardSize: size })}
        cardSizeRange={{ min: 96, max: 256, step: 16 }}
        cardSizeDataAttr={{ 'data-lf-files-grid-size': paneId }}
        filter={{
          value: pane.filterQuery,
          onChange: value => updatePane(paneId, { filterQuery: value }),
          placeholder: '筛选本目录… (Ctrl+F)',
          ariaLabel: '筛选文件名',
          dataAttr: { 'data-lf-files-filter': paneId },
        }}
        category={{
          value: pane.categoryFilter,
          onChange: value =>
            updatePane(paneId, { categoryFilter: value as CategoryFilter }),
          options: CATEGORY_FILTER_OPTIONS,
          dataAttr: { 'data-lf-files-category': paneId },
        }}
        extraFilters={
          <>
            <CollectionIconMenu
              icon={Star}
              label="按星级筛选"
              value={String(pane.minRating)}
              onChange={value => updatePane(paneId, { minRating: Number(value) })}
              options={RATING_FILTER_OPTIONS}
              dataAttr={{ 'data-lf-files-rating-filter': paneId }}
            />

            {pane.mode === 'directory' ? (
              <Button
                variant={pane.showHidden ? 'secondary' : 'ghost'}
                size="icon-xs"
                data-lf-files-hidden-toggle={paneId}
                aria-label={pane.showHidden ? '隐藏点文件' : '显示隐藏文件'}
                aria-pressed={pane.showHidden}
                title={pane.showHidden ? '已显示隐藏文件' : '已隐藏点文件'}
                onClick={() => void setShowHidden(paneId, !pane.showHidden)}
              >
                {pane.showHidden ? <Eye size={13} /> : <EyeOff size={13} />}
              </Button>
            ) : null}
          </>
        }
        groupBy={{
          value: pane.groupBy,
          onChange: value => void setGroupBy(paneId, value as GroupBy),
          dataAttr: { 'data-lf-files-groupby': paneId },
        }}
        sort={{
          value: pane.sortBy,
          onChange: value => updatePane(paneId, { sortBy: value as SortBy }),
          options: SORT_OPTIONS,
          dir: pane.sortDir,
          onDirChange: dir => updatePane(paneId, { sortDir: dir }),
          dataAttr: { 'data-lf-files-sortby': paneId },
          dirDataAttr: { 'data-lf-files-sortdir': paneId },
        }}
        actions={
          <>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              title="新建文件夹 (Ctrl+Shift+N)"
              aria-label="新建文件夹"
              data-lf-files-new-folder={paneId}
              disabled={pane.mode === 'tag' || pane.archiveOnly}
              onClick={() => ops.requestNewFolder()}
            >
              <FolderPlus size={14} />
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              title="新建文件"
              aria-label="新建文件"
              data-lf-files-new-file={paneId}
              disabled={pane.mode === 'tag' || pane.archiveOnly}
              onClick={() => ops.requestNewFile()}
            >
              <FilePlus2 size={14} />
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              title="搜索文件 · 可选含子目录"
              aria-label="搜索文件"
              data-lf-files-search={paneId}
              onClick={() => ops.requestSearch(
                pane.searchRoot ?? undefined,
                pane.searchQuery ?? (pane.filterQuery || undefined),
                paneId,
              )}
            >
              <Search size={14} />
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              title={allCollapsed ? '展开全部分组' : '折叠全部分组'}
              aria-label={allCollapsed ? '展开全部分组' : '折叠全部分组'}
              onClick={() => toggleAllGroups(!allCollapsed)}
            >
              {allCollapsed ? <ChevronsUpDown size={14} /> : <ChevronsDownUp size={14} />}
            </Button>
            {paneId === 'left' ? <FilesExtensionSlot point="toolbar" /> : null}
          </>
        }
        banner={
          pane.error || (pane.mode === 'tag' && pane.missingPaths.length > 0) ? (
            <div className="space-y-1 border-b border-border px-3 py-2">
              {pane.error ? (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  <span className="truncate">{pane.error}</span>
                  <Button variant="outline" size="xs" onClick={() => void refreshPane(paneId)}>
                    重试
                  </Button>
                </div>
              ) : null}
              {pane.mode === 'tag' && pane.missingPaths.length > 0 ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  <div className="flex items-center gap-2">
                    <AlertTriangle size={14} className="shrink-0" />
                    <span>有 {pane.missingPaths.length} 个带该标签的文件在磁盘上已移动或删除</span>
                  </div>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => void pruneMissingTaggedFiles(paneId)}
                  >
                    清理失效记录
                  </Button>
                </div>
              ) : null}
              {paneId === 'left' ? <FilesExtensionSlot point="banner" /> : null}
            </div>
          ) : paneId === 'left' ? (
            <FilesExtensionSlot
              point="banner"
              wrap={children => (
                <div className="space-y-1 border-b border-border px-3 py-2">{children}</div>
              )}
            />
          ) : null
        }
        loading={pane.loading && pane.entries.length === 0}
        skeletonCount={8}
        listRowHeight={34}
        listHeader={
          pane.viewMode === 'list' ? (
            <div
              data-lf-files-list-header={paneId}
              className="grid grid-cols-[1fr_140px_76px_76px_120px] items-center gap-2 rounded-t-lg border border-border border-b-0 bg-muted/40 px-3 py-1.5 text-[11px] font-medium text-muted-foreground"
            >
              <span>名称</span>
              <span>标记</span>
              <span>类型</span>
              <span className="text-right">大小</span>
              <span className="text-right">修改时间</span>
            </div>
          ) : null
        }
        emptyTitle={emptyTitle}
        emptyDescription={emptyDescription}
        emptyState={
          <Empty className="my-auto border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FolderOpen size={22} />
              </EmptyMedia>
              <EmptyTitle className="text-base">{emptyTitle}</EmptyTitle>
              <EmptyDescription className="text-xs">{emptyDescription}</EmptyDescription>
            </EmptyHeader>
            {hasFilter ? (
              <EmptyContent>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updatePane(paneId, { filterQuery: '', categoryFilter: 'all', minRating: 0 })
                  }
                >
                  清除筛选条件
                </Button>
              </EmptyContent>
            ) : null}
          </Empty>
        }
        scrollDataAttr={{ 'data-lf-files-viewport': paneId }}
        scrollToItemKey={pane.selectedPath}
        metaHeight={56}
        getRestoredScrollTop={restoredScroll}
        onViewportScroll={rememberScroll}
        resetKey={`${pane.path}:${pane.mode}:${pane.historyIndex}:${pane.groupBy}:${pane.viewMode}`}
      />
    </section>
  )
})
