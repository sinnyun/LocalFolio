import * as React from 'react'
import type {
  FolioInteractionsService,
  FolioProjectsUiService,
  FrameProviderProps,
  ProjectsUiExtension,
  ProjectsUiExtensionContext,
  TaskSnapshot,
} from '@folio/base-contract'
import { useFolioTasks } from '@folio/base-tasks-ui/client'
import { useProjectsExtensions } from './extension-registry.js'
import { useProjectActions } from './hooks/use-project-actions.js'
import { useProjectsData, type ProjectsThumbRevisionsApi } from './hooks/use-projects-data.js'
import type {
  AiPromptConfig,
  AiStatusResult,
  CardZoom,
  CategoryFilter,
  FileGroupBy,
  FileSortKey,
  FileViewMode,
  LibraryRoot,
  ProjectAiSamplePreview,
  ProjectFileEntry,
  ProjectManifest,
  ProjectSummary,
  SortDir,
  SortMode,
} from './types.js'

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
  readonly interactions: FolioInteractionsService | undefined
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
  /** 用系统 Quick Look 预览项目文件。 */
  previewFile(file: ProjectFileEntry): Promise<void>
  setAiApplyCover(apply: boolean): void
  previewSelectedAiSample(): Promise<ProjectAiSamplePreview | null>
  /** 读取插件级 AI 提示词配置（系统指令 / 附加要求）。 */
  getAiPrompts(): Promise<AiPromptConfig | null>
  /** 保存提示词覆盖；字段传空串表示恢复默认。 */
  saveAiPrompts(patch: {
    readonly systemPrompt?: string
    readonly userPromptExtra?: string
  }): Promise<AiPromptConfig | null>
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

  const data = useProjectsData({ notify, setSelectedFile, setOnTaskCompleted })
  const actions = useProjectActions({
    data,
    notify,
    trackTask,
    interactions,
    extensions,
    projectsUiService,
  })

  const {
    indexLoading,
    indexErrorObj,
    indexData,
    aiStatusData,
    refetchIndex,
    activeLibraryId,
    setActiveLibraryId,
    selectedProjectId,
    setSelectedProjectId,
    projectManifest,
    detailLoading,
    searchQuery,
    setSearchQuery,
    tagFilter,
    setTagFilter,
    onlyChanged,
    setOnlyChanged,
    fileSearchQuery,
    setFileSearchQuery,
    categoryFilter,
    setCategoryFilter,
    viewMode,
    setViewMode,
    cardSize,
    setCardSize,
    groupBy,
    setGroupBy,
    sortKey,
    setSortKey,
    sortDir,
    setSortDir,
    libraryProjects,
    filteredProjects,
    availableTags,
    overviewShowAll,
    overviewScopeProjects,
    overviewProjects,
    overviewAvailableTags,
    overviewSearchQuery,
    setOverviewSearchQuery,
    overviewTagFilter,
    setOverviewTagFilter,
    overviewOnlyChanged,
    setOverviewOnlyChanged,
    overviewCardZoom,
    setOverviewCardZoom,
    overviewSortMode,
    setOverviewSortMode,
    selectedProject,
    activeLibrary,
    showAllProjects,
    selectLibrary,
    openProject,
    closeProject,
    thumbRevApi,
  } = data

  const {
    addDialogOpen,
    setAddDialogOpen,
    syncingProjectId,
    checkingProjectId,
    extractingProjectId,
    aiApplyCover,
    setAiApplyCover,
    batchMode,
    selectedProjectIds,
    pickAndAddLibrary,
    addLibraryByPath,
    rescanLibrary,
    removeLibrary,
    checkSelectedChanges,
    syncSelectedProject,
    updateProjectMeta,
    clearSelectedAiContent,
    openFile,
    revealPath,
    previewFile,
    previewSelectedAiSample,
    getAiPrompts,
    saveAiPrompts,
    extractSelectedWithAi,
    extractBatchWithAi,
    batchTagProjects,
    batchSyncProjects,
    toggleBatchMode,
    toggleProjectChecked,
    selectAllFilteredProjects,
    selectAllOverviewProjects,
    clearCheckedProjects,
    extensionContext,
    openFileContextMenu,
    openProjectContextMenu,
  } = actions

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
      interactions,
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
      previewFile,
      setAiApplyCover,
      previewSelectedAiSample,
      getAiPrompts,
      saveAiPrompts,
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
      interactions,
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
      previewFile,
      previewSelectedAiSample,
      getAiPrompts,
      saveAiPrompts,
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
