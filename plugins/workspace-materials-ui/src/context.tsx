import type { FolioMaterialFormsService } from '@folio/base-contract/material-forms'
import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import { toast } from '@folio/base-ui-kit/client'
import {
  type CatalogResponse,
  type ExportFormat,
  type ExportResult,
  type MaterialDataScope,
  type MaterialFieldCategory,
  type MaterialFields,
  type MaterialFileState,
  type MaterialPageSummary,
  type MaterialProject,
  type MaterialsSettings,
  type MaterialsViewLayer,
  type ProjectsState,
  type VectorCraftStatus,
} from './types.js'
import { useMaterialsActions } from './context/use-materials-actions.js'

export interface MaterialsContextValue {
  readonly forms?: FolioMaterialFormsService
  readonly status: VectorCraftStatus | null
  readonly projectsState: ProjectsState
  readonly activeProject: MaterialProject | null
  readonly activeFileFilter: string
  readonly projectFiles: readonly MaterialFileState[]
  readonly visiblePages: readonly MaterialPageSummary[]
  readonly catalog: CatalogResponse
  readonly viewLayer: MaterialsViewLayer
  readonly selectedPageKeys: ReadonlySet<string>
  readonly editorTarget: { readonly fileId: string; readonly artboardIndex: number } | null
  readonly editorPage: MaterialPageSummary | null
  readonly editorFile: MaterialFileState | null
  readonly loading: boolean
  readonly mutating: boolean
  readonly previewRev: number
  readonly newProjectOpen: boolean
  readonly newFileProjectId: string | null
  readonly exportDialogOpen: boolean
  readonly exportDefaultFormat: ExportFormat
  readonly settingsOpen: boolean
  readonly dataScopeDefault: MaterialDataScope
  /** 打开「本地依赖检测」面板；VectorCraft 的安装与路径配置在那里统一管理。 */
  readonly openDependencyCheck: (() => void) | null

  setViewLayer: (layer: MaterialsViewLayer) => void
  setActiveFileFilter: (fileId: string) => void
  setNewProjectOpen: (open: boolean) => void
  setNewFileProjectId: (projectId: string | null) => void
  setExportDialogOpen: (open: boolean, defaultFormat?: ExportFormat) => void
  setSettingsOpen: (open: boolean) => void
  setDataScopeDefault: (scope: MaterialDataScope) => void

  refreshAll: () => Promise<void>
  selectProject: (projectId: string) => Promise<void>
  createProject: (name: string, description?: string) => Promise<MaterialProject | null>
  renameProject: (projectId: string, name: string) => Promise<void>
  deleteProject: (projectId: string) => Promise<void>
  addFilesViaPicker: (projectId: string) => Promise<void>
  addFilesByPaths: (projectId: string, paths: readonly string[]) => Promise<void>
  createNewA3File: (input: {
    projectId: string
    filePath: string
    title?: string
    artboardCount?: number
  }) => Promise<void>
  pickSaveFilePath: (defaultName?: string) => Promise<string | null>
  pickFolderPath: (initialDir?: string) => Promise<string | null>
  removeFileFromProject: (projectId: string, fileId: string) => Promise<void>
  revealPath: (targetPath: string) => Promise<void>

  togglePageSelection: (page: MaterialPageSummary) => void
  selectAllVisiblePages: () => void
  clearPageSelection: () => void

  enterPageEditor: (fileId: string, artboardIndex: number) => void
  updatePageHeader: (
    fileId: string,
    artboardIndex: number,
    fields: MaterialFields,
    renameArtboard?: boolean,
  ) => Promise<void>
  addPage: (fileId: string, fields?: Partial<MaterialFields>) => Promise<void>
  duplicatePage: (fileId: string, artboardIndex: number) => Promise<void>
  deletePage: (fileId: string, artboardIndex: number) => Promise<void>
  reorderPage: (fileId: string, fromIndex: number, toIndex: number) => Promise<void>
  normalizeFileToA3: (fileId: string, artboardIndex?: number) => Promise<void>
  syncAllHeaders: (fileId: string) => Promise<void>

  openInVectorCraft: (fileId: string, artboardIndex?: number) => Promise<void>
  syncNow: (fileId?: string) => Promise<void>
  exportSelectedPages: (input: {
    format: ExportFormat
    outputDir: string
    ppi: number
    mergedPdfFileName?: string
    revealAfterExport?: boolean
    overrideItems?: readonly { fileId: string; artboardIndex: number }[]
  }) => Promise<ExportResult | null>

