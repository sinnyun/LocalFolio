import type { Context } from '@deepseek-ai/cordis'
import {
  FolioError,
  registerEnvCheckItems,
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

  registerEnvCheckItems(
    ctx,
    () => [
      {
        id: 'zpaqfranz',
        name: 'zpaqfranz',
        category: 'archive',
        description: 'ZPAQ 去重归档引擎，项目库打包、校验与按需提取都依赖它。',
        homepage: 'https://github.com/fcorbelli/zpaqfranz/releases',
        command: 'zpaqfranz.exe',
        versionArgs: ['-v'],
        parseVersion: raw =>
          /zpaqfranz\s+v?([0-9]+(?:\.[0-9]+)*[a-z]?)/i.exec(raw)?.[1] ??
          /\bversion\s+v?([0-9]+(?:\.[0-9]+)*[a-z]?)/i.exec(raw)?.[1] ??
          null,
        minimumVersion: '65.11',
        requirements: [
          { pluginId: '@folio/feature-archive-host', label: '项目去重归档与校验' },
          { pluginId: '@folio/feature-archive-ui', label: '归档包导出与提取界面' },
        ],
        installKind: 'managed-download',
        installLabel: '一键下载安装',
        canImportLocal: true,
        readStatus: async () => {
          const status = await ctx.folioRuntime.executeAction<{
            installed?: boolean
            version?: string | null
            binaryPath?: string | null
            source?: string
            supportsChunkBackup?: boolean
            settings?: { customBinaryPath?: string }
          }>('archive.tool.status', {}, { source: 'internal' })
          if (typeof status?.installed !== 'boolean') return null
          const chunk = status.supportsChunkBackup ? '，支持分卷追加' : ''
          const custom = status.settings?.customBinaryPath?.trim()
          return {
            installed: status.installed,
            version: status.version ?? null,
            binaryPath: status.binaryPath ?? null,
            detail: status.installed
              ? `归档插件报告可用（${status.source ?? 'none'}${chunk}）`
              : '归档插件报告未找到可用 zpaqfranz',
            config: {
              actionId: 'archive.settings.update',
              fields: [
                {
                  id: 'customBinaryPath',
                  label: '自定义 zpaqfranz.exe 路径',
                  actionField: 'customBinaryPath',
                  value: custom ? custom : null,
                  placeholder: '留空自动使用系统 PATH 或托管副本',
                  kind: 'text',
                },
              ],
            },
          }
        },
        configure: async values => {
          await ctx.folioRuntime.executeAction('archive.settings.update', values, { source: 'internal' })
        },
        applyBinaryPath: async binaryPath => {
          await ctx.folioRuntime.executeAction(
            'archive.settings.update',
            { customBinaryPath: binaryPath },
            { source: 'internal' },
          )
          return '已写回 archive.settings.update'
        },
      },
    ],
    'feature-archive-host: register zpaqfranz onto folioEnvCheck',
  )
}

export default { name, inject, apply }
export * from './types.js'
export * from './archive-tool.js'
export * from './archive-service.js'
