import type {
  FolioRuntimeService,
  FolioTasksService,
  PluginStorageNamespace,
} from '@folio/base-contract'
import type { MaterialsDialogProvider } from './dialogs.js'
import type { MaterialsStore } from './store.js'
import type { MaterialFileRef, MaterialFileState, MaterialProject } from './types.js'
import type { VectorCraftBridge } from './vectorcraft-bridge.js'

/**
 * 组合根（`host.ts`）构造并交给两个 action 模块的共享运行时。
 *
 * 动作模块只能依赖这份签名，不得反向 import `./host.js`；`invalidate` 收敛
 * `runtime.events.emitInvalidate('materials', target)`，`target` 由调用处决定。
 */
export interface MaterialsHostContext {
  readonly store: MaterialsStore
  readonly bridge: VectorCraftBridge
  readonly dialogProvider: MaterialsDialogProvider
  readonly runtime: FolioRuntimeService
  readonly pluginStorage: PluginStorageNamespace
  readonly tasks?: FolioTasksService
  invalidate(target?: string): void
  refreshWatches(): Promise<void>
  resolveProjectFile(
    projectId: string,
    fileId: string,
  ): Promise<{ readonly project: MaterialProject; readonly fileRef: MaterialFileRef }>
  inspectSingleFile(
    fileRef: MaterialFileRef,
    liveDocs?: Awaited<ReturnType<VectorCraftBridge['probeLiveControl']>>['documents'],
  ): Promise<MaterialFileState>
  syncAllHeadersInFile(
    project: MaterialProject,
    fileRef: MaterialFileRef,
    optionsOverride?: { readonly renameArtboards?: boolean },
  ): Promise<MaterialFileState>
}
