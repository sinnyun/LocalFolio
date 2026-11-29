import * as React from 'react'
import type {
  FolioInteractionsService,
  ProjectsUiExtension,
  ProjectsUiExtensionContext,
  ProjectsUiFileInfo,
  TaskSnapshot,
} from '@folio/base-contract'
import { rpcCall } from '@folio/base-contract/rpc'
import { copyTextToClipboard } from '@folio/base-metadata-ui/client'
import { patchProjectSummaryInIndex } from '../merge.js'
import type {
  AiExtractionOutput,
  AiPromptConfig,
  LibraryRoot,
  ProjectAiSamplePreview,
  ProjectCheckResult,
  ProjectDetailResult,
  ProjectFileEntry,
  ProjectSummary,
} from '../types.js'
import { EMPTY_INDEX, type ProjectsDataApi } from './use-projects-data.js'

export interface ProjectsActionsDeps {
  readonly data: ProjectsDataApi
  readonly notify: (msg: string, ok?: boolean) => void
  readonly trackTask: (snapshot: TaskSnapshot) => void
  readonly interactions: FolioInteractionsService | undefined
  readonly extensions: readonly ProjectsUiExtension[]
}

export function useProjectActions({
  data,
  notify,
  trackTask,
  interactions,
  extensions,
}: ProjectsActionsDeps) {
  const {
    indexData,
    aiStatusData,
    selectedProjectIdRef,
    setSelectedProjectId,
    activeLibraryId,
    setActiveLibraryId,
    setOverviewShowAll,
    filteredProjects,
    overviewProjects,
    selectedProject,
    projectManifest,
    setIndexData,
    refetchIndex,
    applyManifest,
    loadProjectDetail,
    refreshSingleProject,
    markSelfApplied,
  } = data

  const [addDialogOpen, setAddDialogOpen] = React.useState(false)
  const [syncingProjectId, setSyncingProjectId] = React.useState<string | null>(null)
  const [checkingProjectId, setCheckingProjectId] = React.useState<string | null>(null)
  const [extractingProjectId, setExtractingProjectId] = React.useState<string | null>(null)
  const [aiApplyCover, setAiApplyCover] = React.useState(true)
  const [batchMode, setBatchMode] = React.useState(false)
  const [selectedProjectIds, setSelectedProjectIds] = React.useState<Set<string>>(() => new Set())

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

  const previewFile = React.useCallback(
    async (file: ProjectFileEntry): Promise<void> => {
      const projectId = selectedProjectIdRef.current
      if (!projectId) return
      try {
        await rpcCall('projects.file.preview', { projectId, relPath: file.relPath })
      } catch (err) {
        notify(err instanceof Error ? err.message : '无法用 Quick Look 预览', false)
      }
    },
    [notify],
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

  /** 读取提示词配置：与项目无关的插件级设置，不需要先打开项目。 */
  const getAiPrompts = React.useCallback(async (): Promise<AiPromptConfig | null> => {
    try {
      return await rpcCall<AiPromptConfig>('projects.ai.prompts.get', {})
    } catch (err) {
      notify(err instanceof Error ? err.message : '读取 AI 提示词失败', false)
      return null
    }
  }, [notify])

  /** 保存提示词覆盖；传空串即恢复默认。成功后返回生效配置。 */
  const saveAiPrompts = React.useCallback(
    async (patch: {
      readonly systemPrompt?: string
      readonly userPromptExtra?: string
    }): Promise<AiPromptConfig | null> => {
      try {
        const config = await rpcCall<AiPromptConfig>('projects.ai.prompts.update', patch)
        const hasOverride = config.systemPromptCustom || config.userPromptExtra.length > 0
        notify(
          hasOverride
            ? '已保存自定义提示词，下一次 AI 提取生效'
            : '已恢复默认提示词，下一次 AI 提取生效',
        )
        return config
      } catch (err) {
        notify(err instanceof Error ? err.message : '保存 AI 提示词失败', false)
        return null
      }
    },
    [notify],
  )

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
            id: 'preview',
            label: '用 Quick Look 预览',
            run: () => void previewFile(fileObj),
          },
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
          actions.splice(3, 0, {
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
    previewFile,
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

  return {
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
  }
}

export type ProjectsActionsApi = ReturnType<typeof useProjectActions>
