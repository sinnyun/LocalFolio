import * as React from 'react'
import {
  type LightboxState,
  useLightboxState,
} from '@folio/base-collection-ui/client'
import type {
  FolioInteractionsService,
  FolioProjectsUiService,
  FrameProviderProps,
  InvalidateEvent,
  ProjectsUiExtension,
  ProjectsUiExtensionContext,
  ProjectsUiFileInfo,
  TaskSnapshot,
} from '@folio/base-contract'
import {
  rpcCall,
  useActionQuery,
  useFolioInvalidate,
  useFolioTopic,
} from '@folio/base-contract/rpc'
import { copyTextToClipboard } from '@folio/base-metadata-ui/client'
import { useFolioTasks } from '@folio/base-tasks-ui/client'
import { useProjectsExtensions } from './extension-registry.js'
import { buildProjectMediaUrl, filterProjects, sortProjects } from './format.js'
import {
  mergeLibraryIndex,
  mergeProjectManifest,
  patchLibraryInIndex,
  patchProjectSummaryInIndex,
} from './merge.js'
import type {
  AiExtractionOutput,
  AiStatusResult,
  CardZoom,
  CategoryFilter,
  FileGroupBy,
  FileSortKey,
  FileViewMode,
  LibraryIndex,
  LibraryRoot,
  ProjectAiSamplePreview,
  ProjectCheckResult,
  ProjectDetailResult,
  ProjectFileEntry,
  ProjectManifest,
  ProjectSummary,
  SortDir,
  SortMode,
} from './types.js'

const FILE_VIEW_PREFS_KEY = 'folio.projects.ui.v1'
const SELF_APPLY_GRACE_MS = 1800

interface PersistedFileViewPrefs {
  readonly viewMode?: FileViewMode
  readonly cardSize?: number
  readonly groupBy?: FileGroupBy
  readonly sortKey?: FileSortKey
  readonly sortDir?: SortDir
}

interface FileViewPrefs extends Required<PersistedFileViewPrefs> {}

function readFileViewPrefs(): FileViewPrefs {
  const defaults: FileViewPrefs = {
    viewMode: 'grid',
    cardSize: 176,
    groupBy: 'folder',
    sortKey: 'name',
    sortDir: 'asc',
  }
  if (typeof window === 'undefined') return defaults
  try {
    const raw = window.localStorage.getItem(FILE_VIEW_PREFS_KEY)
    if (!raw) return defaults
    const parsed = JSON.parse(raw) as PersistedFileViewPrefs
    return {
      viewMode:
        parsed.viewMode === 'waterfall' ||
        parsed.viewMode === 'equal' ||
        parsed.viewMode === 'list'
          ? parsed.viewMode
          : 'grid',
      cardSize:
        typeof parsed.cardSize === 'number' && parsed.cardSize >= 96 && parsed.cardSize <= 320
          ? parsed.cardSize
          : defaults.cardSize,
      groupBy:
        parsed.groupBy === 'none' ||
        parsed.groupBy === 'time' ||
        parsed.groupBy === 'type' ||
        parsed.groupBy === 'name'
          ? parsed.groupBy
          : 'folder',
      sortKey:
        parsed.sortKey === 'mtime' || parsed.sortKey === 'size' || parsed.sortKey === 'type'
          ? parsed.sortKey
          : 'name',
      sortDir: parsed.sortDir === 'desc' ? 'desc' : 'asc',
    }
  } catch {
    return defaults
  }
}

function writeFileViewPrefs(prefs: PersistedFileViewPrefs): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(FILE_VIEW_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // ignore quota / storage errors
  }
}

export interface ProjectsTasksContextValue {
  readonly tasks: readonly TaskSnapshot[]
  readonly activeTask: TaskSnapshot | null
  readonly recentFinishedTask: TaskSnapshot | null
  pauseTask(taskId: string): Promise<void>
  resumeTask(taskId: string): Promise<void>
  stopTask(taskId: string): Promise<void>
  cancelTask(taskId: string): Promise<void>
  clearFinishedTasks(): Promise<void>
}

interface ProjectsTaskActionsValue {
  trackTask(snapshot: TaskSnapshot): void
  setOnTaskCompleted(handler: ((task: TaskSnapshot) => void) | null): void
}

export interface ProjectsSelectionContextValue {
  readonly selectedFile: ProjectFileEntry | null
  selectFile(file: ProjectFileEntry | null): void
}

interface ProjectsSelectionBridgeActions {
  readonly setSelectedFile: React.Dispatch<React.SetStateAction<ProjectFileEntry | null>>
}

interface ProjectsThumbRevisionsApi {
  getRevision(projectId: string, relPath: string): string | undefined
  subscribe(key: string, listener: () => void): () => void
  bumpRevisions(projectId: string, relPaths: readonly string[], rev: string): void
}

