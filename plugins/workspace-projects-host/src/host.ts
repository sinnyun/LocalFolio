import type { Context } from '@deepseek-ai/cordis'
import {
  FolioError,
  type FolioFsService,
  type FolioLlmService,
  type FolioNativeService,
  type ProjectArchivedLiveFileItem,
  type FolioProjectsHostService,
  type FolioRuntimeService,
  type FolioStorageService,
  type FolioTasksService,
  type FolioThumbsService,
  LibraryIndexSchema,
  type LibraryIndex,
  type ProjectFileResolver,
  type TaskSnapshot,
} from '@folio/base-contract'
import { registerLibraryActions, registerProjectFileActions } from './actions-library.js'
import { registerProjectAiPromptActions } from './actions-ai-prompt.js'
import { registerProjectOrganizationActions } from './actions-organization.js'
import { registerProjectAiBatchActions, registerProjectMetaActions } from './actions-project.js'
import type { DshDefaultModelLike, DshLlmLike } from './ai-extractor.js'
import { createAiPromptStore } from './ai-prompt-store.js'
import { createProjectMetaStore } from './meta-store.js'
import {
  createScanHelpers,
  resolveScannerWorkerPath,
  type ScanDeps,
  type ScanHelpers,
} from './scan.js'
import { createProjectsHostService, registerProjectsRoutes } from './service.js'
import { createProjectThumbService } from './thumb-service.js'

export interface RegisterWorkspaceProjectsHostOptions {
  readonly runtime: FolioRuntimeService
  readonly storage: FolioStorageService
  readonly tasks: FolioTasksService
  readonly native: FolioNativeService
  readonly thumbs: FolioThumbsService
  readonly fs?: FolioFsService
  readonly workerPath?: string | null
  readonly folioLlm?: FolioLlmService
  readonly getFolioLlm?: () => FolioLlmService | undefined
  readonly getLlm?: () => DshLlmLike | undefined
  readonly getDefaultModel?: () => DshDefaultModelLike | undefined
}

export interface ManagedWorkspaceProjectsHost {
  readonly service: FolioProjectsHostService
  dispose(): void
}

/**
 * 组合根构造并注入给各模块的依赖对象。
 *
 * 运行时分两层装配（无环）：`scan`（扫描 / 索引 / 项目同步与 AI 提取助手）
 * → `actions-*` / `service`（动作、路由与 `folioProjectsHost` 实现），两者都不互相 import，
 * 只消费这里的签名。
 */
export interface ProjectsHostDeps extends ScanDeps, ScanHelpers {
  readonly native: FolioNativeService
  readonly storage: FolioStorageService
  readonly getSortedResolvers: () => ProjectFileResolver[]
  readonly fs?: FolioFsService
  /** 跨动作与 resolver 注册共享的单实例 Map（服务实现的 `registerFileResolver` 也写它）。 */
  readonly fileResolvers: Map<string, ProjectFileResolver>
  readonly canvasRoots: Map<string, string>
  readonly canvasLiveFiles: Map<string, ReadonlyMap<string, ProjectArchivedLiveFileItem>>
}

