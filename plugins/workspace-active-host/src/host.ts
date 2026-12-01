import type { Context } from '@deepseek-ai/cordis'
import type {
  FolioNativeService,
  FolioRuntimeService,
  FolioStorageService,
} from '@folio/base-contract'
import { createActiveProjectActionDisposers } from './actions.js'
import { ActiveProjectsStoreSchema, emptyActiveProjectsStore } from './types.js'
import type { ActiveProjectsStore } from './types.js'

export const ACTIVE_PLUGIN_ID = 'workspace-active-host'
export const ACTIVE_STORE_FILE = 'active-projects.json'

export interface RegisterActiveHostOptions {
  readonly runtime: FolioRuntimeService
  readonly storage: FolioStorageService
  /** 原生能力按可选消费：没装 `base-native-host` 时 `pickFolder` 返回 unsupported。 */
  readonly native?: () => FolioNativeService | undefined
  /** 测试注入点。 */
  readonly stat?: (targetPath: string) => Promise<{ isDirectory(): boolean }>
}

export function registerWorkspaceActiveHost(options: RegisterActiveHostOptions): () => void {
  const namespace = options.storage.forPlugin(ACTIVE_PLUGIN_ID)
  const store = namespace.jsonStore<ActiveProjectsStore>(
    ACTIVE_STORE_FILE,
    ActiveProjectsStoreSchema,
    emptyActiveProjectsStore,
    { version: 1 },
  )

  const disposers = createActiveProjectActionDisposers({
    runtime: options.runtime,
    store,
    ...(options.native === undefined ? {} : { native: options.native }),
    ...(options.stat === undefined ? {} : { stat: options.stat }),
  })

  return () => {
    for (const dispose of disposers.reverse()) dispose()
  }
}

export const name = ACTIVE_PLUGIN_ID
export const inject = ['folioRuntime', 'folioStorage'] as const

export function apply(ctx: Context): void {
  ctx.effect(
    () =>
      registerWorkspaceActiveHost({
        runtime: ctx.folioRuntime,
        storage: ctx.folioStorage,
        native: () => ctx.get('folioNative'),
      }),
    'workspace-active-host: active-project persistence and actions',
  )
}

export default { name, inject, apply }

export * from './types.js'
export { normalizeProjectPath, defaultDisplayName } from './paths.js'
export { probeDirectories } from './liveness.js'
export type { DirectoryLiveness, MissingReason } from './liveness.js'
