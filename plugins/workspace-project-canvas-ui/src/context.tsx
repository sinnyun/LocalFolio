import * as React from 'react'
import type { FrameProviderProps } from '@folio/base-contract'
import { rpcCall, useFolioInvalidate } from '@folio/base-contract/rpc'
import type {
  ProjectCanvasCheckChangesResult,
  ProjectCanvasCommand,
  ProjectCanvasCreateFileInput,
  ProjectCanvasFile,
  ProjectCanvasPatch,
  ProjectCanvasView,
} from '@folio/base-contract/project-canvas'

interface ActiveProject {
  readonly path: string
  readonly displayName: string
  readonly missing: boolean
}

interface ActiveProjects {
  readonly projects: readonly ActiveProject[]
  readonly lastSelectedPath: string | null
}

const projectPreference = 'folio.project-canvas.root'

function storedRoot(): string | null {
  try {
    return localStorage.getItem(projectPreference)
  } catch {
    return null
  }
}

function rememberRoot(root: string): void {
  try {
    localStorage.setItem(projectPreference, root)
  } catch {
    // The workspace stays usable when storage is unavailable.
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function mergeFilesList(
  existing: readonly ProjectCanvasFile[],
  updates: readonly ProjectCanvasFile[],
): readonly ProjectCanvasFile[] {
  if (!updates.length) return existing
  const byPath = new Map(existing.map(item => [item.relPath.toLowerCase(), item]))
  for (const file of updates) {
    byPath.set(file.relPath.toLowerCase(), file)
  }
  return [...byPath.values()]
}

function useProjectCanvasState() {
  const [projects, setProjects] = React.useState<readonly ActiveProject[]>([])
  const [rootPath, setRootPath] = React.useState('')
  const [view, setView] = React.useState<ProjectCanvasView | null>(null)
  const [files, setFiles] = React.useState<readonly ProjectCanvasFile[]>([])
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState('')
  const [feedback, setFeedback] = React.useState('')
  const [previewPath, setPreviewPath] = React.useState('')
  const [failedCommand, setFailedCommand] = React.useState<ProjectCanvasCommand | null>(null)
  const [highlightedStage, setHighlightedStage] = React.useState('')
  const [locatedAsset, setLocatedAsset] = React.useState<{ readonly id: string; readonly branchId?: string }>()
  const rootRef = React.useRef('')
  const latestView = React.useRef<ProjectCanvasView | null>(null)
  const filesRef = React.useRef<readonly ProjectCanvasFile[]>([])
  const writeQueue = React.useRef<Promise<unknown>>(Promise.resolve())
  const applying = React.useRef(false)
  const lastFocusCheck = React.useRef(0)

  const publishView = React.useCallback((next: ProjectCanvasView) => {
    const current = latestView.current
    if (current?.projectId === next.projectId && current.document.revision > next.document.revision) return
    latestView.current = next
    filesRef.current = next.files
    setFiles(next.files)
    setView(next)
  }, [])

  const publishPatch = React.useCallback((patch: ProjectCanvasPatch) => {
    const current = latestView.current
    if (current?.projectId === patch.projectId && current.document.revision > patch.document.revision) return
    const nextFiles = patch.files ?? filesRef.current
    if (patch.files) {
      filesRef.current = patch.files
      setFiles(patch.files)
    }
    const nextView: ProjectCanvasView = {
      projectId: patch.projectId,
      archived: patch.archived,
      document: patch.document,
      files: nextFiles,
      ...(patch.freshness ? { freshness: patch.freshness } : {}),
    }
    latestView.current = nextView
    setView(nextView)
  }, [])

  const selectProject = React.useCallback((path: string) => {
    if (applying.current) return
    void writeQueue.current.then(() => {
      if (path === rootRef.current) return
      rootRef.current = path
      if (path) rememberRoot(path)
      latestView.current = null
      filesRef.current = []
      setFiles([])
      setView(null)
      setPreviewPath('')
      setRootPath(path)
      setFailedCommand(null)
      setLocatedAsset(undefined)
      setHighlightedStage('')
      setFeedback('')
    })
  }, [])

  const loadProjects = React.useCallback(async (signal?: AbortSignal) => {
    setError('')
    try {
      const result = await rpcCall<ActiveProjects>('active.projects.list', {}, { signal })
      if (signal?.aborted) return
      setProjects(result.projects)
      const available = result.projects.filter(project => !project.missing)
      const preferred = rootRef.current || storedRoot() || result.lastSelectedPath
      const next = available.find(project => project.path === preferred) ?? available[0]
      if (next) selectProject(next.path)
      else {
        selectProject('')
        setLoading(false)
      }
    } catch (err) {
      if (!signal?.aborted) {
        setLoading(false)
        setError('无法读取进行中项目：' + message(err))
      }
    }
  }, [selectProject])

  const loadProject = React.useCallback(async (
    path: string, signal?: AbortSignal, refresh = false, silent = false,
  ) => {
    if (!silent) {
      setLoading(true)
      setError('')
    }
    try {
      const result = await rpcCall<ProjectCanvasView>('projectCanvas.get', { rootPath: path, refresh }, { signal })
      if (rootRef.current === path && !signal?.aborted) {
        publishView(result)
      }
    } catch (err) {
      if (!silent && rootRef.current === path && !signal?.aborted) setError('无法打开项目画布：' + message(err))
    } finally {
      if (!silent && rootRef.current === path && !signal?.aborted) setLoading(false)
    }
  }, [publishView])

  const checkDiskChanges = React.useCallback(async (path: string) => {
    if (!path || applying.current || !latestView.current) return
    try {
      const result = await rpcCall<ProjectCanvasCheckChangesResult>('projectCanvas.checkChanges', { rootPath: path })
      if (rootRef.current !== path || !latestView.current) return
      const updates = Array.isArray(result.updatedFiles) ? result.updatedFiles : []
      if (updates.length) {
        const merged = mergeFilesList(filesRef.current, updates)
        filesRef.current = merged
        setFiles(merged)
      }
      if (updates.length || result.freshness !== undefined) {
        const current = latestView.current
        const nextView: ProjectCanvasView = {
          ...current,
          files: filesRef.current,
          ...(result.freshness ? { freshness: result.freshness } : {}),
        }
        if (!result.freshness && current.freshness) delete (nextView as { freshness?: unknown }).freshness
        latestView.current = nextView
        setView(nextView)
      }
    } catch {
      // Ignore transient background check failures; manual refresh remains available.
    }
  }, [])

  useFolioInvalidate(event => {
    if (!rootPath || !view || !event.target || event.target !== view.projectId) return
    if (event.scope === 'projects' || event.scope === 'archive') {
      void loadProject(rootPath, undefined, false, true)
    } else if (event.scope === 'projectCanvas') {
      void checkDiskChanges(rootPath)
    }
  })

  React.useEffect(() => {
    const controller = new AbortController()
    void loadProjects(controller.signal)
    return () => controller.abort()
  }, [loadProjects])

  React.useEffect(() => {
    setView(null)
    if (!rootPath) return
    const controller = new AbortController()
    void loadProject(rootPath, controller.signal)
    void rpcCall('projectCanvas.watch', { rootPath }).catch(() => {})
    return () => {
      controller.abort()
      void rpcCall('projectCanvas.watch', { rootPath: null }).catch(() => {})
    }
  }, [loadProject, rootPath])

  React.useEffect(() => {
    if (!rootPath) return
    const onFocus = () => {
      const now = Date.now()
      if (applying.current || now - lastFocusCheck.current < 1500) return
      lastFocusCheck.current = now
      void checkDiskChanges(rootPath)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [checkDiskChanges, rootPath])

  const run = React.useCallback((command: ProjectCanvasCommand): Promise<boolean> => {
    const path = rootRef.current
    if (!path || !latestView.current || applying.current) return Promise.resolve(false)
    applying.current = true
    setSaving(true)
    setError('')
    setFeedback('')
    setFailedCommand(null)

    const submit = (expectedRevision: number) => rpcCall<ProjectCanvasPatch>('projectCanvas.apply', {
      rootPath: path, expectedRevision, command,
    })
    const write = writeQueue.current.then(async () => {
      try {
        if (rootRef.current !== path || !latestView.current) return false
        const result = await submit(latestView.current.document.revision)
        publishPatch(result)
        return true
      } catch (err) {
        setError('保存失败：' + message(err))
        setFailedCommand(command)
        return false
      } finally {
        applying.current = false
        setSaving(false)
      }
    })
    writeQueue.current = write
    return write
  }, [publishPatch])

  const retry = React.useCallback(async () => {
    if (!failedCommand || !rootPath || await run(failedCommand)) return
    const note = '已刷新项目。请确认当前状态后再执行操作。'
    await loadProject(rootPath)
    setFailedCommand(null)
    setFeedback(note)
  }, [failedCommand, loadProject, rootPath, run])

  const refresh = React.useCallback(() => {
    if (applying.current) return
    setFailedCommand(null)
    setFeedback('')
    return rootPath ? loadProject(rootPath, undefined, true) : loadProjects()
  }, [loadProject, loadProjects, rootPath])

  const selectBranch = React.useCallback(async (branchId: string, stageId?: string) => {
    if (!view) return
    if (view.document.activeBranchId !== branchId && !await run({ type: 'selectBranch', branchId })) return
    setHighlightedStage(stageId ?? '')
  }, [run, view])

  const locateAsset = React.useCallback((id: string, branchId?: string) => setLocatedAsset({ id, branchId }), [])

  const file = React.useCallback(async (relPath: string, operation: 'preview' | 'open' | 'reveal') => {
    if (!rootPath) return
    setError('')
    try {
      await rpcCall('projectCanvas.file', { rootPath, relPath, operation })
    } catch (err) {
      setError('无法访问文件：' + message(err))
    }
  }, [rootPath])

  const createFile = React.useCallback(async (
    input: Omit<ProjectCanvasCreateFileInput, 'rootPath' | 'expectedRevision'> & { readonly openAfter?: boolean },
  ): Promise<boolean> => {
    const path = rootRef.current
    if (!path || !latestView.current || applying.current) return false
    applying.current = true
    setSaving(true)
    setError('')
    setFeedback('')
    setFailedCommand(null)

    const { openAfter, ...payload } = input
    const cleanDir = payload.relDir.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
    const cleanName = payload.fileName.trim()
    const createdRelPath = cleanDir ? `${cleanDir}/${cleanName}` : cleanName

    const work = writeQueue.current.then(async () => {
      try {
        if (rootRef.current !== path || !latestView.current) return false
        const result = await rpcCall<ProjectCanvasView>('projectCanvas.createFile', {
          ...payload,
          rootPath: path,
          expectedRevision: latestView.current.document.revision,
        })
        publishView(result)
        setFeedback('已新建并关联：' + createdRelPath)
        if (openAfter) {
          void rpcCall('projectCanvas.file', { rootPath: path, relPath: createdRelPath, operation: 'open' }).catch(() => {})
        }
        return true
      } catch (err) {
        setError('新建文件失败：' + message(err))
        return false
      } finally {
        applying.current = false
        setSaving(false)
      }
    })
    writeQueue.current = work
    return work
  }, [publishView])

  const queueArchive = React.useCallback(async (libraryId?: string) => {
    if (!rootPath) return false
    setError('')
    setFeedback('')
    try {
      await rpcCall('archive.projectCanvas.queue', { rootPath, libraryId })
      setFeedback('已加入归档队列，可在任务监控中查看进度。')
      return true
    } catch (err) {
      setError('无法加入归档队列：' + message(err))
      return false
    }
  }, [rootPath])

  const canvas = React.useMemo(() => ({
    projects, rootPath, selectProject, view, loading, saving, error, feedback, run, refresh, retry,
    canRetry: failedCommand !== null, selectBranch, highlightedStage, setHighlightedStage,
    locatedAsset, locateAsset, file, createFile, queueArchive, previewPath, setPreviewPath,
  }), [projects, rootPath, selectProject, view, loading, saving, error, feedback, run, refresh, retry,
    failedCommand, selectBranch, highlightedStage, locatedAsset, locateAsset, file, createFile, queueArchive, previewPath])

  return { canvas, files }
}

const ProjectCanvasContext = React.createContext<ReturnType<typeof useProjectCanvasState>['canvas'] | null>(null)
const CanvasFilesContext = React.createContext<readonly ProjectCanvasFile[]>([])

export function ProjectCanvasProvider({ children }: Pick<FrameProviderProps, 'children'>) {
  const { canvas, files } = useProjectCanvasState()
  return <ProjectCanvasContext.Provider value={canvas}>
    <CanvasFilesContext.Provider value={files}>{children}</CanvasFilesContext.Provider>
  </ProjectCanvasContext.Provider>
}

export function useProjectCanvas() {
  const canvas = React.useContext(ProjectCanvasContext)
  if (!canvas) throw new Error('Project canvas provider is missing')
  return canvas
}

export function useCanvasFiles(): readonly ProjectCanvasFile[] {
  return React.useContext(CanvasFilesContext)
}