export interface ProjectsContextValue {
  readonly indexLoading: boolean
  readonly indexError: string | null
  readonly libraries: readonly LibraryRoot[]
  readonly activeLibraryId: string
  readonly activeLibrary: LibraryRoot | null
  readonly projects: readonly ProjectSummary[]
  readonly filteredProjects: readonly ProjectSummary[]
  readonly allProjects: readonly ProjectSummary[]
  readonly availableTags: readonly string[]
  readonly overviewActive: boolean
  readonly overviewShowAll: boolean
  readonly overviewScopeProjects: readonly ProjectSummary[]
  readonly overviewProjects: readonly ProjectSummary[]
  readonly overviewAvailableTags: readonly string[]
  readonly overviewSearchQuery: string
  readonly overviewTagFilter: string | null
  readonly overviewOnlyChanged: boolean
  readonly overviewCardZoom: CardZoom
  readonly overviewSortMode: SortMode
  readonly selectedProjectId: string | null
  readonly selectedProject: ProjectSummary | null
  readonly thumbnailRevision: string | undefined
  readonly detailLoading: boolean
  readonly projectManifest: ProjectManifest | null
  readonly searchQuery: string
  readonly tagFilter: string | null
  readonly onlyChanged: boolean
  readonly fileSearchQuery: string
  readonly categoryFilter: CategoryFilter
  readonly viewMode: FileViewMode
  readonly cardSize: number
  readonly groupBy: FileGroupBy
  readonly sortKey: FileSortKey
  readonly sortDir: SortDir
  readonly addDialogOpen: boolean
  readonly syncingProjectId: string | null
  readonly checkingProjectId: string | null
  readonly extractingProjectId: string | null
  readonly aiStatus: AiStatusResult | null
  readonly aiApplyCover: boolean
  readonly batchMode: boolean
  readonly selectedProjectIds: ReadonlySet<string>
  readonly extensions: readonly ProjectsUiExtension[]
  readonly extensionContext: ProjectsUiExtensionContext
  readonly lightbox: LightboxState
  setActiveLibraryId(libraryId: string): void
  showAllProjects(): void
  selectLibrary(libraryId: string): void
  openProject(projectId: string): void
  closeProject(): void
  selectProject(projectId: string | null): void
  setOverviewSearchQuery(q: string): void
  setOverviewTagFilter(tag: string | null): void
  setOverviewOnlyChanged(only: boolean): void
  setOverviewCardZoom(zoom: CardZoom): void
  setOverviewSortMode(mode: SortMode): void
  setSearchQuery(q: string): void
  setTagFilter(tag: string | null): void
  setOnlyChanged(only: boolean): void
  setFileSearchQuery(q: string): void
  setCategoryFilter(cat: CategoryFilter): void
  setViewMode(mode: FileViewMode): void
  setCardSize(size: number): void
  setGroupBy(groupBy: FileGroupBy): void
  setSortKey(key: FileSortKey): void
  setSortDir(dir: SortDir): void
  setAddDialogOpen(open: boolean): void
  pickAndAddLibrary(): Promise<void>
  addLibraryByPath(rootPath: string, name?: string): Promise<boolean>
  rescanLibrary(libraryId?: string): Promise<void>
  removeLibrary(libraryId: string): Promise<void>
  checkSelectedChanges(): Promise<void>
  syncSelectedProject(): Promise<void>
  updateProjectMeta(patch: {
    readonly summary?: string
    readonly projectType?: string
    readonly tags?: readonly string[]
    readonly coverRelPath?: string | null
  }): Promise<void>
  openFile(file: ProjectFileEntry): Promise<void>
  revealPath(relPath?: string): Promise<void>
  openLightboxForFile(file: ProjectFileEntry): void
  setLightboxOpen(open: boolean): void
  setLightboxIndex(index: number): void
  setAiApplyCover(apply: boolean): void
  previewSelectedAiSample(): Promise<ProjectAiSamplePreview | null>
  extractSelectedWithAi(applyCover?: boolean): Promise<void>
  /** 只清空 AI 内容层，人工标签/摘要与技术元信息保持不动。 */
  clearSelectedAiContent(): Promise<void>
  extractBatchWithAi(opts?: {
    readonly libraryId?: string
    readonly projectIds?: readonly string[]
    readonly onlyUnextracted?: boolean
    readonly applyCover?: boolean
  }): Promise<void>
  batchTagProjects(
    projectIds: readonly string[],
    addTags: readonly string[],
    removeTags?: readonly string[],
  ): Promise<number>
  batchSyncProjects(opts?: {
    readonly libraryId?: string
    readonly projectIds?: readonly string[]
    readonly onlyChanged?: boolean
  }): Promise<void>
  toggleBatchMode(): void
  toggleProjectChecked(projectId: string): void
  selectAllFilteredProjects(): void
  selectAllOverviewProjects(): void
  clearCheckedProjects(): void
  openFileContextMenu(file: ProjectFileEntry, clientX: number, clientY: number): void
  openProjectContextMenu(project: ProjectSummary, clientX: number, clientY: number): void
  refreshIndex(): Promise<void>
}

const ProjectsContext = React.createContext<ProjectsContextValue | null>(null)
const ProjectsTasksContext = React.createContext<ProjectsTasksContextValue | null>(null)
const ProjectsTaskActionsContext = React.createContext<ProjectsTaskActionsValue | null>(null)
const ProjectsSelectionContext = React.createContext<ProjectsSelectionContextValue | null>(null)
const ProjectsSelectionBridgeContext = React.createContext<ProjectsSelectionBridgeActions | null>(null)
const ProjectsThumbRevisionsContext = React.createContext<ProjectsThumbRevisionsApi | null>(null)

export function useProjects(): ProjectsContextValue {
  const ctx = React.useContext(ProjectsContext)
  if (!ctx) {
    throw new Error('useProjects must be used inside ProjectsProvider')
  }
  return ctx
}

export function useProjectsTasks(): ProjectsTasksContextValue {
  const ctx = React.useContext(ProjectsTasksContext)
  if (!ctx) {
    throw new Error('useProjectsTasks must be used inside ProjectsProvider')
  }
  return ctx
}

export function useProjectsSelection(): ProjectsSelectionContextValue {
  const ctx = React.useContext(ProjectsSelectionContext)
  if (!ctx) {
    throw new Error('useProjectsSelection must be used inside ProjectsProvider')
  }
  return ctx
}