  upsertOption: (input: {
    scope: MaterialDataScope
    id?: string
    category: MaterialFieldCategory
    label?: string
    value: string
    description?: string
  }) => Promise<void>
  deleteOptions: (scope: MaterialDataScope, ids: readonly string[]) => Promise<void>
  copyOption: (id: string, fromScope: MaterialDataScope, toScope: MaterialDataScope) => Promise<void>
  upsertTemplate: (input: {
    scope: MaterialDataScope
    id?: string
    name: string
    title?: string
    material?: string
    craft?: string
    size?: string
    quantity?: string
    note?: string
    showProjectName?: boolean
  }) => Promise<void>
  deleteTemplates: (scope: MaterialDataScope, ids: readonly string[]) => Promise<void>
  copyTemplate: (id: string, fromScope: MaterialDataScope, toScope: MaterialDataScope) => Promise<void>
  resetCatalogDefaults: () => Promise<void>
  updateSettings: (patch: Partial<MaterialsSettings>) => Promise<void>
}

const EMPTY_CATALOG: CatalogResponse = {
  defaultOptions: [],
  defaultTemplates: [],
  projectOptions: [],
  projectTemplates: [],
}

const EMPTY_PROJECTS: ProjectsState = {
  version: 1,
  activeProjectId: null,
  projects: [],
}

const MaterialsContext = React.createContext<MaterialsContextValue | null>(null)

export interface MaterialsProviderProps {
  readonly forms?: FolioMaterialFormsService
  readonly children: React.ReactNode
  readonly pendingTarget?: unknown
  readonly consumePendingTarget?: () => unknown
  readonly openDependencyCheck?: (() => void) | null
}

