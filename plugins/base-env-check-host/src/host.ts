import type { Context } from '@deepseek-ai/cordis'
import type {
  FolioEagleService,
  FolioNativeService,
  FolioRuntimeService,
  FolioStorageService,
  FolioTasksService,
} from '@folio/base-contract'
import { createEnvCheckActionDisposers } from './actions.js'
import { createEnvCheckService, type ManagedEnvCheckService } from './service.js'
import type { FetchLike } from './download.js'

export interface RegisterEnvCheckHostOptions {
  readonly runtime: FolioRuntimeService
  readonly storage: FolioStorageService
  readonly tasks: FolioTasksService
  readonly native: FolioNativeService
  /** Eagle 客户端是可选的：没有它时 Eagle 只按安装路径判断，不再 ping Web API。 */
  readonly eagle?: FolioEagleService | null
  readonly fetchImpl?: FetchLike
  readonly now?: () => number
}

export interface ManagedEnvCheckHost {
  readonly service: ManagedEnvCheckService
  dispose(): void
}

export function registerEnvCheckHost(options: RegisterEnvCheckHostOptions): ManagedEnvCheckHost {
  const service = createEnvCheckService({
    runtime: options.runtime,
    storage: options.storage.forPlugin('base-env-check-host'),
    tasks: options.tasks,
    native: options.native,
    eagle: options.eagle ?? null,
    fetchImpl: options.fetchImpl,
    now: options.now,
  })
  const disposers = createEnvCheckActionDisposers(options.runtime, service)
  return {
    service,
    dispose() {
      for (const dispose of disposers.reverse()) dispose()
      service.dispose()
    },
  }
}

export const name = 'base-env-check-host'
export const inject = ['folioRuntime', 'folioStorage', 'folioTasks', 'folioNative'] as const

export function apply(ctx: Context): void {
  ctx.effect(() => {
    const host = registerEnvCheckHost({
      runtime: ctx.folioRuntime,
      storage: ctx.folioStorage,
      tasks: ctx.folioTasks,
      native: ctx.folioNative,
      eagle: ctx.get('folioEagle'),
    })
    const disposeService = ctx.provide('folioEnvCheck', host.service)
    return () => {
      disposeService()
      host.dispose()
    }
  }, 'base-env-check-host: dependency probes, managed downloads & RPC actions')
}

export default { name, inject, apply }
export * from './types.js'
export * from './catalog.js'
export * from './probe.js'
export * from './download.js'
export * from './service.js'
