import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import { toast } from '@folio/base-ui-kit/client'
import {
  makePageKey,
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
} from '../types.js'

/**
 * Provider 内由本 hook 读取的 state 与稳定助手。
 *
 * `activeProjectId()` 读渲染期赋值的 `activeProjectIdRef.current`，
 * 与搬移前动作里直接读 ref 的语义一致，不要改成 effect 同步。
 */
export interface MaterialsActionsCore {
  readonly activeFileFilter: string
  readonly viewLayer: MaterialsViewLayer
  readonly selectedPageKeys: ReadonlySet<string>
  readonly editorTarget: { readonly fileId: string; readonly artboardIndex: number } | null
  readonly visiblePages: readonly MaterialPageSummary[]
  readonly setActiveFileFilter: React.Dispatch<React.SetStateAction<string>>
  readonly setViewLayer: React.Dispatch<React.SetStateAction<MaterialsViewLayer>>
  readonly setSelectedPageKeys: React.Dispatch<React.SetStateAction<Set<string>>>
  readonly setEditorTarget: React.Dispatch<
    React.SetStateAction<{ readonly fileId: string; readonly artboardIndex: number } | null>
  >
  readonly setProjectsState: React.Dispatch<React.SetStateAction<ProjectsState>>
  readonly setCatalog: React.Dispatch<React.SetStateAction<CatalogResponse>>
  readonly setStatus: React.Dispatch<React.SetStateAction<VectorCraftStatus | null>>
  readonly setMutating: React.Dispatch<React.SetStateAction<boolean>>
  readonly activeProjectId: () => string | null
  readonly refreshProjectData: (projectId: string | null) => Promise<void>
  readonly refreshAll: () => Promise<void>
  readonly applyUpdatedFileState: (updatedFile: MaterialFileState) => void
}

