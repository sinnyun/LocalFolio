import type { Context } from '@deepseek-ai/cordis'
import {
  FolioError,
  type FolioNativeService,
  type FolioProjectsHostService,
  type FolioRuntimeService,
  type FolioStorageService,
  type FolioTasksService,
} from '@folio/base-contract'
import { createProjectArchiveService, type ArchiveCliRunner } from './archive-service.js'
import { createArchiveToolManager } from './archive-tool.js'
import {
  createArchiveTasksDisposers,
  type ActiveMountEntry,
  type ArchiveHostContext,
} from './archive-tasks.js'
import {
  createArchiveMaintenanceActionDisposers,
  createArchiveToolActionDisposers,
} from './archive-actions-tools.js'
import {
  createArchiveProjectActionDisposers,
  createArchiveRestoreActionDisposers,
} from './archive-actions-project.js'
import type { ArchiveMountSessionInfo, ArchiveToolStatus } from './types.js'

export interface RegisterFeatureArchiveHostOptions {
  readonly runtime: FolioRuntimeService
  readonly storage: FolioStorageService
  readonly tasks: FolioTasksService
  readonly native: FolioNativeService
  readonly projectsHost?: FolioProjectsHostService | null
  readonly runner?: ArchiveCliRunner
}

export interface ManagedFeatureArchiveHost {
  attachProjectsHost(projectsHost: FolioProjectsHostService): () => void
  dispose(): void
}

export function registerFeatureArchiveHost(
  options: RegisterFeatureArchiveHostOptions,
): ManagedFeatureArchiveHost {
  const { runtime, storage, tasks, native } = options
  const pluginStorage = storage.forPlugin('feature-archive-host')
  const toolManager = createArchiveToolManager(pluginStorage)
  const archiveService = createProjectArchiveService({
    toolManager,
    native,
    runner: options.runner,
    tasks,
  })

  let attachedProjectsHost: FolioProjectsHostService | null = options.projectsHost ?? null
  let attachedResolverDisposer: (() => void) | null = null
  const activeMounts = new Map<string, ActiveMountEntry>()

  const listActiveMountInfos = (): ArchiveMountSessionInfo[] =>
    Array.from(activeMounts.values()).map(entry => entry.info)

  const getStatusWithMounts = async (): Promise<ArchiveToolStatus> => {
    const base = await toolManager.getStatus()
    return {
      ...base,
      activeMounts: listActiveMountInfos(),
    }
  }

  const unmountProjectIfMounted = async (projectId: string): Promise<boolean> => {
    const entry = activeMounts.get(projectId)
    if (!entry) return false
    activeMounts.delete(projectId)
    await entry.handle.unmount().catch(() => {})
    runtime.events.emitInvalidate('archive', projectId)
    return true
  }

  const requireProjectsHost = (): FolioProjectsHostService => {
    if (!attachedProjectsHost) {
      throw new FolioError(
        'projects_host_unavailable',
        '项目库后端服务未就绪（workspace-projects-host）',
        503,
      )
    }
    return attachedProjectsHost
  }

  const attachProjectsHost = (projectsHost: FolioProjectsHostService): (() => void) => {
    attachedResolverDisposer?.()
    attachedProjectsHost = projectsHost
    attachedResolverDisposer = projectsHost.registerFileResolver({
      id: 'feature-archive-zpaq',
      order: 10,
      async resolveForOpen(ctx) {
        if (ctx.archive?.mode !== 'archived' || !ctx.archive.archiveFileName) return null
        const localPath = await archiveService.ensureExtractedFile({
          projectPath: ctx.project.path,
          projectId: ctx.project.id,
          projectName: ctx.project.name,
          archiveFileName: ctx.archive.archiveFileName,
          relPath: ctx.relPath,
          thumbKey: ctx.thumbKey ?? 'open',
          signal: ctx.signal,
        })
        return { localPath, extractedFromArchive: true }
      },
      async resolveForMedia(ctx) {
        if (ctx.archive?.mode !== 'archived' || !ctx.archive.archiveFileName) return null
        const localPath = await archiveService.ensureExtractedFile({
          projectPath: ctx.project.path,
          projectId: ctx.project.id,
          projectName: ctx.project.name,
          archiveFileName: ctx.archive.archiveFileName,
          relPath: ctx.relPath,
          thumbKey: ctx.thumbKey ?? 'media',
          signal: ctx.signal,
        })
        return { localPath }
      },
      async resolveForReveal(ctx) {
        if (ctx.archive?.mode !== 'archived' || !ctx.archive.archiveFileName) return null
        const artifacts = await archiveService.listArchiveArtifacts(
          ctx.project.path,
          ctx.archive.archiveFileName,
        )
        return { localPath: artifacts.primaryRevealPath ?? ctx.project.path }
      },
    })

    return () => {
      attachedResolverDisposer?.()
      attachedResolverDisposer = null
      if (attachedProjectsHost === projectsHost) {
        attachedProjectsHost = null
      }
    }
  }

  if (options.projectsHost) {
    attachProjectsHost(options.projectsHost)
  }

  const hostContext: ArchiveHostContext = {
    runtime,
    tasks,
    native,
    toolManager,
    archiveService,
    mounts: activeMounts,
    get projectsHost() {
      return attachedProjectsHost
    },
    requireProjectsHost,
    attachProjectsHost,
    listActiveMountInfos,
    unmountProjectIfMounted,
    getStatusWithMounts,
  }

  const disposers = [
    ...createArchiveTasksDisposers(hostContext),
    ...createArchiveToolActionDisposers(hostContext),
    ...createArchiveRestoreActionDisposers(hostContext),
    ...createArchiveMaintenanceActionDisposers(hostContext),
    ...createArchiveProjectActionDisposers(hostContext),
  ]

  return {
    attachProjectsHost,
    dispose() {
      for (const entry of activeMounts.values()) {
        void entry.handle.unmount().catch(() => {})
      }
      activeMounts.clear()
      attachedResolverDisposer?.()
      attachedResolverDisposer = null
      attachedProjectsHost = null
      for (const dispose of disposers.reverse()) dispose()
    },
  }
}

export const name = 'feature-archive-host'
export const inject = ['folioRuntime', 'folioStorage', 'folioTasks', 'folioNative'] as const

export function apply(ctx: Context): void {
  let host: ManagedFeatureArchiveHost | null = null

  ctx.effect(() => {
    host = registerFeatureArchiveHost({
      runtime: ctx.folioRuntime,
      storage: ctx.folioStorage,
      tasks: ctx.folioTasks,
      native: ctx.folioNative,
      projectsHost: ctx.get('folioProjectsHost'),
    })
    return () => {
      host?.dispose()
      host = null
    }
  }, 'feature-archive-host: archive actions & zpaqfranz tool manager')

  ;(
    ctx as unknown as {
      inject(
        deps: string[],
        cb: (scope: Context) => void,
      ): void
    }
  ).inject(['folioProjectsHost'], scope => {
    if (!scope.folioProjectsHost) return
    scope.effect(
      () => host?.attachProjectsHost(scope.folioProjectsHost!) ?? (() => {}),
      'feature-archive-host: attach ProjectFileResolver onto folioProjectsHost',
    )
  })
}

export default { name, inject, apply }
export * from './types.js'
export * from './archive-tool.js'
export * from './archive-service.js'
