import * as React from 'react'
import {
  CollectionBrowser,
  type CollectionItemRenderLayout,
} from '@folio/base-collection-ui/client'
import type { FrameViewProps } from '@folio/base-contract'
import { rpcCall } from '@folio/base-contract/rpc'
import {
  AlertTriangle,
  ArrowDownAZ,
  ArrowLeft,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  ExternalLink,
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileText,
  FileType,
  FileVideo,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Layers,
  RefreshCw,
  Bookmark,
  Trash2,
  Shapes,
} from 'lucide-react'
import {
  Badge,
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  cn,
  useFolioFileDrag,
  type FolioFileDragController,
} from '@folio/base-ui-kit/client'
import { useProjectFileThumbRevision, useProjects, useProjectsSelection } from '../context.js'
import { projectFileDragTarget } from '../drag.js'
import {
  buildProjectFileGroups,
  buildProjectThumbUrl,
  categoryLabel,
  formatBytes,
  formatDateTime,
} from '../format.js'
import type {
  CategoryFilter,
  FileGroupBy,
  FileSortKey,
  ProjectFileEntry,
  ProjectFolderGroup,
  ProjectSummary,
} from '../types.js'
import { LazyThumbImage } from './LazyThumbImage.js'
import { ProjectsOverview } from './ProjectsOverview.js'

const CATEGORY_FILTER_OPTIONS = [
  { value: 'all', label: '全部分类', icon: Shapes },
  { value: 'image', label: '图片', icon: FileImage },
  { value: 'design', label: '设计工程', icon: Layers },
  { value: 'video', label: '视频', icon: FileVideo },
  { value: 'document', label: '文档', icon: FileText },
  { value: 'audio', label: '音频', icon: FileAudio },
  { value: 'code', label: '代码', icon: FileCode2 },
  { value: 'archive', label: '压缩包', icon: FileArchive },
  { value: 'other', label: '其他', icon: File },
] as const

const SORT_OPTIONS = [
  { value: 'name', label: '按名称', icon: ArrowDownAZ },
  { value: 'mtime', label: '按修改时间', icon: Clock },
  { value: 'size', label: '按文件大小', icon: HardDrive },
  { value: 'type', label: '按文件类型', icon: FileType },
] as const

interface ProjectFileCardProps {
  readonly project: ProjectSummary | null
  readonly file: ProjectFileEntry
  readonly tags: readonly string[]
  readonly layout: CollectionItemRenderLayout
  readonly drag: FolioFileDragController
  readonly isSelected: boolean
  readonly onSelect: (file: ProjectFileEntry) => void
  readonly onDoubleClick: (file: ProjectFileEntry) => void
  readonly onContextMenu: (file: ProjectFileEntry, clientX: number, clientY: number) => void
}