export function useMaterialsActions(core: MaterialsActionsCore) {
  const {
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
  } = core

  const selectProject = React.useCallback(
    async (projectId: string) => {
      setActiveFileFilter('all')
      setSelectedPageKeys(new Set())
      setEditorTarget(null)
      if (viewLayer === 'editor') setViewLayer('pages')
      const res = await rpcCall<{ state: ProjectsState }>('materials.projects.update', {
        id: projectId,
        setActive: true,
      })
      setProjectsState(res.state)
      await refreshProjectData(projectId)
    },
    [refreshProjectData, viewLayer],
  )

  const createProject = React.useCallback(
    async (name: string, description?: string): Promise<MaterialProject | null> => {
      setMutating(true)
      try {
        const res = await rpcCall<{ state: ProjectsState; project: MaterialProject }>(
          'materials.projects.create',
          { name, description },
        )
        setProjectsState(res.state)
        setActiveFileFilter('all')
        setSelectedPageKeys(new Set())
        setEditorTarget(null)
        await refreshProjectData(res.project.id)
        toast({ title: `已创建项目「${res.project.name}」`, tone: "success" })
        return res.project
      } catch (err) {
        toast({ title: '新建项目失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
        return null
      } finally {
        setMutating(false)
      }
    },
    [refreshProjectData],
  )

  const renameProject = React.useCallback(
    async (projectId: string, name: string) => {
      const res = await rpcCall<{ state: ProjectsState }>('materials.projects.update', {
        id: projectId,
        name,
      })
      setProjectsState(res.state)
      toast({ title: '项目名称已更新', tone: "success" })
    },
    [],
  )

  const deleteProject = React.useCallback(
    async (projectId: string) => {
      const res = await rpcCall<{ state: ProjectsState }>('materials.projects.delete', {
        id: projectId,
      })
      setProjectsState(res.state)
      const nextId = res.state.activeProjectId ?? res.state.projects[0]?.id ?? null
      setActiveFileFilter('all')
      setSelectedPageKeys(new Set())
      setEditorTarget(null)
      setViewLayer('pages')
      await refreshProjectData(nextId)
      toast({ title: '项目已删除', tone: "success" })
    },
    [refreshProjectData],
  )

  const addFilesByPaths = React.useCallback(
    async (projectId: string, paths: readonly string[]) => {
      if (paths.length === 0) return
      setMutating(true)
      try {
        await rpcCall('materials.files.add', { projectId, paths })
        await refreshAll()
        toast({ title: `已添加 ${paths.length} 个 VectorCraft 文件`, tone: "success" })
      } catch (err) {
        toast({ title: '添加文件失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
      } finally {
        setMutating(false)
      }
    },
    [refreshAll],
  )

  const addFilesViaPicker = React.useCallback(
    async (projectId: string) => {
      const pick = await rpcCall<{ supported: boolean; cancelled: boolean; paths: string[] }>(
        'materials.dialog.pickFiles',
        { multi: true },
      )
      if (!pick.supported) {
        toast({ title: '当前环境不支持原生文件对话框，请使用路径输入', tone: "info" })
        return
      }
      if (pick.cancelled || pick.paths.length === 0) return
      await addFilesByPaths(projectId, pick.paths)
    },
    [addFilesByPaths],
  )

  const pickSaveFilePath = React.useCallback(async (defaultName?: string) => {
    const pick = await rpcCall<{
      supported: boolean
      cancelled: boolean
      filePath: string | null
    }>('materials.dialog.pickSaveFile', { defaultName })
    if (!pick.supported || pick.cancelled) return null
    return pick.filePath
  }, [])

  const pickFolderPath = React.useCallback(async (initialDir?: string) => {
    const pick = await rpcCall<{
      supported: boolean
      cancelled: boolean
      folderPath: string | null
    }>('materials.dialog.pickFolder', { initialDir })
    if (!pick.supported || pick.cancelled) return null
    return pick.folderPath
  }, [])

  const createNewA3File = React.useCallback(
    async (input: {
      projectId: string
      filePath: string
      title?: string
      artboardCount?: number
    }) => {
      setMutating(true)
      try {
        await rpcCall('materials.files.create', input)
        await refreshAll()
        toast({ title: '已新建 A3 横版 VectorCraft 文件', tone: "success" })
      } catch (err) {
        toast({ title: '新建文件失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
      } finally {
        setMutating(false)
      }
    },
    [refreshAll],
  )

  const removeFileFromProject = React.useCallback(
    async (projectId: string, fileId: string) => {
      await rpcCall('materials.files.remove', { projectId, fileId })
      if (activeFileFilter === fileId) setActiveFileFilter('all')
      if (editorTarget?.fileId === fileId) {
        setEditorTarget(null)
        setViewLayer('pages')
      }
      await refreshAll()
      toast({ title: '已从项目中移除文件', tone: "success" })
    },
    [activeFileFilter, editorTarget, refreshAll],
  )

  const revealPath = React.useCallback(async (targetPath: string) => {
    await rpcCall('materials.files.reveal', { path: targetPath })
  }, [])

  const togglePageSelection = React.useCallback((page: MaterialPageSummary) => {
    const key = makePageKey(page.fileId, page.artboardIndex)
    setSelectedPageKeys(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const selectAllVisiblePages = React.useCallback(() => {
    setSelectedPageKeys(new Set(visiblePages.map(p => makePageKey(p.fileId, p.artboardIndex))))
  }, [visiblePages])

  const clearPageSelection = React.useCallback(() => {
    setSelectedPageKeys(new Set())
  }, [])

  const enterPageEditor = React.useCallback((fileId: string, artboardIndex: number) => {
    setEditorTarget({ fileId, artboardIndex })
    setViewLayer('editor')
  }, [])

  const updatePageHeader = React.useCallback(
    async (
      fileId: string,
      artboardIndex: number,
      fields: MaterialFields,
      renameArtboard = true,
    ) => {
      const projectId = activeProjectId()
      if (!projectId) return
      setMutating(true)
      try {
        const res = await rpcCall<{ file: MaterialFileState; usedLiveControl: boolean }>(
          'materials.pages.updateHeader',
          { projectId, fileId, artboardIndex, fields, renameArtboard },
        )
        applyUpdatedFileState(res.file)
      } catch (err) {
        toast({ title: '写入画板物料信息失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
      } finally {
        setMutating(false)
      }
    },
    [applyUpdatedFileState],
  )

  const addPage = React.useCallback(
    async (fileId: string, fields?: Partial<MaterialFields>) => {
      const projectId = activeProjectId()
      if (!projectId) return
      setMutating(true)
      try {
        const res = await rpcCall<{ file: MaterialFileState; addedIndex: number }>(
          'materials.pages.add',
          {
            projectId,
            fileId,
            fields: fields
              ? {
                  title: fields.title ?? '',
                  showProjectName: fields.showProjectName ?? false,
                  projectNameOverride: fields.projectNameOverride ?? '',
                  material: fields.material ?? '',
                  craft: fields.craft ?? '',
                  size: fields.size ?? '',
                  quantity: fields.quantity ?? '',
                  note: fields.note ?? '',
                }
              : undefined,
          },
        )
        applyUpdatedFileState(res.file)
        if (viewLayer === 'editor') {
          setEditorTarget({ fileId, artboardIndex: res.addedIndex })
        }
        toast({
          title: `已新增第 ${String(res.addedIndex + 1).padStart(2, '0')} 页（A3 横版）`,
          tone: 'success',
        })
      } catch (err) {
        toast({ title: '新增页面失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
      } finally {
        setMutating(false)
      }
    },
    [applyUpdatedFileState, viewLayer],
  )

  const duplicatePage = React.useCallback(
    async (fileId: string, artboardIndex: number) => {
      const projectId = activeProjectId()
      if (!projectId) return
      setMutating(true)
      try {
        const res = await rpcCall<{ file: MaterialFileState }>('materials.pages.duplicate', {
          projectId,
          fileId,
          artboardIndex,
        })
        applyUpdatedFileState(res.file)
        toast({ title: '已复制页面并更新序号', tone: "success" })
      } catch (err) {
        toast({ title: '复制页面失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
      } finally {
        setMutating(false)
      }
    },
    [applyUpdatedFileState],
  )

  const deletePage = React.useCallback(
    async (fileId: string, artboardIndex: number) => {
      const projectId = activeProjectId()
      if (!projectId) return
      setMutating(true)
      try {
        const res = await rpcCall<{ file: MaterialFileState }>('materials.pages.delete', {
          projectId,
          fileId,
          artboardIndex,
        })
        applyUpdatedFileState(res.file)
        if (editorTarget?.fileId === fileId) {
          const nextIdx = Math.min(artboardIndex, Math.max(0, res.file.pages.length - 1))
          setEditorTarget({ fileId, artboardIndex: nextIdx })
        }
        toast({ title: '已删除页面并更新其余页码', tone: "success" })
      } catch (err) {
        toast({ title: '删除页面失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
      } finally {
        setMutating(false)
      }
    },
    [applyUpdatedFileState, editorTarget],
  )

  const reorderPage = React.useCallback(
    async (fileId: string, fromIndex: number, toIndex: number) => {
      const projectId = activeProjectId()
      if (!projectId || fromIndex === toIndex) return
      setMutating(true)
      try {
        const res = await rpcCall<{ file: MaterialFileState }>('materials.pages.reorder', {
          projectId,
          fileId,
          fromIndex,
          toIndex,
        })
        applyUpdatedFileState(res.file)
        if (editorTarget?.fileId === fileId) {
          if (editorTarget.artboardIndex === fromIndex) {
            setEditorTarget({ fileId, artboardIndex: toIndex })
          } else if (
            fromIndex < toIndex &&
            editorTarget.artboardIndex > fromIndex &&
            editorTarget.artboardIndex <= toIndex
          ) {
            setEditorTarget({ fileId, artboardIndex: editorTarget.artboardIndex - 1 })
          } else if (
            fromIndex > toIndex &&
            editorTarget.artboardIndex >= toIndex &&
            editorTarget.artboardIndex < fromIndex
          ) {
            setEditorTarget({ fileId, artboardIndex: editorTarget.artboardIndex + 1 })
          }
        }
        toast({ title: '已调整画板顺序并自动更新序号', tone: "success" })
      } catch (err) {
        toast({ title: '调整顺序失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
      } finally {
        setMutating(false)
      }
    },
    [applyUpdatedFileState, editorTarget],
  )

  const normalizeFileToA3 = React.useCallback(
    async (fileId: string, artboardIndex?: number) => {
      const projectId = activeProjectId()
      if (!projectId) return
      setMutating(true)
      try {
        const res = await rpcCall<{ file: MaterialFileState }>('materials.pages.normalizeA3', {
          projectId,
          fileId,
          artboardIndex,
        })
        applyUpdatedFileState(res.file)
        toast({ title: '已统一为固定 A3 横版尺寸 (420×297mm)', tone: 'success' })
      } catch (err) {
        toast({ title: '调整 A3 尺寸失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
      } finally {
        setMutating(false)
      }
    },
    [applyUpdatedFileState],
  )

  const syncAllHeaders = React.useCallback(
    async (fileId: string) => {
      const projectId = activeProjectId()
      if (!projectId) return
      setMutating(true)
      try {
        const res = await rpcCall<{ file: MaterialFileState }>('materials.pages.syncAllHeaders', {
          projectId,
          fileId,
        })
        applyUpdatedFileState(res.file)
        toast({ title: '已刷新全部画板物料头', tone: "success" })
      } catch (err) {
        toast({ title: '刷新画板失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
      } finally {
        setMutating(false)
      }
    },
    [applyUpdatedFileState],
  )

  const openInVectorCraft = React.useCallback(
    async (fileId: string, artboardIndex?: number) => {
      const projectId = activeProjectId()
      if (!projectId) return
      try {
        const res = await rpcCall<{ usedExistingControl: boolean }>('materials.vc.open', {
          projectId,
          fileId,
          artboardIndex,
        })
        await refreshProjectData(projectId)
        toast({
          title: res.usedExistingControl
            ? '已在当前 VectorCraft 窗口激活并跳转画板'
            : '已启动 VectorCraft 并开启实时双向控制通道',
          tone: 'success',
        })
      } catch (err) {
        toast({ title: '打开 VectorCraft 失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
      }
    },
    [refreshProjectData],
  )

  const syncNow = React.useCallback(
    async (fileId?: string) => {
      const projectId = activeProjectId()
      if (!projectId) return
      setMutating(true)
      try {
        await rpcCall('materials.vc.syncNow', { projectId, fileId })
        await refreshProjectData(projectId)
        toast({ title: '已完成双向同步', tone: "success" })
      } catch (err) {
        toast({ title: '同步失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
      } finally {
        setMutating(false)
      }
    },
    [refreshProjectData],
  )

  const exportSelectedPages = React.useCallback(
    async (input: {
      format: ExportFormat
      outputDir: string
      ppi: number
      mergedPdfFileName?: string
      revealAfterExport?: boolean
      overrideItems?: readonly { fileId: string; artboardIndex: number }[]
    }): Promise<ExportResult | null> => {
      const projectId = activeProjectId()
      if (!projectId) return null

      const items =
        input.overrideItems ??
        visiblePages
          .filter(p => selectedPageKeys.has(makePageKey(p.fileId, p.artboardIndex)))
          .map(p => ({ fileId: p.fileId, artboardIndex: p.artboardIndex }))

      if (items.length === 0) {
        toast({ title: '请先选择至少一个要导出的页面', tone: "info" })
        return null
      }

      setMutating(true)
      try {
        const result = await rpcCall<ExportResult>('materials.export', {
          projectId,
          items,
          format: input.format,
          outputDir: input.outputDir,
          ppi: input.ppi,
          mergedPdfFileName: input.mergedPdfFileName ?? '',
          revealAfterExport: input.revealAfterExport ?? true,
        })
        toast({ title: `导出完成，共生成 ${result.exported.length} 个文件`, tone: "success" })
        return result
      } catch (err) {
        toast({ title: 'VectorCraft 导出失败', description: err instanceof Error ? err.message : String(err), tone: "danger" })
        return null
      } finally {
        setMutating(false)
      }
    },
    [selectedPageKeys, visiblePages],
  )

  const upsertOption = React.useCallback(
    async (input: {
      scope: MaterialDataScope
      id?: string
      category: MaterialFieldCategory
      label?: string
      value: string
      description?: string
    }) => {
      const projectId = activeProjectId() ?? undefined
      const next = await rpcCall<CatalogResponse>('materials.catalog.option.upsert', {
        ...input,
        projectId,
      })
      setCatalog(next)
    },
    [],
  )

  const deleteOptions = React.useCallback(
    async (scope: MaterialDataScope, ids: readonly string[]) => {
      if (ids.length === 0) return
      const projectId = activeProjectId() ?? undefined
      const next = await rpcCall<CatalogResponse>('materials.catalog.option.delete', {
        scope,
        projectId,
        ids,
      })
      setCatalog(next)
    },
    [],
  )

  const copyOption = React.useCallback(
    async (id: string, fromScope: MaterialDataScope, toScope: MaterialDataScope) => {
      const projectId = activeProjectId()
      if (!projectId) return
      const next = await rpcCall<CatalogResponse>('materials.catalog.option.copy', {
        id,
        fromScope,
        toScope,
        projectId,
      })
      setCatalog(next)
      toast({ title: toScope === 'project' ? '已复制到当前项目数据' : '已提升到全局默认数据', tone: "success" })
    },
    [],
  )

  const upsertTemplate = React.useCallback(
    async (input: {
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
    }) => {
      const projectId = activeProjectId() ?? undefined
      const next = await rpcCall<CatalogResponse>('materials.catalog.template.upsert', {
        ...input,
        projectId,
      })
      setCatalog(next)
    },
    [],
  )

  const deleteTemplates = React.useCallback(
    async (scope: MaterialDataScope, ids: readonly string[]) => {
      if (ids.length === 0) return
      const projectId = activeProjectId() ?? undefined
      const next = await rpcCall<CatalogResponse>('materials.catalog.template.delete', {
        scope,
        projectId,
        ids,
      })
      setCatalog(next)
    },
    [],
  )

  const copyTemplate = React.useCallback(
    async (id: string, fromScope: MaterialDataScope, toScope: MaterialDataScope) => {
      const projectId = activeProjectId()
      if (!projectId) return
      const next = await rpcCall<CatalogResponse>('materials.catalog.template.copy', {
        id,
        fromScope,
        toScope,
        projectId,
      })
      setCatalog(next)
      toast({ title: toScope === 'project' ? '模板已复制到项目数据' : '模板已提升到全局默认数据', tone: "success" })
    },
    [],
  )

  const resetCatalogDefaults = React.useCallback(async () => {
    const projectId = activeProjectId() ?? undefined
    const next = await rpcCall<CatalogResponse>('materials.catalog.resetDefaults', { projectId })
    setCatalog(next)
    toast({ title: '已恢复全局默认物料数据', tone: "success" })
  }, [])

  const updateSettings = React.useCallback(async (patch: Partial<MaterialsSettings>) => {
    const res = await rpcCall<{ settings: MaterialsSettings; status: VectorCraftStatus }>(
      'materials.settings.update',
      patch,
    )
    setStatus(res.status)
    toast({ title: 'VectorCraft 设置已保存', tone: "success" })
  }, [])

  return {
    selectProject,
    createProject,
    renameProject,
    deleteProject,
    addFilesViaPicker,
    addFilesByPaths,
    createNewA3File,
    pickSaveFilePath,
    pickFolderPath,
    removeFileFromProject,
    revealPath,
    togglePageSelection,
    selectAllVisiblePages,
    clearPageSelection,
    enterPageEditor,
    updatePageHeader,
    addPage,
    duplicatePage,
    deletePage,
    reorderPage,
    normalizeFileToA3,
    syncAllHeaders,
    openInVectorCraft,
    syncNow,
    exportSelectedPages,
    upsertOption,
    deleteOptions,
    copyOption,
    upsertTemplate,
    deleteTemplates,
    copyTemplate,
    resetCatalogDefaults,
    updateSettings,
  }
}