export function createWorkspaceProjectsHost(
  options: RegisterWorkspaceProjectsHostOptions,
): ManagedWorkspaceProjectsHost {
  const { runtime, storage, tasks, native, thumbs, fs: fsService } = options
  const workerPath = options.workerPath !== undefined ? options.workerPath : resolveScannerWorkerPath()
  const readLlm = (): DshLlmLike | undefined => options.getLlm?.()
  const readDefaultModel = (): DshDefaultModelLike | undefined => options.getDefaultModel?.()
  const readFolioLlm = (): FolioLlmService | undefined =>
    options.getFolioLlm?.() ?? options.folioLlm

  const pluginStorage = storage.forPlugin('workspace-projects-host')
  const indexStore = pluginStorage.jsonStore<LibraryIndex>(
    'index.json',
    LibraryIndexSchema,
    () => ({
      version: 1,
      libraries: [],
      projects: [],
    }),
  )
  const metaStore = createProjectMetaStore(pluginStorage, native, fsService)
  const aiPromptStore = createAiPromptStore(pluginStorage)
  const thumbService = createProjectThumbService({ metaStore, thumbs, fs: fsService })
  const fileResolvers = new Map<string, ProjectFileResolver>()
  const canvasRoots = new Map<string, string>()
  const canvasLiveFiles = new Map<string, ReadonlyMap<string, ProjectArchivedLiveFileItem>>()

  const getSortedResolvers = (): ProjectFileResolver[] =>
    Array.from(fileResolvers.values()).sort((a, b) => {
      const oa = a.order ?? 100
      const ob = b.order ?? 100
      if (oa !== ob) return oa - ob
      return a.id.localeCompare(b.id)
    })

  const baseDeps = {
    runtime,
    storage,
    tasks,
    native,
    thumbs,
    fs: fsService,
    indexStore,
    metaStore,
    aiPromptStore,
    thumbService,
    fileResolvers,
    canvasRoots,
    canvasLiveFiles,
    workerPath,
    readLlm,
    readDefaultModel,
    readFolioLlm,
    getSortedResolvers,
  }
  const scanHelpers = createScanHelpers(baseDeps)
  const { enqueueProjectThumbRetry } = scanHelpers
  const deps: ProjectsHostDeps = { ...baseDeps, ...scanHelpers }

  const disposers: (() => void)[] = [
    tasks.registerRetryHandler({
      kind: 'projects-thumbs',
      retry: ({ task, items, wholeTask }) => {
        const params = task.retry?.params ?? {}
        const projectId =
          typeof params.projectId === 'string'
            ? params.projectId
            : typeof task.meta?.projectId === 'string'
              ? task.meta.projectId
              : ''
        if (!projectId) {
          throw new FolioError('task_retry_invalid', '缩略图任务缺少项目标识', 400)
        }
        return enqueueProjectThumbRetry({
          projectId,
          ...(!wholeTask && items.length > 0
            ? { relPaths: items.map(item => item.key) }
            : {}),
          retryOf: task.id,
        }).snapshot()
      },
    }),

    tasks.registerRetryHandler({
      kind: 'projects-ai-batch',
      retry: async ({ task, items }) => {
        const params = task.retry?.params ?? {}
        const res = await runtime.executeAction<{ task: TaskSnapshot | null; total: number }>(
          'projects.ai.extractBatch',
          {
            projectIds: items.map(item => item.key),
            applyCover: params.applyCover !== false,
            retryOf: task.id,
            ...(typeof params.provider === 'string' ? { provider: params.provider } : {}),
            ...(typeof params.model === 'string' ? { model: params.model } : {}),
          },
        )
        return res.task
      },
    }),

    tasks.registerRetryHandler({
      kind: 'projects-batch-sync',
      retry: async ({ task, items }) => {
        const res = await runtime.executeAction<{ task: TaskSnapshot | null; total: number }>(
          'projects.batch.sync',
          {
            projectIds: items.map(item => item.key),
            onlyChanged: false,
            retryOf: task.id,
          },
        )
        return res.task
      },
    }),

    ...registerLibraryActions(deps),
    ...registerProjectMetaActions(deps),
    ...registerProjectFileActions(deps),
    ...registerProjectAiPromptActions(deps),
    ...registerProjectOrganizationActions(runtime, storage),
    ...registerProjectAiBatchActions(deps),
    ...registerProjectsRoutes(deps),
  ]

  const service = createProjectsHostService(deps)

  return {
    service,
    dispose() {
      for (const dispose of disposers.reverse()) dispose()
      fileResolvers.clear()
      canvasRoots.clear()
      canvasLiveFiles.clear()
      thumbService.dispose()
    },
  }
}

export function registerWorkspaceProjectsHost(
  options: RegisterWorkspaceProjectsHostOptions,
): () => void {
  return createWorkspaceProjectsHost(options).dispose
}

export const name = 'workspace-projects-host'
export const inject = [
  'folioRuntime',
  'folioStorage',
  'folioTasks',
  'folioNative',
  'folioThumbs',
  'folioFs',
] as const

export function apply(ctx: Context): void {
  ctx.effect(() => {
    const host = createWorkspaceProjectsHost({
      runtime: ctx.folioRuntime,
      storage: ctx.folioStorage,
      tasks: ctx.folioTasks,
      native: ctx.folioNative,
      thumbs: ctx.folioThumbs,
      fs: ctx.folioFs,
      getFolioLlm: () => ctx.get('folioLlm'),
      getLlm: () =>
        (ctx as unknown as { get?: (k: string) => unknown }).get?.('llm') as
          | DshLlmLike
          | undefined,
      getDefaultModel: () =>
        (ctx as unknown as { get?: (k: string) => unknown }).get?.('agentDefaultModel') as
          | DshDefaultModelLike
          | undefined,
    })
    const disposeProvide = ctx.provide('folioProjectsHost', host.service)
    return () => {
      disposeProvide()
      host.dispose()
    }
  }, 'workspace-projects-host: actions + thumb/media routes + folioProjectsHost')
}

export default { name, inject, apply }

// 这里不再 `export * from '@folio/base-contract'`：那会让每个 import 本模块的 Host 代码
// 在运行时加载整个契约 barrel（含 rpc-client → React）。数据形状请直接从契约层导入。
export * from './classify.js'
export * from './scanner-core.js'
export * from './ai-sampler.js'
export * from './ai-prompt-store.js'
export * from './ai-extractor.js'
