import * as React from 'react'
import type {
  FolioInteractionsService,
  ProjectsUiContextMenuAction,
  ProjectsUiExtension,
  ProjectsUiExtensionContext,
  ProjectsUiFileInfo,
} from '@folio/base-contract'
import { rpcCall } from '@folio/base-contract/rpc'
import { patchProjectSummaryInIndex } from '../merge.js'
import type {
  LibraryIndex,
  ProjectDetailResult,
  ProjectFileEntry,
  ProjectManifest,
  ProjectSummary,
} from '../types.js'

export interface ProjectMenusDeps {
  readonly interactions: FolioInteractionsService | undefined
  readonly projectManifest: ProjectManifest | null
  readonly selectedProject: ProjectSummary | null
  readonly selectedProjectIdRef: React.MutableRefObject<string | null>
  readonly indexData: LibraryIndex
  readonly aiAvailable: boolean
  readonly extensions: readonly ProjectsUiExtension[]
  readonly extensionContext: ProjectsUiExtensionContext
  readonly setSelectedProjectId: (id: string | null) => void
  readonly openFile: (file: ProjectsUiFileInfo) => Promise<void>
  readonly previewFile: (file: ProjectFileEntry) => Promise<void>
  readonly revealPath: (relPath?: string) => Promise<void>
  readonly updateProjectMeta: (patch: { readonly coverRelPath?: string | null }) => Promise<void>
  readonly copyText: (text: string, label: string) => Promise<void>
  readonly extractProjectById: (projectId: string, applyCover?: boolean) => Promise<void>
  readonly setIndexData: React.Dispatch<React.SetStateAction<LibraryIndex | undefined>>
  readonly applyManifest: (manifest: ProjectManifest) => void
  readonly markSelfApplied: (key: string) => void
  readonly refreshSingleProject: (
    projectId: string,
    opts?: { readonly refreshOpenDetail?: boolean },
  ) => Promise<void>
}

/** 拆出项目与文件右键菜单注册及打开封装，控制 `use-project-actions.ts` 体积。 */
export function useProjectMenus({
  interactions,
  projectManifest,
  selectedProject,
  selectedProjectIdRef,
  indexData,
  aiAvailable,
  extensions,
  extensionContext,
  setSelectedProjectId,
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
}: ProjectMenusDeps) {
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
        const actions: ProjectsUiContextMenuAction[] = [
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
        const actions: ProjectsUiContextMenuAction[] = [
          {
            id: 'ai-extract',
            label: 'AI 提取项目信息',
            disabled: !aiAvailable,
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
    selectedProjectIdRef,
    indexData.projects,
    aiAvailable,
    extensions,
    extensionContext,
    setSelectedProjectId,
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
    openFileContextMenu,
    openProjectContextMenu,
  }
}