const ProjectFileCard = React.memo(function ProjectFileCard({
  project,
  file,
  tags,
  layout,
  drag,
  isSelected,
  onSelect,
  onDoubleClick,
  onContextMenu,
}: ProjectFileCardProps): React.ReactElement {
  const projectId = project?.id ?? ''
  const thumbRevision = useProjectFileThumbRevision(projectId, file.relPath)
  const thumbSrc = file.thumbSupported
    ? buildProjectThumbUrl(projectId, file.relPath, file.thumbKey, thumbRevision)
    : null
  // 缩略图只是卡片视觉，拖出去的是项目里（归档内）的原始文件。
  const dragTarget = React.useMemo(
    () => (project ? projectFileDragTarget(project, file) : null),
    [project, file],
  )
  const interactionProps = {
    type: 'button' as const,
    draggable: Boolean(dragTarget) && drag.enabled,
    'data-lf-project-card': file.relPath,
    onClick: () => onSelect(file),
    onDoubleClick: () => onDoubleClick(file),
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      if (dragTarget) drag.onPointerDown(dragTarget, event)
    },
    onPointerEnter: () => {
      if (dragTarget) drag.onPointerEnter(dragTarget)
    },
    onPointerLeave: () => {
      if (dragTarget) drag.onPointerLeave(dragTarget)
    },
    onDragStart: (event: React.DragEvent<HTMLButtonElement>) => {
      if (!dragTarget) {
        event.preventDefault()
        return
      }
      drag.onDragStart(dragTarget, event)
    },
    onDragEnd: () => {
      if (dragTarget) drag.onDragEnd(dragTarget)
    },
    onContextMenu: (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault()
      onSelect(file)
      onContextMenu(file, event.clientX, event.clientY)
    },
  }

  if (layout.mode === 'list') {
    return (
      <button
        {...interactionProps}
        className={cn(
          'grid h-full w-full grid-cols-[1fr_116px_76px_120px] items-center gap-2 rounded px-3 text-left text-xs transition-colors hover:bg-accent/50 focus-visible:outline-none',
          isSelected && 'bg-accent text-accent-foreground',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <LazyThumbImage
            src={thumbSrc}
            alt={file.name}
            category={file.category}
            ext={file.ext}
            compact
            fallbackIconSize={16}
            objectFit="contain"
            className="size-7 shrink-0"
          />
          <span className="truncate font-medium">{file.name}</span>
          {tags.length ? <span className="truncate text-[10px] text-primary">{tags.map(tag => `#${tag}`).join(' ')}</span> : null}
        </div>
        <span className="truncate text-[11px] text-muted-foreground">
          {categoryLabel(file.category)}
        </span>
        <span className="text-right text-[11px] tabular-nums text-muted-foreground">
          {formatBytes(file.size)}
        </span>
        <span className="text-right text-[11px] tabular-nums text-muted-foreground">
          {formatDateTime(file.mtimeMs)}
        </span>
      </button>
    )
  }

  return (
    <button
      {...interactionProps}
      className={cn(
        'group flex h-full w-full min-w-0 flex-col overflow-hidden rounded-lg border bg-card p-2 text-left transition-colors',
        isSelected
          ? 'border-primary ring-1 ring-primary/40'
          : 'border-border hover:border-primary/40',
      )}
    >
      <div className="relative min-h-0 w-full flex-1">
        <LazyThumbImage
          src={thumbSrc}
          alt={file.name}
          category={file.category}
          ext={file.ext}
          objectFit={layout.mode === 'grid' ? 'contain' : 'cover'}
          onAspectRatio={layout.reportAspectRatio}
          className="h-full w-full"
        />
      </div>
      <div className="mt-1.5 min-w-0">
        <div className="truncate text-xs font-medium" title={file.name}>
          {file.name}
        </div>
        {tags.length ? <div className="mt-0.5 truncate text-[10px] text-primary">{tags.map(tag => `#${tag}`).join(' ')}</div> : null}
        <div className="mt-0.5 flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
          <span>{categoryLabel(file.category)}</span>
          <span>{formatBytes(file.size)}</span>
        </div>
      </div>
    </button>
  )
})

export const ProjectsMain = React.memo(function ProjectsMain(props: FrameViewProps): React.ReactElement {
  const { overviewActive } = useProjects()
  return overviewActive ? <ProjectsOverview {...props} /> : <ProjectFilesView {...props} />
})

function ProjectFilesView(_props: FrameViewProps): React.ReactElement {
  const {
    libraries,
    selectedProject,
    interactions,
    detailLoading,
    projectManifest,
    fileSearchQuery,
    categoryFilter,
    viewMode,
    cardSize,
    groupBy,
    sortKey,
    sortDir,
    syncingProjectId,
    checkingProjectId,
    extensions,
    extensionContext,
    closeProject,
    setFileSearchQuery,
    setCategoryFilter,
    setViewMode,
    setCardSize,
    setGroupBy,
    setSortKey,
    setSortDir,
    pickAndAddLibrary,
    setAddDialogOpen,
    checkSelectedChanges,
    syncSelectedProject,
    revealPath,
    previewFile,
    openFile,
    openFileContextMenu,
  } = useProjects()
  const { selectedFile, selectFile } = useProjectsSelection()
  const fileDrag = useFolioFileDrag(interactions)
  const [fileTags, setFileTags] = React.useState<Record<string, string[]>>({})
  const [savedSearches, setSavedSearches] = React.useState<Array<{
    id: string; name: string; projectId: string; query: string; tag: string | null; category: string | null
  }>>([])
  const [activeSavedSearchId, setActiveSavedSearchId] = React.useState('')
  const [fileTagFilter, setFileTagFilter] = React.useState<string | null>(null)
  const [namingSearch, setNamingSearch] = React.useState(false)
  const [searchNameDraft, setSearchNameDraft] = React.useState('')

  React.useEffect(() => {
    setActiveSavedSearchId('')
    setFileTagFilter(null)
    let cancelled = false
    void rpcCall<{ fileTags: Record<string, Record<string, string[]>>; savedSearches: typeof savedSearches }>(
      'projects.organization.get', {},
    ).then(result => {
      if (cancelled) return
      setFileTags(result.fileTags[selectedProject?.id ?? ''] ?? {})
      setSavedSearches(result.savedSearches)
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [selectedProject?.id])

  React.useEffect(() => {
    const onTagsUpdated = (event: Event): void => {
      const detail = (event as CustomEvent<{ projectId: string; relPath: string; tags: string[] }>).detail
      if (detail?.projectId !== selectedProject?.id) return
      setFileTags(previous => ({ ...previous, [detail.relPath]: detail.tags }))
    }
    window.addEventListener('folio-project-file-tags-updated', onTagsUpdated)
    return () => window.removeEventListener('folio-project-file-tags-updated', onTagsUpdated)
  }, [selectedProject?.id])

  const filteredGroups = React.useMemo(
    () =>
      projectManifest
        ? buildProjectFileGroups(projectManifest.groups, {
            groupBy,
            query: fileSearchQuery,
            categoryFilter,
            sortKey,
            sortDir,
            fileTags,
            tagFilter: fileTagFilter,
          })
        : [],
    [projectManifest, fileSearchQuery, categoryFilter, groupBy, sortKey, sortDir, fileTags, fileTagFilter],
  )

  const availableFileTags = [...new Set(Object.values(fileTags).flat())].sort((a, b) => a.localeCompare(b))

  const saveCurrentSearch = async (nameInput: string): Promise<void> => {
    if (!selectedProject) return
    const name = nameInput.trim()
    if (!name) return
    const next = [...savedSearches, {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name, projectId: selectedProject.id, query: fileSearchQuery,
      tag: fileTagFilter, category: categoryFilter === 'all' ? null : categoryFilter,
    }]
    await rpcCall('projects.savedSearches.update', { searches: next })
    setSavedSearches(next)
    setActiveSavedSearchId(next[next.length - 1]!.id)
    setNamingSearch(false)
    setSearchNameDraft('')
  }

  const applySavedSearch = (id: string): void => {
    if (!id) {
      setActiveSavedSearchId('')
      return
    }
    const saved = savedSearches.find(item => item.id === id)
    if (!saved || saved.projectId !== selectedProject?.id) return
    setActiveSavedSearchId(id)
    setFileSearchQuery(saved.query)
    setCategoryFilter((saved.category ?? 'all') as CategoryFilter)
    setFileTagFilter(saved.tag)
  }

  const removeSavedSearch = async (): Promise<void> => {
    const next = savedSearches.filter(item => item.id !== activeSavedSearchId)
    await rpcCall('projects.savedSearches.update', { searches: next })
    setSavedSearches(next)
    setActiveSavedSearchId('')
  }

  const [collapsedGroups, setCollapsedGroups] = React.useState<Set<string>>(() => new Set())

  React.useEffect(() => {
    setCollapsedGroups(new Set())
  }, [selectedProject?.id])

  const toggleGroupCollapsed = React.useCallback((key: string): void => {
    setCollapsedGroups(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const allCollapsed =
    filteredGroups.length > 0 && filteredGroups.every(group => collapsedGroups.has(group.relPath))

  const toggleAllGroups = React.useCallback(
    (collapse: boolean): void => {
      setCollapsedGroups(collapse ? new Set(filteredGroups.map(group => group.relPath)) : new Set())
    },
    [filteredGroups],
  )

  const handleCardDoubleClick = React.useCallback(
    (file: ProjectFileEntry): void => {
      // 双击一律交给系统 Quick Look：图片看大图，文档/视频看内容，不再用内置查看器。
      void previewFile(file)
    },
    [previewFile],
  )

  const selectedRelPath = selectedFile?.relPath ?? null
  const activeProject = selectedProject

  const renderFile = React.useCallback(
    (file: ProjectFileEntry, layout: CollectionItemRenderLayout): React.ReactElement => (
      <ProjectFileCard
        project={activeProject}
        file={file}
        tags={fileTags[file.relPath] ?? []}
        layout={layout}
        drag={fileDrag}
        isSelected={selectedRelPath === file.relPath}
        onSelect={selectFile}
        onDoubleClick={handleCardDoubleClick}
        onContextMenu={openFileContextMenu}
      />
    ),
    [activeProject, fileDrag, fileTags, selectedRelPath, selectFile, handleCardDoubleClick, openFileContextMenu],
  )

  if (libraries.length === 0) {
    return (
      <div data-lf-projects-main="" className="flex h-full items-center justify-center p-6">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FolderOpen size={24} />
            </EmptyMedia>
            <EmptyTitle>尚未导入项目库</EmptyTitle>
            <EmptyDescription>
              添加本地归档根目录后，工作台会在后台扫描项目并生成就地缓存与缩略图。
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <div className="flex items-center gap-2">
              <Button onClick={() => void pickAndAddLibrary()}>
                <FolderPlus size={15} className="mr-1.5" />
                选择文件夹添加库
              </Button>
              <Button variant="outline" onClick={() => setAddDialogOpen(true)}>
                输入路径
              </Button>
            </div>
          </EmptyContent>
        </Empty>
      </div>
    )
  }

  if (!selectedProject) {
    return (
      <div data-lf-projects-main="" className="flex h-full items-center justify-center p-6">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>请从左侧选择一个项目</EmptyTitle>
            <EmptyDescription>选中项目后可按文件夹分组浏览卡片与预览文件。</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  const isChecking = checkingProjectId === selectedProject.id
  const isSyncing = syncingProjectId === selectedProject.id

  return (
    <div
      data-lf-projects-main=""
      className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden"
    >
      <CollectionBrowser<ProjectFolderGroup, ProjectFileEntry>
        groups={filteredGroups}
        getGroupKey={group => group.relPath}
        getGroupItems={group => group.files}
        getGroupTitle={group => group.name}
        getGroupMeta={group =>
          `${group.fileCount} 项 · ${formatBytes(group.totalBytes)}`
        }
        hasHeader={group => Boolean(group.name)}
        getItemKey={file => file.relPath}
        getItemAspectKey={file => `projects:${selectedProject.id}:${file.relPath}`}
        getItemAspect={file => (file.category === 'image' ? 1 : 1.25)}
        renderItem={(file, _group, layout) => renderFile(file, layout)}
        collapsedKeys={collapsedGroups}
        onToggleGroupCollapsed={toggleGroupCollapsed}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        viewDataAttrPrefix="data-lf-projects"
        cardSize={cardSize}
        onCardSizeChange={setCardSize}
        cardSizeDataAttr={{ 'data-lf-projects-card-size': '' }}
        filter={{
          value: fileSearchQuery,
          onChange: setFileSearchQuery,
          placeholder: '搜当前项目文件…',
          ariaLabel: '筛选项目文件',
          dataAttr: { 'data-lf-projects-filter': '' },
        }}
        category={{
          value: categoryFilter,
          onChange: value => setCategoryFilter(value as CategoryFilter),
          options: CATEGORY_FILTER_OPTIONS,
          dataAttr: { 'data-lf-projects-category': '' },
        }}
        groupBy={{
          value: groupBy,
          onChange: value => setGroupBy(value as FileGroupBy),
          dataAttr: { 'data-lf-projects-groupby': '' },
        }}
        sort={{
          value: sortKey,
          onChange: value => setSortKey(value as FileSortKey),
          options: SORT_OPTIONS,
          dir: sortDir,
          onDirChange: setSortDir,
          dataAttr: { 'data-lf-projects-sortby': '' },
          dirDataAttr: { 'data-lf-projects-sortdir': '' },
        }}
        leading={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-7 w-7 shrink-0"
              title="返回项目卡片"
              aria-label="返回项目卡片"
              onClick={closeProject}
            >
              <ArrowLeft size={15} />
            </Button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-semibold">{selectedProject.name}</h2>
                {selectedProject.projectType ? (
                  <Badge variant="secondary" className="text-[11px]">
                    {selectedProject.projectType}
                  </Badge>
                ) : null}
                {extensions.map(ext => (
                  <React.Fragment key={ext.id}>
                    {ext.renderProjectBadges?.(selectedProject, 'header')}
                  </React.Fragment>
                ))}
              </div>
              <p className="max-w-64 truncate text-[11px] text-muted-foreground">
                {selectedProject.path}
              </p>
            </div>
          </div>
        }
        actions={
          <>
            {namingSearch ? (
              <form className="flex items-center gap-1" onSubmit={event => {
                event.preventDefault()
                void saveCurrentSearch(searchNameDraft)
              }}>
                <input autoFocus value={searchNameDraft} onChange={event => setSearchNameDraft(event.target.value)} placeholder="集合名称" className="h-7 w-28 rounded-md border border-input bg-background px-2 text-xs" />
                <Button type="submit" size="sm" className="h-7" disabled={!searchNameDraft.trim()}>保存</Button>
                <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={() => { setNamingSearch(false); setSearchNameDraft('') }}>取消</Button>
              </form>
            ) : null}
            <select
              aria-label="智能集合"
              className="h-7 max-w-40 rounded-md border border-input bg-background px-2 text-xs"
              value={activeSavedSearchId}
              onChange={event => applySavedSearch(event.target.value)}
            >
              <option value="">智能集合</option>
              {savedSearches.filter(item => item.projectId === selectedProject.id).map(item => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
            <select aria-label="按文件标签筛选" className="h-7 max-w-36 rounded-md border border-input bg-background px-2 text-xs" value={fileTagFilter ?? ''} onChange={event => setFileTagFilter(event.target.value || null)}>
              <option value="">全部标签</option>
              {availableFileTags.map(tag => <option key={tag} value={tag}>{tag}</option>)}
            </select>
            <Button type="button" size="icon-xs" variant="ghost" title="保存当前搜索为智能集合" aria-label="保存当前搜索为智能集合" onClick={() => setNamingSearch(true)}>
              <Bookmark size={14} />
            </Button>
            {activeSavedSearchId ? <Button type="button" size="icon-xs" variant="ghost" title="删除智能集合" aria-label="删除智能集合" onClick={() => void removeSavedSearch()}><Trash2 size={14} /></Button> : null}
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
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={isChecking || isSyncing}
              onClick={() => void checkSelectedChanges()}
            >
              <RefreshCw size={13} className={cn('mr-1', isChecking && 'animate-spin')} />
              检测变更
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              title="在资源管理器中打开项目目录"
              aria-label="在资源管理器中打开项目目录"
              onClick={() => void revealPath()}
            >
              <ExternalLink size={14} />
            </Button>
            {extensions.map(ext => (
              <React.Fragment key={ext.id}>
                {ext.renderToolbarActions?.(extensionContext)}
              </React.Fragment>
            ))}
          </>
        }
        banner={
          selectedProject.hasChanges ? (
            <div
              data-lf-projects-change-banner=""
              className="flex items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs"
            >
              <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
                <AlertTriangle size={14} className="shrink-0" />
                <span>
                  检测到项目文件变更：+{selectedProject.changeSummary.added} 新增 · ~
                  {selectedProject.changeSummary.modified} 修改 · -
                  {selectedProject.changeSummary.removed} 删除
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {extensions.map(ext => (
                  <React.Fragment key={ext.id}>
                    {ext.renderChangeBannerActions?.(extensionContext)}
                  </React.Fragment>
                ))}
                <Button
                  size="sm"
                  className="h-7 text-xs"
                  disabled={isSyncing}
                  onClick={() => void syncSelectedProject()}
                >
                  {isSyncing ? '正在更新…' : '立即增量更新'}
                </Button>
              </div>
            </div>
          ) : null
        }
        loading={detailLoading && !projectManifest}
        emptyState={
          <Empty>
            <EmptyHeader>
              <EmptyTitle>没有匹配的文件</EmptyTitle>
              <EmptyDescription>尝试清空搜索关键词或切换文件分类筛选。</EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
        listRowHeight={36}
        listHeader={
          viewMode === 'list' ? (
            <div
              data-lf-projects-list-header=""
              className="grid grid-cols-[1fr_116px_76px_120px] items-center gap-2 rounded-t-lg border border-border border-b-0 bg-muted/40 px-3 py-1.5 text-[11px] font-medium text-muted-foreground"
            >
              <span>名称</span>
              <span>类型</span>
              <span className="text-right">大小</span>
              <span className="text-right">修改时间</span>
            </div>
          ) : null
        }
        scrollDataAttr={{ 'data-lf-projects-scroll-container': '' }}
        metaHeight={64}
        resetKey={`${selectedProject.id}:${groupBy}:${viewMode}`}
      />
    </div>
  )
}
