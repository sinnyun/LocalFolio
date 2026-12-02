import * as React from 'react'
import type { InvalidateEvent, TaskSnapshot } from '@folio/base-contract'
import {
  rpcCall,
  useActionQuery,
  useFolioInvalidate,
  useFolioTopic,
} from '@folio/base-contract/rpc'
import { filterProjects, sortProjects } from '../format.js'
import {
  mergeLibraryIndex,
  mergeProjectManifest,
  patchLibraryInIndex,
  patchProjectSummaryInIndex,
} from '../merge.js'
import type {
  AiStatusResult,
  CardZoom,
  CategoryFilter,
  FileGroupBy,
  FileSortKey,
  FileViewMode,
  LibraryIndex,
  ProjectDetailResult,
  ProjectFileEntry,
  ProjectManifest,
  ProjectSummary,
  SortDir,
  SortMode,
} from '../types.js'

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

export interface ProjectsThumbRevisionsApi {
  getRevision(projectId: string, relPath: string): string | undefined
  subscribe(key: string, listener: () => void): () => void
  bumpRevisions(projectId: string, relPaths: readonly string[], rev: string): void
}

export const EMPTY_INDEX: LibraryIndex = { version: 1, libraries: [], projects: [] }

export interface ProjectsDataDeps {
  readonly notify: (msg: string, ok?: boolean) => void
  readonly setSelectedFile: React.Dispatch<React.SetStateAction<ProjectFileEntry | null>>
  readonly setOnTaskCompleted: (handler: ((task: TaskSnapshot) => void) | null) => void
}

interface ProjectUiLocation {
  readonly version: 1
  readonly activeLibraryId: string
  readonly selectedProjectId: string | null
  readonly overviewShowAll: boolean
}

export function useProjectsData({ notify, setSelectedFile, setOnTaskCompleted }: ProjectsDataDeps) {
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
  const [uiLocationReady, setUiLocationReady] = React.useState(false)
  const [uiLocationApplied, setUiLocationApplied] = React.useState(false)
  const [savedUiLocation, setSavedUiLocation] = React.useState<ProjectUiLocation | null>(null)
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
  const [overviewShowAll, setOverviewShowAll] = React.useState(true)
  const [overviewSearchQuery, setOverviewSearchQuery] = React.useState('')
  const [overviewFileNames, setOverviewFileNames] = React.useState<ReadonlyMap<string, readonly string[]>>(() => new Map())
 const [overviewTagFilter, setOverviewTagFilter] = React.useState<string | null>(null)
  const [overviewOnlyChanged, setOverviewOnlyChanged] = React.useState(false)
  const [overviewCardZoom, setOverviewCardZoom] = React.useState<CardZoom>('md')
  const [overviewSortMode, setOverviewSortMode] = React.useState<SortMode>('name')

  React.useEffect(() => {
    let cancelled = false
    void rpcCall<ProjectUiLocation>('projects.uiLocation.get', {})
      .then(location => {
        if (!cancelled) setSavedUiLocation(location)
      })
      .catch(() => {
        if (!cancelled) setSavedUiLocation(null)
      })
      .finally(() => {
        if (!cancelled) setUiLocationReady(true)
      })
    return () => { cancelled = true }
  }, [])

  React.useEffect(() => {
    if (uiLocationApplied || !uiLocationReady || !rawIndexData) return
    const savedProject = savedUiLocation?.selectedProjectId
      ? rawIndexData.projects.find(project => project.id === savedUiLocation.selectedProjectId)
      : undefined
    const activeLibrary = savedProject
      ? rawIndexData.libraries.find(library => library.id === savedProject.libraryId)
      : rawIndexData.libraries.find(library => library.id === savedUiLocation?.activeLibraryId)
    setActiveLibraryId(activeLibrary?.id ?? rawIndexData.libraries[0]?.id ?? '')
    setSelectedProjectId(savedProject?.id ?? null)
    setOverviewShowAll(savedProject ? false : (savedUiLocation?.overviewShowAll ?? true))
    setUiLocationApplied(true)
  }, [rawIndexData, savedUiLocation, uiLocationApplied, uiLocationReady])

  React.useEffect(() => {
    if (!uiLocationApplied) return
    void rpcCall('projects.uiLocation.update', {
      version: 1,
      activeLibraryId,
      selectedProjectId,
      overviewShowAll,
    }).catch(() => {})
  }, [activeLibraryId, overviewShowAll, selectedProjectId, uiLocationApplied])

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

  React.useEffect(() => {
    writeFileViewPrefs({ viewMode, cardSize, groupBy, sortKey, sortDir })
  }, [viewMode, cardSize, groupBy, sortKey, sortDir])

  React.useEffect(() => {
    if (!uiLocationApplied) return
    const libs = indexData.libraries
    if (libs.length === 0) {
      if (activeLibraryId !== '') setActiveLibraryId('')
      return
    }
    if (!activeLibraryId || !libs.some(l => l.id === activeLibraryId)) {
      setActiveLibraryId(libs[0]!.id)
    }
  }, [indexData.libraries, activeLibraryId, uiLocationApplied])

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

  // 总览索引只含项目摘要；按需读取各项目清单，缓存文件名供跨项目搜索使用。
  React.useEffect(() => {
    if (!overviewSearchQuery.trim()) return
    let cancelled = false
    const missing = overviewScopeProjects.filter(project => !overviewFileNames.has(project.id))
    if (missing.length === 0) return
    void Promise.allSettled(
      missing.map(async project => {
        const detail = await rpcCall<ProjectDetailResult>('projects.detail.get', { projectId: project.id })
        return [project.id, detail.manifest.groups.flatMap(group => group.files.map(file => file.name))] as const
      }),
    ).then(results => {
      if (cancelled) return
      setOverviewFileNames(previous => {
        const next = new Map(previous)
        for (const result of results) {
          if (result.status === 'fulfilled') next.set(result.value[0], result.value[1])
        }
        return next
      })
    })
    return () => { cancelled = true }
  }, [overviewSearchQuery, overviewScopeProjects, overviewFileNames])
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
        filterProjects(overviewScopeProjects, '', overviewTagFilter, overviewOnlyChanged).filter(project => {
          const query = overviewSearchQuery.trim().toLocaleLowerCase()
          return !query || filterProjects([project], overviewSearchQuery, null, false).length > 0 ||
            (overviewFileNames.get(project.id) ?? []).some(name => name.toLocaleLowerCase().includes(query))
        }),
        overviewSortMode,
      ),
    [
      overviewScopeProjects,
      overviewFileNames,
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

  return {
    indexLoading,
    indexErrorObj,
    indexData,
    aiStatusData,
    refetchIndex,
    setIndexData,
    activeLibraryId,
    setActiveLibraryId,
    selectedProjectId,
    setSelectedProjectId,
    selectedProjectIdRef,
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
    availableTags,
    filteredProjects,
    overviewShowAll,
    setOverviewShowAll,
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
    overviewScopeProjects,
    overviewAvailableTags,
    overviewProjects,
    showAllProjects,
    selectLibrary,
    openProject,
    closeProject,
    selectedProject,
    activeLibrary,
    applyManifest,
    loadProjectDetail,
    refreshSingleProject,
    markSelfApplied,
    thumbRevApi,
  }
}

export type ProjectsDataApi = ReturnType<typeof useProjectsData>
