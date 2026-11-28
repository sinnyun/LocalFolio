import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import {
  FolioError,
  PluginManifestSchema,
  defineAction,
  type ActionDef,
  type ActionExecuteOptions,
  type AnyActionDef,
  type FolioRuntimeService,
  type FolioStorageService,
} from '@folio/base-contract'
import {
  computePlanHash,
  createConfirmationBroker,
  toConfirmationDetails,
} from './confirmation.js'
import { createDefaultPluginManifest } from './default-manifest.js'
import {
  buildDshAdmission,
  resolveDshOrigins,
  type CordisHostLike,
} from './dsh-admission.js'
import {
  createEventBus,
  createRpcApp,
  type AdmissionCheck,
  type FolioRpc,
  type ManagedEventBus,
} from './rpc.js'

export interface CreateFolioRuntimeOptions {
  readonly storage: FolioStorageService
  readonly routePrefix?: string
  readonly admit?: AdmissionCheck
  readonly trustedOrigins?: readonly string[] | (() => readonly string[])
}

export interface ManagedFolioRuntime extends FolioRuntimeService {
  readonly events: ManagedEventBus
  readonly rpc: FolioRpc
  dispose(): void
}

export function createFolioRuntimeService(options: CreateFolioRuntimeOptions): ManagedFolioRuntime {
  const routePrefix = options.routePrefix ?? '/lf'
  const events = createEventBus()
  const actions = new Map<string, AnyActionDef>()
  const confirmations = createConfirmationBroker()

  // Reserve runtime's own isolated plugin namespace
  options.storage.forPlugin('base-runtime-host')

  const registerAction = <TInput extends z.ZodType, TOutput>(
    action: ActionDef<TInput, TOutput>,
  ): (() => void) => {
    if (actions.has(action.id)) {
      throw new FolioError('duplicate_action', `动作已注册: ${action.id}`, 409)
    }
    actions.set(action.id, action as unknown as AnyActionDef)
    return () => {
      actions.delete(action.id)
    }
  }

  const executeAction = async <T = unknown>(
    id: string,
    rawInput: unknown,
    execOpts?: ActionExecuteOptions,
  ): Promise<T> => {
    const action = actions.get(id)
    if (!action) throw new FolioError('action_not_found', `未知动作: ${id}`, 404)
    const parsed = action.parseInput(rawInput)
    const idempotencyKey = execOpts?.idempotencyKey?.trim() || undefined
    const run = async (): Promise<T> =>
      (await action.run(parsed, {
        runtime,
        source: execOpts?.source ?? 'internal',
        signal: execOpts?.signal,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      })) as T

    const planHash =
      idempotencyKey || action.risk === 'critical' ? computePlanHash(id, parsed) : ''

    // 幂等：同键必须绑定同一动作与参数指纹；命中缓存或正在执行中的同键任务直接复用。
    if (idempotencyKey) {
      const cached = confirmations.findResult(idempotencyKey, id, planHash)
      if (cached.hit) return cached.data as T
      if (cached.conflict) {
        throw new FolioError(
          'idempotency_conflict',
          '同一幂等键不能用于不同的动作或参数',
          409,
          { actionId: id, idempotencyKey },
        )
      }
      const runningStatus = confirmations.runningState(idempotencyKey, id, planHash)
      if (runningStatus === 'conflict') {
        throw new FolioError(
          'idempotency_conflict',
          '同一幂等键正在执行不同的动作或参数',
          409,
          { actionId: id, idempotencyKey },
        )
      }
      if (runningStatus === 'same') {
        return (await confirmations.runOnce(idempotencyKey, run, { actionId: id, planHash })) as T
      }
    }

    if (action.risk === 'critical') {
      if (!idempotencyKey) {
        throw new FolioError(
          'idempotency_key_required',
          `危险动作必须带幂等键：${action.title}`,
          400,
          { actionId: id, risk: action.risk },
        )
      }
      const confirmation = execOpts?.confirmation
      if (!confirmation) {
        const challenge = confirmations.issue(id, planHash, idempotencyKey)
        throw new FolioError(
          'confirmation_required',
          `危险动作需要二次确认：${action.title}`,
          409,
          toConfirmationDetails(id, challenge),
        )
      }
      const verdict = confirmations.verify(id, planHash, confirmation, idempotencyKey)
      if (!verdict.ok) {
        throw new FolioError(verdict.code, verdict.message, 409, {
          actionId: id,
          risk: action.risk,
          planHash,
        })
      }
      // 先消费再执行：宁可让客户端重新申请确认，也不允许同一份确认被执行两次。
      confirmations.consume(confirmation.challengeId)
    }

    if (!idempotencyKey) return run()

    return (await confirmations.runOnce(
      idempotencyKey,
      async () => {
        const data = await run()
        confirmations.cacheResult(idempotencyKey, data, id, planHash)
        return data
      },
      { actionId: id, planHash },
    )) as T
  }

  const rpc = createRpcApp({
    routePrefix,
    executeAction,
    hasAction: id => actions.has(id),
    events,
    admit: options.admit,
    trustedOrigins: options.trustedOrigins,
  })

  const runtime: ManagedFolioRuntime = {
    routePrefix,
    storage: options.storage,
    events,
    rpc,
    registerAction,
    registerRoute: rpc.registerRoute,
    getAction: id => actions.get(id),
    listActions: () => Array.from(actions.values()),
    executeAction,
    dispose() {
      disposeBuiltins()
      confirmations.dispose()
      rpc.dispose()
      events.dispose()
    },
  }

  const manifestStore = options.storage.sharedJsonStore(
    'plugins-manifest.json',
    PluginManifestSchema,
    createDefaultPluginManifest,
  )

  const builtinDisposers = [
    registerAction(
      defineAction({
        id: 'system.info',
        title: '底座运行信息',
        tier: 'read',
        input: z.object({}).default({}),
        run: () => ({
          rootDir: options.storage.rootDir,
          pluginsDir: options.storage.pluginsDir,
          fsProvider: options.storage.fs.provider,
          registeredStoragePlugins: options.storage.listRegisteredPlugins(),
          actionIds: runtime.listActions().map(a => a.id),
          sseSubscribers: events.subscriberCount(),
        }),
      }),
    ),
    registerAction(
      defineAction({
        id: 'plugins.manifest.get',
        title: '读取插件与扩展清单',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => {
          try {
            return await manifestStore.read()
          } catch {
            // A manifest written by the old core/shell/app taxonomy fails the v2
            // schema; replace it with the current defaults instead of surfacing it.
            return await manifestStore.write(createDefaultPluginManifest())
          }
        },
      }),
    ),
    registerAction(
      defineAction({
        id: 'plugins.manifest.save',
        title: '保存插件与扩展清单',
        tier: 'modify',
        input: PluginManifestSchema,
        run: async input => {
          const saved = await manifestStore.write(input)
          events.emitInvalidate('plugins')
          return saved
        },
      }),
    ),
  ]

  const disposeBuiltins = (): void => {
    for (const d of builtinDisposers.reverse()) d()
  }

  return runtime
}

