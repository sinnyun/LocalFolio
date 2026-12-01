import crypto from 'node:crypto'
import path from 'node:path'
import type { z } from 'zod'
import { FolioError, type PluginStorageNamespace } from '@folio/base-contract'
import type { MaterialCatalogSession } from '@folio/base-contract/material-forms'
import { normalizeLocalPath } from './dialogs.js'
import {
  DEFAULT_CONTROL_PORT,
  MaterialsSettingsSchema,
  PageMetaStateSchema,
  ProjectsStateSchema,
  type MaterialFileRef,
  type MaterialProject,
  type MaterialsSettings,
  type PageMetaState,
  type PageSidecarEntry,
  type ProjectsState,
} from './types.js'

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`
}

export function createMaterialsStore(storage: PluginStorageNamespace, catalog: MaterialCatalogSession) {
  const projectsStore = storage.jsonStore<ProjectsState>(
    'projects.json',
    ProjectsStateSchema as unknown as z.ZodType<ProjectsState>,
    () => ({
      version: 1 as const,
      activeProjectId: null,
      projects: [],
    }),
  )


  const pageMetaStore = storage.jsonStore<PageMetaState>(
    'page-meta.json',
    PageMetaStateSchema as unknown as import('zod').ZodType<PageMetaState>,
    () => ({
      version: 1 as const,
      files: {},
    }),
  )

  const settingsStore = storage.jsonStore('settings.json', MaterialsSettingsSchema, () => ({
    version: 1 as const,
    cliPath: '',
    appPath: '',
    controlPort: DEFAULT_CONTROL_PORT,
    autoWatchFiles: true,
    autoPollLiveControl: true,
    defaultExportDir: '',
  }))

  async function listProjects(): Promise<ProjectsState> {
    return projectsStore.read()
  }

  async function getProject(projectId: string): Promise<MaterialProject> {
    const state = await projectsStore.read()
    const project = state.projects.find(p => p.id === projectId)
    if (!project) {
      throw new FolioError('project_not_found', `物料项目不存在: ${projectId}`, 404)
    }
    return project
  }

  async function createProject(input: {
    readonly name: string
    readonly description?: string
  }): Promise<{ readonly state: ProjectsState; readonly project: MaterialProject }> {
    const trimmed = input.name.trim()
    if (!trimmed) {
      throw new FolioError('invalid_name', '项目名称不能为空', 400)
    }
    const now = Date.now()
    const project: MaterialProject = {
      id: newId('proj'),
      name: trimmed,
      description: (input.description ?? '').trim(),
      files: [],
      createdAt: now,
      updatedAt: now,
    }
    const state = await projectsStore.update(curr => ({
      ...curr,
      activeProjectId: project.id,
      projects: [...curr.projects, project],
    }))
    return { state, project }
  }

  async function updateProject(input: {
    readonly id: string
    readonly name?: string
    readonly description?: string
    readonly setActive?: boolean
  }): Promise<ProjectsState> {
    return projectsStore.update(curr => {
      const idx = curr.projects.findIndex(p => p.id === input.id)
      if (idx < 0) {
        throw new FolioError('project_not_found', `物料项目不存在: ${input.id}`, 404)
      }
      const existing = curr.projects[idx]!
      const nextName = input.name !== undefined ? input.name.trim() : existing.name
      if (!nextName) {
        throw new FolioError('invalid_name', '项目名称不能为空', 400)
      }
      const nextProject: MaterialProject = {
        ...existing,
        name: nextName,
        description:
          input.description !== undefined ? input.description.trim() : existing.description,
        updatedAt: Date.now(),
      }
      const nextProjects = [...curr.projects]
      nextProjects[idx] = nextProject
      return {
        ...curr,
        activeProjectId: input.setActive ? input.id : curr.activeProjectId,
        projects: nextProjects,
      }
    })
  }

  async function deleteProject(projectId: string): Promise<ProjectsState> {
    const nextState = await projectsStore.update(curr => {
      const filtered = curr.projects.filter(p => p.id !== projectId)
      if (filtered.length === curr.projects.length) {
        throw new FolioError('project_not_found', `物料项目不存在: ${projectId}`, 404)
      }
      return {
        ...curr,
        activeProjectId:
          curr.activeProjectId === projectId ? (filtered[0]?.id ?? null) : curr.activeProjectId,
        projects: filtered,
      }
    })

    await catalog.removeProject(projectId)

    return nextState
  }

  async function addFilesToProject(
    projectId: string,
    filePaths: readonly string[],
  ): Promise<{ readonly project: MaterialProject; readonly added: readonly MaterialFileRef[] }> {
    const added: MaterialFileRef[] = []
    const nextState = await projectsStore.update(curr => {
      const idx = curr.projects.findIndex(p => p.id === projectId)
      if (idx < 0) {
        throw new FolioError('project_not_found', `物料项目不存在: ${projectId}`, 404)
      }
      const existing = curr.projects[idx]!
      const seen = new Set(existing.files.map(f => f.path.toLowerCase()))
      const now = Date.now()
      const nextFiles = [...existing.files]
      for (const raw of filePaths) {
        const normalized = normalizeLocalPath(raw)
        if (!normalized) continue
        if (seen.has(normalized.toLowerCase())) continue
        seen.add(normalized.toLowerCase())
        const fileRef: MaterialFileRef = {
          id: newId('vcfile'),
          path: normalized,
          name: path.basename(normalized),
          addedAt: now,
        }
        nextFiles.push(fileRef)
        added.push(fileRef)
      }
      const nextProject: MaterialProject = {
        ...existing,
        files: nextFiles,
        updatedAt: now,
      }
      const nextProjects = [...curr.projects]
      nextProjects[idx] = nextProject
      return { ...curr, projects: nextProjects }
    })

    const project = nextState.projects.find(p => p.id === projectId)!
    return { project, added }
  }

  async function removeFileFromProject(
    projectId: string,
    fileId: string,
  ): Promise<MaterialProject> {
    const nextState = await projectsStore.update(curr => {
      const idx = curr.projects.findIndex(p => p.id === projectId)
      if (idx < 0) {
        throw new FolioError('project_not_found', `物料项目不存在: ${projectId}`, 404)
      }
      const existing = curr.projects[idx]!
      const nextFiles = existing.files.filter(f => f.id !== fileId)
      const nextProject: MaterialProject = {
        ...existing,
        files: nextFiles,
        updatedAt: Date.now(),
      }
      const nextProjects = [...curr.projects]
      nextProjects[idx] = nextProject
      return { ...curr, projects: nextProjects }
    })
    return nextState.projects.find(p => p.id === projectId)!
  }

  async function getFileSidecar(filePath: string): Promise<Record<string, PageSidecarEntry>> {
    const key = normalizeLocalPath(filePath).toLowerCase()
    const meta = await pageMetaStore.read()
    return meta.files[key] ?? {}
  }

  async function setPageSidecar(filePath: string, entry: PageSidecarEntry): Promise<PageMetaState> {
    const key = normalizeLocalPath(filePath).toLowerCase()
    return pageMetaStore.update(curr => ({
      ...curr,
      files: {
        ...curr.files,
        [key]: {
          ...(curr.files[key] ?? {}),
          [entry.artboardKey]: entry,
        },
      },
    }))
  }

  async function removePageSidecar(filePath: string, artboardKey: string): Promise<void> {
    const key = normalizeLocalPath(filePath).toLowerCase()
    await pageMetaStore.update(curr => {
      const fileMap = curr.files[key]
      if (!fileMap || !(artboardKey in fileMap)) return curr
      const nextMap = { ...fileMap }
      delete nextMap[artboardKey]
      return {
        ...curr,
        files: {
          ...curr.files,
          [key]: nextMap,
        },
      }
    })
  }

  async function getSettings(): Promise<MaterialsSettings> {
    return settingsStore.read()
  }

  async function updateSettings(patch: Partial<MaterialsSettings>): Promise<MaterialsSettings> {
    return settingsStore.update(curr => ({
      ...curr,
      ...patch,
    }))
  }

  return {
    listProjects,
    getProject,
    createProject,
    updateProject,
    deleteProject,
    addFilesToProject,
    removeFileFromProject,
    getFileSidecar,
    setPageSidecar,
    removePageSidecar,
    getCatalog: catalog.getCatalog,
    upsertOption: catalog.upsertOption,
    deleteOptions: catalog.deleteOptions,
    copyOption: catalog.copyOption,
    upsertTemplate: catalog.upsertTemplate,
    deleteTemplates: catalog.deleteTemplates,
    copyTemplate: catalog.copyTemplate,
    resetDefaults: catalog.resetDefaults,
    getSettings,
    updateSettings,
  }
}

export type MaterialsStore = ReturnType<typeof createMaterialsStore>