export function useProjectFileThumbRevision(
  projectId: string | undefined,
  relPath: string | undefined,
): string | undefined {
  const api = React.useContext(ProjectsThumbRevisionsContext)
  const key = projectId && relPath ? `${projectId}\0${relPath}` : ''
  const subscribe = React.useCallback(
    (onStoreChange: () => void) => {
      if (!api || !key) return () => {}
      return api.subscribe(key, onStoreChange)
    },
    [api, key],
  )
  const getSnapshot = React.useCallback(
    () => (api && projectId && relPath ? api.getRevision(projectId, relPath) : undefined),
    [api, projectId, relPath],
  )
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export interface ProjectsProviderProps extends FrameProviderProps {
  readonly getInteractions?: () => FolioInteractionsService | undefined
  readonly projectsUiService?: FolioProjectsUiService
}

const EMPTY_INDEX: LibraryIndex = { version: 1, libraries: [], projects: [] }

function ProjectsTasksBridge({
  children,
}: {
  readonly children: React.ReactNode
}): React.ReactElement {
  const onTaskCompletedRef = React.useRef<((task: TaskSnapshot) => void) | null>(null)

  const {
    tasks,
    activeTask,
    recentFinishedTask,
    trackTask,
    pauseTask,
    resumeTask,
    stopTask,
    cancelTask,
    clearFinishedTasks,
  } = useFolioTasks({
    scopes: ['projects', 'thumbs-eagle'],
    onTaskCompleted: snap => {
      onTaskCompletedRef.current?.(snap)
    },
  })

  const setOnTaskCompleted = React.useCallback(
    (handler: ((task: TaskSnapshot) => void) | null) => {
      onTaskCompletedRef.current = handler
    },
    [],
  )

  const taskActionsValue = React.useMemo<ProjectsTaskActionsValue>(
    () => ({ trackTask, setOnTaskCompleted }),
    [trackTask, setOnTaskCompleted],
  )

  const tasksValue = React.useMemo<ProjectsTasksContextValue>(
    () => ({
      tasks,
      activeTask,
      recentFinishedTask,
      pauseTask,
      resumeTask,
      stopTask,
      cancelTask,
      clearFinishedTasks: () => clearFinishedTasks(),
    }),
    [
      tasks,
      activeTask,
      recentFinishedTask,
      pauseTask,
      resumeTask,
      stopTask,
      cancelTask,
      clearFinishedTasks,
    ],
  )

  return (
    <ProjectsTaskActionsContext.Provider value={taskActionsValue}>
      <ProjectsTasksContext.Provider value={tasksValue}>{children}</ProjectsTasksContext.Provider>
    </ProjectsTaskActionsContext.Provider>
  )
}

function ProjectsSelectionBridge({
  children,
}: {
  readonly children: React.ReactNode
}): React.ReactElement {
  const [selectedFile, setSelectedFile] = React.useState<ProjectFileEntry | null>(null)
  const selectionValue = React.useMemo<ProjectsSelectionContextValue>(
    () => ({ selectedFile, selectFile: setSelectedFile }),
    [selectedFile],
  )
  const actionsValue = React.useMemo<ProjectsSelectionBridgeActions>(
    () => ({ setSelectedFile }),
    [],
  )
  return (
    <ProjectsSelectionBridgeContext.Provider value={actionsValue}>
      <ProjectsSelectionContext.Provider value={selectionValue}>
        {children}
      </ProjectsSelectionContext.Provider>
    </ProjectsSelectionBridgeContext.Provider>
  )
}

const ProjectsDataProvider = React.memo(function ProjectsDataProvider({
  children,
  getInteractions,
  projectsUiService,
}: ProjectsProviderProps): React.ReactElement {
  const taskActions = React.useContext(ProjectsTaskActionsContext)!
  const { trackTask, setOnTaskCompleted } = taskActions
  const { setSelectedFile } = React.useContext(ProjectsSelectionBridgeContext)!

  const extensions = useProjectsExtensions(projectsUiService)
  const interactions = React.useMemo(() => getInteractions?.(), [getInteractions])
  const notify = React.useCallback(
    (msg: string, ok = true) => {
      interactions?.notify(msg, ok)
    },
    [interactions],
  )

  const {
    data: rawIndexData,
    isLoading: indexLoading,
    error: indexErrorObj,
    refetch: refetchIndex,
    setData: setIndexData,
  } = useActionQuery<LibraryIndex>(
    'projects.libraries.list',
    {},
    { autoInvalidate: false, mergeData: mergeLibraryIndex },
  )
  const indexData = rawIndexData ?? EMPTY_INDEX
  const { data: aiStatusData } = useActionQuery<AiStatusResult>(
    'projects.ai.status',
    {},
    { autoInvalidate: false },
  )

  const [activeLibraryId, setActiveLibraryId] = React.useState<string>('')
  const [selectedProjectId, setSelectedProjectId] = React.useState<string | null>(null)
  const selectedProjectIdRef = React.useRef<string | null>(null)
  selectedProjectIdRef.current = selectedProjectId

  const [projectManifest, setProjectManifest] = React.useState<ProjectManifest | null>(null)
  const [detailLoading, setDetailLoading] = React.useState(false)

  const [searchQuery, setSearchQuery] = React.useState('')
  const [tagFilter, setTagFilter] = React.useState<string | null>(null)
  const [onlyChanged, setOnlyChanged] = React.useState(false)
  const [fileSearchQuery, setFileSearchQuery] = React.useState('')
  const [categoryFilter, setCategoryFilter] = React.useState<CategoryFilter>('all')
  const [fileViewPrefs] = React.useState<FileViewPrefs>(() => readFileViewPrefs())
  const [viewMode, setViewMode] = React.useState<FileViewMode>(fileViewPrefs.viewMode)
  const [cardSize, setCardSize] = React.useState(fileViewPrefs.cardSize)
  const [groupBy, setGroupBy] = React.useState<FileGroupBy>(fileViewPrefs.groupBy)
  const [sortKey, setSortKey] = React.useState<FileSortKey>(fileViewPrefs.sortKey)
  const [sortDir, setSortDir] = React.useState<SortDir>(fileViewPrefs.sortDir)
  const [addDialogOpen, setAddDialogOpen] = React.useState(false)
  const [syncingProjectId, setSyncingProjectId] = React.useState<string | null>(null)
  const [checkingProjectId, setCheckingProjectId] = React.useState<string | null>(null)
  const [extractingProjectId, setExtractingProjectId] = React.useState<string | null>(null)
  const [aiApplyCover, setAiApplyCover] = React.useState(true)
  const [batchMode, setBatchMode] = React.useState(false)
  const [selectedProjectIds, setSelectedProjectIds] = React.useState<Set<string>>(() => new Set())
  const [overviewShowAll, setOverviewShowAll] = React.useState(true)
  const [overviewSearchQuery, setOverviewSearchQuery] = React.useState('')
  const [overviewTagFilter, setOverviewTagFilter] = React.useState<string | null>(null)
  const [overviewOnlyChanged, setOverviewOnlyChanged] = React.useState(false)
  const [overviewCardZoom, setOverviewCardZoom] = React.useState<CardZoom>('md')
  const [overviewSortMode, setOverviewSortMode] = React.useState<SortMode>('name')

  // Per-file thumbnail revision store: updating 1 file's thumb only re-renders that 1 card.
  const thumbRevsRef = React.useRef<Map<string, string>>(new Map())
  const thumbListenersRef = React.useRef<Map<string, Set<() => void>>>(new Map())
  const thumbRevApi = React.useMemo<ProjectsThumbRevisionsApi>(
    () => ({
      getRevision(projectId: string, relPath: string): string | undefined {
        return thumbRevsRef.current.get(`${projectId}\0${relPath}`)
      },
      subscribe(key: string, listener: () => void): () => void {
        let set = thumbListenersRef.current.get(key)
        if (!set) {
          set = new Set()
          thumbListenersRef.current.set(key, set)
        }
        set.add(listener)
        return () => {
          const cur = thumbListenersRef.current.get(key)
          if (!cur) return
          cur.delete(listener)
          if (cur.size === 0) thumbListenersRef.current.delete(key)
        }
      },
      bumpRevisions(projectId: string, relPaths: readonly string[], rev: string): void {
        for (const relPath of relPaths) {
          const key = `${projectId}\0${relPath}`
          thumbRevsRef.current.set(key, rev)
          const listeners = thumbListenersRef.current.get(key)
          if (listeners) {
            for (const listener of [...listeners]) listener()
          }
        }
      },
    }),
    [],
  )

  // Suppress redundant SSE refetch right after local RPC already returned the fresh summary/manifest.
  const selfAppliedRef = React.useRef<Map<string, number>>(new Map())
  const markSelfApplied = React.useCallback((target: string) => {
    selfAppliedRef.current.set(target, Date.now() + SELF_APPLY_GRACE_MS)
  }, [])
  const consumeSelfApplied = React.useCallback((target: string): boolean => {
    const until = selfAppliedRef.current.get(target)
    if (!until) return false
    selfAppliedRef.current.delete(target)
    return Date.now() <= until
  }, [])

  const {
    lightbox,
    openLightboxForItem,
    setLightboxOpen,
    setLightboxIndex,
  } = useLightboxState()

  React.useEffect(() => {
    writeFileViewPrefs({ viewMode, cardSize, groupBy, sortKey, sortDir })
  }, [viewMode, cardSize, groupBy, sortKey, sortDir])

  React.useEffect(() => {
    const libs = indexData.libraries
    if (libs.length === 0) {
      if (activeLibraryId !== '') setActiveLibraryId('')
      return
    }
    if (!activeLibraryId || !libs.some(l => l.id === activeLibraryId)) {
      setActiveLibraryId(libs[0]!.id)
    }
  }, [indexData.libraries, activeLibraryId])

  const libraryProjects = React.useMemo(() => {
    if (!activeLibraryId) return indexData.projects
    return indexData.projects.filter(p => p.libraryId === activeLibraryId)
  }, [indexData.projects, activeLibraryId])

  const availableTags = React.useMemo(() => {
    const set = new Set<string>()
    for (const p of libraryProjects) {
      for (const tag of p.tags) set.add(tag)
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [libraryProjects])

  const filteredProjects = React.useMemo(
    () => filterProjects(libraryProjects, searchQuery, tagFilter, onlyChanged),
    [libraryProjects, onlyChanged, tagFilter, searchQuery],
  )

  const overviewScopeProjects = React.useMemo(
    () => (overviewShowAll ? indexData.projects : libraryProjects),
    [overviewShowAll, indexData.projects, libraryProjects],
  )

  const overviewAvailableTags = React.useMemo(() => {
    const set = new Set<string>()
    for (const p of overviewScopeProjects) {
      for (const tag of p.tags) set.add(tag)
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [overviewScopeProjects])

  const overviewProjects = React.useMemo(
    () =>
      sortProjects(
        filterProjects(
          overviewScopeProjects,
          overviewSearchQuery,
          overviewTagFilter,
          overviewOnlyChanged,
        ),
        overviewSortMode,
      ),
    [
      overviewScopeProjects,
      overviewSearchQuery,
      overviewTagFilter,
      overviewOnlyChanged,
      overviewSortMode,
    ],
  )

  const showAllProjects = React.useCallback(() => {
    setOverviewShowAll(true)
  }, [])

  const selectLibrary = React.useCallback((libraryId: string) => {
    setActiveLibraryId(libraryId)
    setOverviewShowAll(false)
  }, [])

  const openProject = React.useCallback(
    (projectId: string) => {
      const project = indexData.projects.find(p => p.id === projectId)
      if (!project) return
      setActiveLibraryId(project.libraryId)
      setSelectedProjectId(projectId)
    },
    [indexData.projects],
  )

  const closeProject = React.useCallback(() => {
    setSelectedProjectId(null)
  }, [])

  React.useEffect(() => {
    if (!selectedProjectId) return
    if (!indexData.projects.some(p => p.id === selectedProjectId)) {
      setSelectedProjectId(null)
    }
  }, [indexData.projects, selectedProjectId])

  const selectedProject = React.useMemo(
    () => indexData.projects.find(p => p.id === selectedProjectId) ?? null,
    [indexData.projects, selectedProjectId],
  )

  const activeLibrary = React.useMemo(
    () => indexData.libraries.find(l => l.id === activeLibraryId) ?? null,
    [indexData.libraries, activeLibraryId],
  )

  const applyManifest = React.useCallback(
    (nextManifest: ProjectManifest) => {
      setProjectManifest(prev => mergeProjectManifest(prev, nextManifest))
      setSelectedFile(prev => {
        if (!prev) return null
        const match = nextManifest.groups.flatMap(g => g.files).find(f => f.relPath === prev.relPath)
        if (!match) return null
        return match.fingerprint === prev.fingerprint && match.thumbKey === prev.thumbKey ? prev : match
      })
    },
    [setSelectedFile],
  )

  const loadProjectDetail = React.useCallback(
    async (projectId: string, opts: { readonly silent?: boolean } = {}) => {
      if (!opts.silent) setDetailLoading(true)
      try {
        const res = await rpcCall<ProjectDetailResult>('projects.detail.get', { projectId })
        if (selectedProjectIdRef.current !== projectId) return
        applyManifest(res.manifest)
        setIndexData(prev => patchProjectSummaryInIndex(prev, projectId, res.summary))
      } catch (err) {
        if (!opts.silent) {
          setProjectManifest(null)
          notify(err instanceof Error ? err.message : '加载项目详情失败', false)
        }
      } finally {
        if (!opts.silent) setDetailLoading(false)
      }
    },
    [applyManifest, notify, setIndexData],
  )

  const refreshSingleProject = React.useCallback(
    async (projectId: string, opts: { readonly refreshOpenDetail?: boolean } = {}) => {
      try {
        const res = await rpcCall<{ summary?: ProjectSummary | null }>('projects.project.get', {
          projectId,
        })
        if (res && 'summary' in res && res.summary !== undefined) {
          setIndexData(prev => patchProjectSummaryInIndex(prev, projectId, res.summary ?? null))
        } else {
          await refetchIndex()
        }
      } catch {
        // Fallback to full index merge if single-project action is unavailable
        await refetchIndex()
      }
      if (opts.refreshOpenDetail !== false && selectedProjectIdRef.current === projectId) {
        await loadProjectDetail(projectId, { silent: true })
      }
    },
    [loadProjectDetail, refetchIndex, setIndexData],
  )

  const refreshSingleLibrary = React.useCallback(
    async (libraryId: string) => {
      try {
        const partial = await rpcCall<LibraryIndex>('projects.libraries.list', { libraryId })
        setIndexData(prev => patchLibraryInIndex(prev, libraryId, partial))
      } catch {
        await refetchIndex()
      }
    },
    [refetchIndex, setIndexData],
  )

  React.useEffect(() => {
    if (!selectedProjectId) {
      setProjectManifest(null)
      setSelectedFile(null)
      return
    }
    setSelectedFile(null)
    void loadProjectDetail(selectedProjectId)
  }, [selectedProjectId, loadProjectDetail, setSelectedFile])

  // Granular SSE invalidation: refresh only the affected project or library instead of the whole index.
  useFolioInvalidate((event: InvalidateEvent) => {
    if (event.scope === '*' || event.scope === 'all') {
      void refetchIndex()
      if (selectedProjectIdRef.current) {
        void loadProjectDetail(selectedProjectIdRef.current, { silent: true })
      }
      return
    }
    if (event.scope === 'projects') {
      const target = event.target
      if (!target) {
        void refetchIndex()
        if (selectedProjectIdRef.current) {
          void loadProjectDetail(selectedProjectIdRef.current, { silent: true })
        }
        return
      }
      if (consumeSelfApplied(target)) return
      if (target.startsWith('lib_')) {
        void refreshSingleLibrary(target)
        return
      }
      void refreshSingleProject(target, { refreshOpenDetail: true })
      return
    }
    if (event.scope === 'archive' && event.target) {
      if (event.target === selectedProjectIdRef.current) {
        void refreshSingleProject(event.target, { refreshOpenDetail: true })
      }
    }
  })

  // Granular per-file thumbnail cache updates: only bump the specific files whose thumbnails changed.
  useFolioTopic<{
    readonly projectId?: string
    readonly relPaths?: readonly string[]
  }>('thumbs:updated', payload => {
    if (!payload?.projectId || !Array.isArray(payload.relPaths) || payload.relPaths.length === 0) {
      return
    }
    thumbRevApi.bumpRevisions(payload.projectId, payload.relPaths, String(Date.now()))
  })

  React.useEffect(() => {
    setOnTaskCompleted(snap => {
      // Scan / AI / thumb-only tasks already report granular updates via invalidate/thumbs:updated.
      if (
        snap.queue === 'projects-scan' ||
        snap.queue === 'projects-ai' ||
        snap.queue === 'projects-thumbs' ||
        snap.scope === 'thumbs-eagle' ||
        snap.meta?.mode === 'archive-thumbs'
      ) {
        return
      }
      const projId = typeof snap.meta?.projectId === 'string' ? snap.meta.projectId : null
      if (projId) {
        void refreshSingleProject(projId, { refreshOpenDetail: true })
      } else {
        void refetchIndex()
        if (selectedProjectIdRef.current) {
          void loadProjectDetail(selectedProjectIdRef.current, { silent: true })
        }
      }
    })
    return () => setOnTaskCompleted(null)
  }, [loadProjectDetail, refetchIndex, refreshSingleProject, setOnTaskCompleted])

  const addLibraryByPath = React.useCallback(
    async (rootPath: string, name?: string): Promise<boolean> => {
      try {
        const res = await rpcCall<{ library: LibraryRoot; task: TaskSnapshot }>(
          'projects.libraries.add',
          { rootPath, name },
        )
        markSelfApplied(res.library.id)
        setActiveLibraryId(res.library.id)
        setOverviewShowAll(false)
        trackTask(res.task)
        setIndexData(prev => {
          const base = prev ?? EMPTY_INDEX
          const exists = base.libraries.some(l => l.id === res.library.id)
          return {
            ...base,
            libraries: exists
              ? base.libraries.map(l => (l.id === res.library.id ? res.library : l))
              : [...base.libraries, res.library],
          }
        })
        notify(`已添加项目库「${res.library.name}」，后台扫描中…`)
        return true
      } catch (err) {
        notify(err instanceof Error ? err.message : '添加项目库失败', false)
        return false
      }
    },
    [markSelfApplied, notify, setIndexData, trackTask],
  )

  const pickAndAddLibrary = React.useCallback(async () => {
    try {
      const pick = await rpcCall<{
        supported: boolean
        cancelled: boolean
        folderPath: string | null
      }>('projects.libraries.pickFolder', {})
      if (!pick.supported) {
        setAddDialogOpen(true)
        return
      }
      if (pick.cancelled || !pick.folderPath) return
      await addLibraryByPath(pick.folderPath)
    } catch {
      setAddDialogOpen(true)
    }
  }, [addLibraryByPath])

  const rescanLibrary = React.useCallback(
    async (libraryId?: string) => {
      const targetId = libraryId ?? activeLibraryId
      if (!targetId) return
      try {
        const res = await rpcCall<{ library: LibraryRoot; task: TaskSnapshot }>(
          'projects.libraries.rescan',
          { libraryId: targetId },
        )
        trackTask(res.task)
        notify(`已启动「${res.library.name}」变更扫描`)
      } catch (err) {
        notify(err instanceof Error ? err.message : '启动扫描失败', false)
      }
    },
    [activeLibraryId, notify, trackTask],
  )

  const removeLibrary = React.useCallback(
    async (libraryId: string) => {
      try {
        await rpcCall('projects.libraries.remove', { libraryId })
        markSelfApplied(libraryId)
        setIndexData(prev => {
          if (!prev) return prev
          return {
            ...prev,
            libraries: prev.libraries.filter(l => l.id !== libraryId),
            projects: prev.projects.filter(p => p.libraryId !== libraryId),
          }
        })
        notify('已从项目库列表移除（磁盘文件未改动）')
      } catch (err) {
        notify(err instanceof Error ? err.message : '移除项目库失败', false)
      }
    },
    [markSelfApplied, notify, setIndexData],
  )

  const checkSelectedChanges = React.useCallback(async () => {
    const projectId = selectedProjectIdRef.current
    if (!projectId) return
    setCheckingProjectId(projectId)
    try {
      const res = await rpcCall<ProjectCheckResult>('projects.checkChanges', { projectId })
      markSelfApplied(projectId)
      setIndexData(prev => {
        if (!prev) return prev
        const target = prev.projects.find(p => p.id === projectId)
        if (!target) return prev
        return patchProjectSummaryInIndex(prev, projectId, {
          ...target,
          hasChanges: res.hasChanges,
          changeSummary: res.changeSummary,
          missing: res.missing,
          extractedUnmodified: res.extractedUnmodified ?? 0,
        })
      })
      if (res.hasChanges) {
        notify(
          `检测到变更：+${res.changeSummary.added} / ~${res.changeSummary.modified} / -${res.changeSummary.removed}`,
        )
      } else if ((res.extractedUnmodified ?? 0) > 0) {
        notify(
          `检测到 ${res.extractedUnmodified} 个从归档提取的文件（未修改），无增量变更，可直接清理`,
        )
      } else {
        notify('项目文件与元数据一致，无需更新')
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '检测变更失败', false)
    } finally {
      setCheckingProjectId(null)
    }
  }, [markSelfApplied, notify, setIndexData])

  const syncSelectedProject = React.useCallback(async () => {
    const projectId = selectedProjectIdRef.current
    if (!projectId) return
    setSyncingProjectId(projectId)
    try {
      const res = await rpcCall<ProjectDetailResult>('projects.sync', { projectId })
      markSelfApplied(projectId)
      applyManifest(res.manifest)
      setIndexData(prev => patchProjectSummaryInIndex(prev, projectId, res.summary))
      notify(`已完成「${res.summary.name}」增量更新`)
    } catch (err) {
      notify(err instanceof Error ? err.message : '增量更新失败', false)
    } finally {
      setSyncingProjectId(null)
    }
  }, [applyManifest, markSelfApplied, notify, setIndexData])

  const updateProjectMeta = React.useCallback(
    async (patch: {
      readonly summary?: string
      readonly projectType?: string
      readonly tags?: readonly string[]
      readonly coverRelPath?: string | null
    }) => {
      const projectId = selectedProjectIdRef.current
      if (!projectId) return
      try {
        const res = await rpcCall<ProjectDetailResult>('projects.meta.update', {
          projectId,
          ...patch,
        })
        markSelfApplied(projectId)
        applyManifest(res.manifest)
        setIndexData(prev => patchProjectSummaryInIndex(prev, projectId, res.summary))
        notify('已保存项目元数据')
      } catch (err) {
        notify(err instanceof Error ? err.message : '保存元数据失败', false)
      }
    },
    [applyManifest, markSelfApplied, notify, setIndexData],
  )

  const clearSelectedAiContent = React.useCallback(async () => {
    const projectId = selectedProjectIdRef.current
    if (!projectId) return
    try {
      const res = await rpcCall<ProjectDetailResult & { cleared: boolean }>(
        'projects.meta.clearAi',
        { projectId },
      )
      markSelfApplied(projectId)
      applyManifest(res.manifest)
      setIndexData(prev => patchProjectSummaryInIndex(prev, projectId, res.summary))
      notify(res.cleared ? '已清空 AI 内容，人工内容保持不变' : '没有可清空的 AI 内容', res.cleared)
    } catch (err) {
      notify(err instanceof Error ? err.message : '清空 AI 内容失败', false)
    }
  }, [applyManifest, markSelfApplied, notify, setIndexData])

  const openFile = React.useCallback(
    async (file: ProjectsUiFileInfo) => {
      const projectId = selectedProjectIdRef.current
      if (!projectId) return
      try {
        const res = await rpcCall<{ openedPath: string; extractedFromArchive?: boolean }>(
          'projects.file.open',
          {
            projectId,
            relPath: file.relPath,
          },
        )
        for (const ext of extensions) {
          const msg = ext.formatOpenSuccessMessage?.(file, res)
          if (msg) {
            notify(msg, true)
            break
          }
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : '打开文件失败', false)
      }
    },
    [extensions, notify],
  )

  const revealPath = React.useCallback(
    async (relPath?: string) => {
      const projectId = selectedProjectIdRef.current
      if (!projectId) return
      try {
        await rpcCall('projects.file.reveal', {
          projectId,
          ...(relPath ? { relPath } : {}),
        })
      } catch (err) {
        notify(err instanceof Error ? err.message : '定位路径失败', false)
      }
    },
    [notify],
  )

  const openLightboxForFile = React.useCallback(
    (file: ProjectFileEntry) => {
      const projectId = selectedProjectIdRef.current
      if (!projectId || !projectManifest) return
      const imageFiles = projectManifest.groups
        .flatMap(g => g.files)
        .filter(f => f.category === 'image')
      openLightboxForItem(
        imageFiles,
        file,
        img => ({
          src: buildProjectMediaUrl(projectId, img.relPath),
          alt: img.name,
          caption: img.relPath,
        }),
        (a, b) => a.relPath === b.relPath,
      )
    },
    [projectManifest, openLightboxForItem],
  )

  const copyText = React.useCallback(
    async (text: string, label: string) => {
      const ok = await copyTextToClipboard(text)
      if (ok) {
        notify(`已复制${label}`)
      } else {
        notify(`复制${label}失败`, false)
      }
    },
    [notify],
  )

  const previewSelectedAiSample = React.useCallback(async (): Promise<ProjectAiSamplePreview | null> => {
    const projectId = selectedProjectIdRef.current
    if (!projectId) return null
    try {
      return await rpcCall<ProjectAiSamplePreview>('projects.ai.previewSample', {
        projectId,
      })
    } catch (err) {
      notify(err instanceof Error ? err.message : '获取 AI 采样预览失败', false)
      return null
    }
  }, [notify])

  const extractProjectById = React.useCallback(
    async (projectId: string, applyCover = aiApplyCover) => {
      setExtractingProjectId(projectId)
      try {
        const res = await rpcCall<{ detail: ProjectDetailResult; extracted: AiExtractionOutput }>(
          'projects.ai.extract',
          { projectId, applyCover },
        )
        markSelfApplied(projectId)
        if (projectId === selectedProjectIdRef.current) {
          applyManifest(res.detail.manifest)
        }
        setIndexData(prev => patchProjectSummaryInIndex(prev, projectId, res.detail.summary))
        notify(`已完成「${res.detail.summary.name}」AI 提取`)
      } catch (err) {
        notify(err instanceof Error ? err.message : 'AI 提取失败', false)
        if (projectId === selectedProjectIdRef.current) {
          await loadProjectDetail(projectId, { silent: true }).catch(() => {})
        }
      } finally {
        setExtractingProjectId(null)
      }
    },
    [aiApplyCover, applyManifest, markSelfApplied, notify, loadProjectDetail, setIndexData],
  )

  const extractSelectedWithAi = React.useCallback(
    async (applyCover = aiApplyCover) => {
      const projectId = selectedProjectIdRef.current
      if (!projectId) return
      await extractProjectById(projectId, applyCover)
    },
    [aiApplyCover, extractProjectById],
  )

  const extractBatchWithAi = React.useCallback(
    async (
      opts: {
        readonly libraryId?: string
        readonly projectIds?: readonly string[]
        readonly onlyUnextracted?: boolean
        readonly applyCover?: boolean
      } = {},
    ) => {
      try {
        const res = await rpcCall<{ task: TaskSnapshot | null; total: number }>(
          'projects.ai.extractBatch',
          {
            libraryId: opts.libraryId,
            projectIds: opts.projectIds ? [...opts.projectIds] : undefined,
            onlyUnextracted: opts.onlyUnextracted ?? false,
            applyCover: opts.applyCover ?? aiApplyCover,
          },
        )
        if (!res.task || res.total === 0) {
          notify('没有符合条件的待提取项目')
          return
        }
        trackTask(res.task)
        notify(`已加入 AI 批量提取队列（共 ${res.total} 个项目）`)
      } catch (err) {
        notify(err instanceof Error ? err.message : '启动 AI 批量提取失败', false)
      }
    },
    [aiApplyCover, notify, trackTask],
  )

  const batchTagProjects = React.useCallback(
    async (
      projectIds: readonly string[],
      addTags: readonly string[],
      removeTags: readonly string[] = [],
    ): Promise<number> => {
      if (projectIds.length === 0) return 0
      try {
        const res = await rpcCall<{ updatedCount: number }>('projects.batch.tag', {
          projectIds: [...projectIds],
          addTags: [...addTags],
          removeTags: [...removeTags],
        })
        await Promise.all(
          projectIds.map(id =>
            refreshSingleProject(id, { refreshOpenDetail: id === selectedProjectIdRef.current }),
          ),
        )
        notify(`已批量更新 ${res.updatedCount} 个项目的标签`)
        return res.updatedCount
      } catch (err) {
        notify(err instanceof Error ? err.message : '批量更新标签失败', false)
        return 0
      }
    },
    [notify, refreshSingleProject],
  )

  const batchSyncProjects = React.useCallback(
    async (
      opts: {
        readonly libraryId?: string
        readonly projectIds?: readonly string[]
        readonly onlyChanged?: boolean
      } = {},
    ) => {
      try {
        const res = await rpcCall<{ task: TaskSnapshot | null; total: number }>(
          'projects.batch.sync',
          {
            libraryId: opts.libraryId,
            projectIds: opts.projectIds ? [...opts.projectIds] : undefined,
            onlyChanged: opts.onlyChanged ?? true,
          },
        )
        if (!res.task || res.total === 0) {
          notify('没有需要增量更新的项目')
          return
        }
        trackTask(res.task)
        notify(`已启动批量增量更新（${res.total} 个项目）`)
      } catch (err) {
        notify(err instanceof Error ? err.message : '启动批量同步失败', false)
      }
    },
    [notify, trackTask],
  )

  const toggleBatchMode = React.useCallback(() => {
    setBatchMode(prev => {
      if (prev) setSelectedProjectIds(new Set())
      return !prev
    })
  }, [])

  const toggleProjectChecked = React.useCallback((projectId: string) => {
    setSelectedProjectIds(prev => {
      const next = new Set(prev)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      return next
    })
  }, [])

  const selectAllFilteredProjects = React.useCallback(() => {
    setSelectedProjectIds(new Set(filteredProjects.map(p => p.id)))
  }, [filteredProjects])

  const selectAllOverviewProjects = React.useCallback(() => {
    setSelectedProjectIds(new Set(overviewProjects.map(p => p.id)))
  }, [overviewProjects])

  const clearCheckedProjects = React.useCallback(() => {
    setSelectedProjectIds(new Set())
  }, [])

  const onTaskEnqueued = React.useCallback(
    (task: TaskSnapshot) => {
      trackTask(task)
    },
    [trackTask],
  )

  const refreshSelectedProject = React.useCallback(async () => {
    const projectId = selectedProjectIdRef.current
    if (!projectId) return
    await loadProjectDetail(projectId, { silent: true })
  }, [loadProjectDetail])

  const refreshProjects = React.useCallback(async () => {
    const projectId = selectedProjectIdRef.current
    if (projectId) {
      await refreshSingleProject(projectId, { refreshOpenDetail: false })
    } else {
      await refetchIndex()
    }
  }, [refetchIndex, refreshSingleProject])

  const extensionContext = React.useMemo<ProjectsUiExtensionContext>(
    () => ({
      selectedProject,
      projectArchive: projectManifest?.archive ?? null,
      selectedFile: null,
      notify,
      refreshProjects,
      refreshSelectedProject,
      onTaskEnqueued,
      openFile,
      revealPath,
    }),
    [
      selectedProject,
      projectManifest?.archive,
      notify,
      refreshProjects,
      refreshSelectedProject,
      onTaskEnqueued,
      openFile,
      revealPath,
    ],
  )

  React.useEffect(() => {
    if (!interactions) return undefined
    const disposeFileMenu = interactions.registerContextMenu({
      id: 'projects.file.context',
      target: 'projects.file',
      order: 10,
      resolve: value => {
        const relPath = typeof value.relPath === 'string' ? value.relPath : ''
        const thumbSupported = Boolean(value.thumbSupported)
        const fileObj = projectManifest?.groups
          .flatMap(g => g.files)
          .find(f => f.relPath === relPath)
        if (!fileObj) return []
        const fullPath = selectedProject
          ? `${selectedProject.path}\\${fileObj.relPath.replace(/\//g, '\\')}`
          : fileObj.relPath
        const actions: import('@folio/base-contract').ProjectsUiContextMenuAction[] = [
          {
            id: 'open',
            label: '用默认程序打开',
            run: () => openFile(fileObj),
          },
          {
            id: 'reveal',
            label: '在资源管理器中显示',
            run: () => revealPath(fileObj.relPath),
          },
          {
            id: 'copy-rel',
            label: '复制相对路径',
            separatorBefore: true,
            run: () => copyText(fileObj.relPath, '相对路径'),
          },
          {
            id: 'copy-abs',
            label: '复制完整路径',
            run: () => copyText(fullPath, '完整路径'),
          },
        ]
        if (thumbSupported) {
          actions.splice(2, 0, {
            id: 'set-cover',
            label: '设为项目封面',
            run: () => updateProjectMeta({ coverRelPath: fileObj.relPath }),
          })
        }
        const ctxWithFile: ProjectsUiExtensionContext = {
          ...extensionContext,
          selectedFile: fileObj,
        }
        for (const ext of extensions) {
          const extra = ext.getFileContextMenuActions?.(ctxWithFile, fileObj) ?? []
          for (const item of extra) {
            actions.push(item)
          }
        }
        return actions
      },
    })

    const disposeProjectMenu = interactions.registerContextMenu({
      id: 'projects.project.context',
      target: 'projects.project',
      order: 10,
      resolve: value => {
        const projectId = typeof value.projectId === 'string' ? value.projectId : ''
        const proj = indexData.projects.find(p => p.id === projectId)
        if (!proj) return []
        const actions: import('@folio/base-contract').ProjectsUiContextMenuAction[] = [
          {
            id: 'ai-extract',
            label: 'AI 提取项目信息',
            disabled: !aiStatusData?.available,
            run: () => extractProjectById(proj.id),
          },
          {
            id: 'check-changes',
            label: '检测文件变更',
            run: async () => {
              setSelectedProjectId(proj.id)
              await rpcCall('projects.checkChanges', { projectId: proj.id })
              markSelfApplied(proj.id)
              await refreshSingleProject(proj.id, { refreshOpenDetail: false })
            },
          },
          {
            id: 'sync-project',
            label: '增量更新元数据',
            run: async () => {
              const res = await rpcCall<ProjectDetailResult>('projects.sync', { projectId: proj.id })
              markSelfApplied(proj.id)
              setIndexData(prev => patchProjectSummaryInIndex(prev, proj.id, res.summary))
              if (proj.id === selectedProjectIdRef.current) applyManifest(res.manifest)
            },
          },
          {
            id: 'reveal-project',
            label: '在资源管理器中打开',
            separatorBefore: true,
            run: async () => {
              await rpcCall('projects.file.reveal', { projectId: proj.id })
            },
          },
          {
            id: 'copy-project-path',
            label: '复制项目路径',
            run: () => copyText(proj.path, '项目路径'),
          },
        ]
        for (const ext of extensions) {
          const extra = ext.getProjectContextMenuActions?.(extensionContext, proj) ?? []
          for (const item of extra) {
            actions.push(item)
          }
        }
        return actions
      },
    })

    return () => {
      disposeFileMenu()
      disposeProjectMenu()
    }
  }, [
    interactions,
    projectManifest,
    selectedProject,
    indexData.projects,
    aiStatusData?.available,
    extensions,
    extensionContext,
    openFile,
    revealPath,
    updateProjectMeta,
    copyText,
    extractProjectById,
    setIndexData,
    applyManifest,
    markSelfApplied,
    refreshSingleProject,
  ])

  const openFileContextMenu = React.useCallback(
    (file: ProjectFileEntry, clientX: number, clientY: number) => {
      if (!interactions) return
      interactions.openContextMenu(
        {
          kind: 'projects.file',
          value: {
            relPath: file.relPath,
            name: file.name,
            thumbSupported: file.thumbSupported,
          },
        },
        { x: clientX, y: clientY },
      )
    },
    [interactions],
  )

  const openProjectContextMenu = React.useCallback(
    (project: ProjectSummary, clientX: number, clientY: number) => {
      if (!interactions) return
      interactions.openContextMenu(
        {
          kind: 'projects.project',
          value: {
            projectId: project.id,
            name: project.name,
            path: project.path,
          },
        },
        { x: clientX, y: clientY },
      )
    },
    [interactions],
  )

  const value = React.useMemo<ProjectsContextValue>(
    () => ({
      indexLoading,
      indexError: indexErrorObj?.message ?? null,
      libraries: indexData.libraries,
      activeLibraryId,
      activeLibrary,
      projects: libraryProjects,
      filteredProjects,
      allProjects: indexData.projects,
      availableTags,
      overviewActive: selectedProjectId === null,
      overviewShowAll,
      overviewScopeProjects,
      overviewProjects,
      overviewAvailableTags,
      overviewSearchQuery,
      overviewTagFilter,
      overviewOnlyChanged,
      overviewCardZoom,
      overviewSortMode,
      selectedProjectId,
      selectedProject,
      thumbnailRevision: undefined,
      detailLoading,
      projectManifest,
      searchQuery,
      tagFilter,
      onlyChanged,
      fileSearchQuery,
      categoryFilter,
      viewMode,
      cardSize,
      groupBy,
      sortKey,
      sortDir,
      addDialogOpen,
      syncingProjectId,
      checkingProjectId,
      extractingProjectId,
      aiStatus: aiStatusData ?? null,
      aiApplyCover,
      batchMode,
      selectedProjectIds,
      extensions,
      extensionContext,
      lightbox,
      setActiveLibraryId,
      showAllProjects,
      selectLibrary,
      openProject,
      closeProject,
      selectProject: setSelectedProjectId,
      setOverviewSearchQuery,
      setOverviewTagFilter,
      setOverviewOnlyChanged,
      setOverviewCardZoom,
      setOverviewSortMode,
      setSearchQuery,
      setTagFilter,
      setOnlyChanged,
      setFileSearchQuery,
      setCategoryFilter,
      setViewMode,
      setCardSize,
      setGroupBy,
      setSortKey,
      setSortDir,
      setAddDialogOpen,
      pickAndAddLibrary,
      addLibraryByPath,
      rescanLibrary,
      removeLibrary,
      checkSelectedChanges,
      syncSelectedProject,
      updateProjectMeta,
      openFile,
      revealPath,
      openLightboxForFile,
      setLightboxOpen,
      setLightboxIndex,
      setAiApplyCover,
      previewSelectedAiSample,
      extractSelectedWithAi,
      clearSelectedAiContent,
      extractBatchWithAi,
      batchTagProjects,
      batchSyncProjects,
      toggleBatchMode,
      toggleProjectChecked,
      selectAllFilteredProjects,
      selectAllOverviewProjects,
      clearCheckedProjects,
      openFileContextMenu,
      openProjectContextMenu,
      refreshIndex: refetchIndex,
    }),
    [
      indexLoading,
      indexErrorObj?.message,
      refetchIndex,
      indexData.libraries,
      indexData.projects,
      activeLibraryId,
      activeLibrary,
      libraryProjects,
      filteredProjects,
      availableTags,
      overviewShowAll,
      overviewScopeProjects,
      overviewProjects,
      overviewAvailableTags,
      overviewSearchQuery,
      overviewTagFilter,
      overviewOnlyChanged,
      overviewCardZoom,
      overviewSortMode,
      selectedProjectId,
      selectedProject,
      detailLoading,
      projectManifest,
      searchQuery,
      tagFilter,
      onlyChanged,
      fileSearchQuery,
      categoryFilter,
      viewMode,
      cardSize,
      groupBy,
      sortKey,
      sortDir,
      addDialogOpen,
      syncingProjectId,
      checkingProjectId,
      extractingProjectId,
      aiStatusData,
      aiApplyCover,
      batchMode,
      selectedProjectIds,
      extensions,
      extensionContext,
      lightbox,
      showAllProjects,
      selectLibrary,
      openProject,
      closeProject,
      pickAndAddLibrary,
      addLibraryByPath,
      rescanLibrary,
      removeLibrary,
      checkSelectedChanges,
      syncSelectedProject,
      updateProjectMeta,
      openFile,
      revealPath,
      openLightboxForFile,
      setLightboxOpen,
      setLightboxIndex,
      previewSelectedAiSample,
      extractSelectedWithAi,
      clearSelectedAiContent,
      extractBatchWithAi,
      batchTagProjects,
      batchSyncProjects,
      toggleBatchMode,
      toggleProjectChecked,
      selectAllFilteredProjects,
      selectAllOverviewProjects,
      clearCheckedProjects,
      openFileContextMenu,
      openProjectContextMenu,
    ],
  )

  return (
    <ProjectsThumbRevisionsContext.Provider value={thumbRevApi}>
      <ProjectsContext.Provider value={value}>{children}</ProjectsContext.Provider>
    </ProjectsThumbRevisionsContext.Provider>
  )
})

export function ProjectsProvider(props: ProjectsProviderProps): React.ReactElement {
  const { children, ...rest } = props
  return (
    <ProjectsTasksBridge>
      <ProjectsSelectionBridge>
        <ProjectsDataProvider {...rest}>{children}</ProjectsDataProvider>
      </ProjectsSelectionBridge>
    </ProjectsTasksBridge>
  )
}