export function MaterialsProvider({
  children,
  pendingTarget,
  consumePendingTarget,
  openDependencyCheck = null,
  forms,
}: MaterialsProviderProps): React.ReactElement {
  const [status, setStatus] = React.useState<VectorCraftStatus | null>(null)
  const [projectsState, setProjectsState] = React.useState<ProjectsState>(EMPTY_PROJECTS)
  const [projectFiles, setProjectFiles] = React.useState<readonly MaterialFileState[]>([])
  const [catalog, setCatalog] = React.useState<CatalogResponse>(EMPTY_CATALOG)
  const [activeFileFilter, setActiveFileFilter] = React.useState<string>('all')
  const [viewLayer, setViewLayer] = React.useState<MaterialsViewLayer>('pages')
  const [selectedPageKeys, setSelectedPageKeys] = React.useState<Set<string>>(() => new Set())
  const [editorTarget, setEditorTarget] = React.useState<{
    readonly fileId: string
    readonly artboardIndex: number
  } | null>(null)
  const [loading, setLoading] = React.useState<boolean>(true)
  const [mutating, setMutating] = React.useState<boolean>(false)
  const [previewRev, setPreviewRev] = React.useState<number>(() => Date.now())
  const [newProjectOpen, setNewProjectOpen] = React.useState(false)
  const [newFileProjectId, setNewFileProjectId] = React.useState<string | null>(null)
  const [exportDialogOpen, setExportDialogOpenState] = React.useState(false)
  const [exportDefaultFormat, setExportDefaultFormat] = React.useState<ExportFormat>('png')
  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const [dataScopeDefault, setDataScopeDefault] = React.useState<MaterialDataScope>('project')

  const activeProject = React.useMemo(() => {
    const id = projectsState.activeProjectId
    return (
      projectsState.projects.find(p => p.id === id) ??
      projectsState.projects[0] ??
      null
    )
  }, [projectsState])

  const activeProjectIdRef = React.useRef<string | null>(null)
  activeProjectIdRef.current = activeProject?.id ?? null

  const refreshProjectData = React.useCallback(async (projectId: string | null) => {
    const [nextStatus, nextCatalog] = await Promise.all([
      rpcCall<VectorCraftStatus>('materials.status', {}),
      rpcCall<CatalogResponse>('materials.catalog.get', { projectId }),
    ])
    setStatus(nextStatus)
    setCatalog(nextCatalog)
    if (!projectId) {
      setProjectFiles([])
      return
    }
    const inspected = await rpcCall<{
      project: MaterialProject
      files: readonly MaterialFileState[]
    }>('materials.project.inspect', { projectId })
    setProjectFiles(inspected.files)
    setPreviewRev(Date.now())
  }, [])

  const refreshAll = React.useCallback(async () => {
    try {
      const nextProjects = await rpcCall<ProjectsState>('materials.projects.list', {})
      setProjectsState(nextProjects)
      const targetProjectId =
        nextProjects.activeProjectId ?? nextProjects.projects[0]?.id ?? null
      await refreshProjectData(targetProjectId)
    } catch (err) {
      toast({ title: '加载物料工作区失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
    } finally {
      setLoading(false)
    }
  }, [refreshProjectData])

  React.useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  // Subscribe to host SSE invalidation events for bidirectional sync
  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onInvalidate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ scope?: string }>).detail
      if (!detail) return
      if (detail.scope === 'material-forms' || detail.scope === 'materials' || detail.scope === '*' || detail.scope === 'all') {
        void refreshAll()
      }
    }
    window.addEventListener('folio:invalidate', onInvalidate)
    return () => {
      window.removeEventListener('folio:invalidate', onInvalidate)
    }
  }, [refreshAll])

  // Handle file-routing target when opening a .vectorcraft file from Files workspace
  React.useEffect(() => {
    if (!pendingTarget || !consumePendingTarget) return
    const target = consumePendingTarget()
    const filePath =
      typeof target === 'string'
        ? target
        : target && typeof target === 'object' && 'path' in target
          ? String((target as { path?: unknown }).path ?? '')
          : ''
    if (!filePath || !filePath.toLowerCase().endsWith('.vectorcraft')) return

    void (async () => {
      let projId = activeProjectIdRef.current
      if (!projId) {
        const created = await rpcCall<{ state: ProjectsState; project: MaterialProject }>(
          'materials.projects.create',
          { name: '默认物料项目' },
        )
        setProjectsState(created.state)
        projId = created.project.id
      }
      await rpcCall('materials.files.add', {
        projectId: projId,
        paths: [filePath],
      })
      await refreshAll()
    })()
  }, [pendingTarget, consumePendingTarget, refreshAll])

  const visiblePages = React.useMemo(() => {
    const files =
      activeFileFilter === 'all'
        ? projectFiles
        : projectFiles.filter(f => f.fileId === activeFileFilter)
    return files.flatMap(f => f.pages)
  }, [projectFiles, activeFileFilter])

  const editorFile = React.useMemo(() => {
    if (!editorTarget) return null
    return projectFiles.find(f => f.fileId === editorTarget.fileId) ?? null
  }, [projectFiles, editorTarget])

  const editorPage = React.useMemo(() => {
    if (!editorTarget || !editorFile) return null
    return (
      editorFile.pages.find(p => p.artboardIndex === editorTarget.artboardIndex) ??
      editorFile.pages[0] ??
      null
    )
  }, [editorFile, editorTarget])

  const setExportDialogOpen = React.useCallback((open: boolean, defaultFormat?: ExportFormat) => {
    if (defaultFormat) setExportDefaultFormat(defaultFormat)
    setExportDialogOpenState(open)
  }, [])

  const applyUpdatedFileState = React.useCallback((updatedFile: MaterialFileState) => {
    setProjectFiles(prev => prev.map(f => (f.fileId === updatedFile.fileId ? updatedFile : f)))
    setPreviewRev(Date.now())
  }, [])

  const activeProjectId = React.useCallback(() => activeProjectIdRef.current, [])

  const actions = useMaterialsActions({
    activeFileFilter,
    viewLayer,
    selectedPageKeys,
    editorTarget,
    visiblePages,
    setActiveFileFilter,
    setViewLayer,
    setSelectedPageKeys,
    setEditorTarget,
    setProjectsState,
    setCatalog,
    setStatus,
    setMutating,
    activeProjectId,
    refreshProjectData,
    refreshAll,
    applyUpdatedFileState,
  })

  const value: MaterialsContextValue = {
    status,
    projectsState,
    activeProject,
    activeFileFilter,
    projectFiles,
    visiblePages,
    catalog,
    viewLayer,
    selectedPageKeys,
    editorTarget,
    editorPage,
    editorFile,
    loading,
    mutating,
    previewRev,
    newProjectOpen,
    newFileProjectId,
    exportDialogOpen,
    exportDefaultFormat,
    settingsOpen,
    dataScopeDefault,
    openDependencyCheck,
    forms,
    setViewLayer,
    setActiveFileFilter,
    setNewProjectOpen,
    setNewFileProjectId,
    setExportDialogOpen,
    setSettingsOpen,
    setDataScopeDefault,
    refreshAll,
    ...actions,
  }

  return <MaterialsContext.Provider value={value}>{children}</MaterialsContext.Provider>
}

export function useMaterials(): MaterialsContextValue {
  const ctx = React.useContext(MaterialsContext)
  if (!ctx) {
    throw new Error('useMaterials must be used inside MaterialsProvider')
  }
  return ctx
}