export const name = 'base-runtime-host'
export const inject = ['folioStorage'] as const

export function apply(ctx: Context): void {
  const hostCtx = ctx as unknown as CordisHostLike
  const runtime = createFolioRuntimeService({
    storage: ctx.folioStorage,
    routePrefix: '/lf',
    admit: buildDshAdmission(hostCtx),
    trustedOrigins: () => resolveDshOrigins(hostCtx),
  })

  ctx.effect(() => {
    const disposeProvide = ctx.provide('folioRuntime', runtime)
    return () => {
      runtime.dispose()
      disposeProvide()
    }
  }, 'base-runtime-host: provide folioRuntime')

  hostCtx.inject(['webServer'], scope => {
    if (!scope.webServer) return
    scope.effect(
      () =>
        scope.webServer!.register({
          kind: 'prefix',
          path: runtime.routePrefix,
          handler: runtime.rpc.nodeHandler,
        }),
      'base-runtime-host: webServer /lf route',
    )
  })
}

export { createEventBus, createRpcApp, hasSameOrigin } from './rpc.js'
export type { AdmissionCheck, AdmissionRequestLike, FolioRpc, ManagedEventBus } from './rpc.js'
export { createDefaultPluginManifest } from './default-manifest.js'
export { buildDshAdmission, resolveDshOrigins } from './dsh-admission.js'
export type {
  ConnectionSeamLike,
  CordisHostLike,
  WebAppLike,
  WebServerLike,
} from './dsh-admission.js'
