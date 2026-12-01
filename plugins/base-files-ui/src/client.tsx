/**
 * `@folio/base-files-ui` 的浏览器入口：一套文件浏览面，多个工作区共用。
 *
 * 这里**不注册任何工作区**。工作区插件自己 `registerWorkspace` 并调用
 * `createFilesFrameApp()` 装配四区——这样 `base-*` 的语义（通用能力）才成立，
 * 见 `docs/adr/0012-file-browsing-surface-is-a-base-capability.md`。
 */
import * as React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {
  FolioInteractionsService,
  FrameAppDefinition,
  FrameLayoutDefaults,
  FrameProviderProps,
  FrameViewProps,
} from '@folio/base-contract'
import { FilesInspector } from './components/FilesInspector.js'
import { FilesMain } from './components/FilesMain.js'
import { FilesSidebar } from './components/FilesSidebar.js'
import { FilesStatus } from './components/FilesStatus.js'
import { FilesProvider } from './context.js'
import { createFolioFilesUiService, setFilesUiService } from './extension-registry.js'
import { ALL_FILES_FEATURES, FilesFeaturesProvider, hasFilesFeature } from './features.js'
import { FilesWorkspaceIdProvider } from './workspace-id.js'
import type { FilesFeature } from './features.js'

export { FilesSidebar } from './components/FilesSidebar.js'
export { FilesMain } from './components/FilesMain.js'
export { FilesInspector } from './components/FilesInspector.js'
export { FilesStatus } from './components/FilesStatus.js'
export { FilesProvider } from './context.js'
/**
 * 供工作区自己的界面（例如进行中项目的左栏）驱动文件浏览面时使用：
 * 工作区的左栏渲染在 `FilesProvider` 内部，所以可以直接拿到导航与栏位状态。
 */
export {
  useFilesActions,
  useFilesActiveLocation,
  useFilesLayout,
  useFilesPane,
  useFilesSelection,
} from './context.js'
export type {
  FilesActionsValue,
  FilesActiveLocationValue,
  FilesLayoutValue,
  FilesSelectionValue,
} from './context.js'
export { ALL_FILES_FEATURES, FilesFeaturesProvider, hasFilesFeature, useFilesFeature } from './features.js'
export type { FilesFeature } from './features.js'
export { useFilesWorkspaceId } from './workspace-id.js'
export { FilesExtensionSlot } from './components/FilesExtensionSlot.js'
export type { FilesExtensionPoint } from './components/FilesExtensionSlot.js'
export {
  createFolioFilesUiService,
  getFilesUiService,
  setFilesUiService,
  useFilesExtensions,
} from './extension-registry.js'

/**
 * 九个能力边界模块的统一再导出。
 *
 * 为什么要再导出而不是让消费方直接 import 子路径：DSH 的模块加载器按
 * `<包名>/client` 注册浏览器模块（`base-collection-ui` 就是靠这条约定被消费的），
 * 再往下的子路径不会解析。所以 `src/entries/*` 是**源码层的边界**，运行时入口只有
 * 一个。工作区通过 `features` 选择用哪几块，而不是靠 import 哪几个子路径。
 */
export * from './entries/pane.js'
export * from './entries/cards.js'
export * from './entries/ops.js'
export * from './entries/status.js'
export * from './entries/inspector.js'
// `left-nav` / `search` / `menus` / `drag` 故意不在这里展开：
// 前者的符号（FilesSidebar 等）已经单独导出，后三者目前只是「一块能力的归属说明」，
// 展开会把内部 hook 变成公开 API，等 issues/04 把导航 hook 拆开后再定形。
export type {
  DirChildGroup,
  FavoritesState,
  FileEntry,
  FileGroup,
  FileMetaRecord,
  GroupBy,
  PaneLocation,
  PaneState,
  RootsResult,
  SortBy,
  SortDir,
  TagDef,
  ViewMode,
} from './types.js'

/** 中区在 `cards` 关闭时的占位：明确告诉用户这块被关掉了，而不是白屏。 */
function FilesMainPlaceholder(): React.ReactElement {
  return (
    <div
      data-lf-files-main-placeholder=""
      className="flex h-full w-full items-center justify-center p-6 text-sm text-muted-foreground"
    >
      当前工作区没有启用文件卡片视图。
    </div>
  )
}

export interface CreateFilesFrameAppOptions {
  /** 工作区 id，与 `registerWorkspace` 里的一致。 */
  readonly workspaceId: string
  /** 应用 id，缺省 `${workspaceId}.browser`；框架按它记忆四区几何。 */
  readonly appId?: string
  readonly title?: string
  readonly subtitle?: string
  readonly pluginId?: string
  readonly icon?: React.ComponentType<{ readonly size?: number }>
  readonly order?: number
  /** 右栏标题；`inspector` 关闭时自动省略。 */
  readonly rightTitle?: string
  readonly leftCollapse?: 'icon' | 'offcanvas'
  readonly defaultLayout?: FrameLayoutDefaults
  /**
   * 左栏组件。缺省用文件浏览器的 `FilesSidebar`；传 `null` 表示这个工作区不要左区。
   */
  readonly left?: React.ComponentType<FrameViewProps> | null
  /** 要启用哪些能力，缺省全部。左栏不参与这个选择。 */
  readonly features?: readonly FilesFeature[]
  /** 桥接服务的取用器，习惯上写 `() => ctx.get('folioInteractions')`。 */
  readonly getInteractions?: () => FolioInteractionsService | undefined
}

export function createFilesFrameApp(options: CreateFilesFrameAppOptions): FrameAppDefinition {
  const features = options.features ?? ALL_FILES_FEATURES
  const getInteractions = options.getInteractions

  function BoundFilesProvider(props: FrameProviderProps): React.ReactElement {
    return (
      <FilesWorkspaceIdProvider workspaceId={options.workspaceId}>
        <FilesFeaturesProvider features={features}>
          <FilesProvider {...props} getInteractions={getInteractions} />
        </FilesFeaturesProvider>
      </FilesWorkspaceIdProvider>
    )
  }

  const Left = options.left === undefined ? FilesSidebar : (options.left ?? undefined)
  const inspectorEnabled = hasFilesFeature(features, 'inspector')
  const statusEnabled = hasFilesFeature(features, 'status')
  const cardsEnabled = hasFilesFeature(features, 'cards')

  const app: FrameAppDefinition = {
    id: options.appId ?? `${options.workspaceId}.browser`,
    workspaceId: options.workspaceId,
    title: options.title ?? '文件浏览器',
    subtitle: options.subtitle ?? '本地文件与缩略图',
    ...(options.pluginId === undefined ? {} : { pluginId: options.pluginId }),
    ...(options.icon === undefined ? {} : { icon: options.icon }),
    order: options.order ?? 1,
    ...(inspectorEnabled ? { rightTitle: options.rightTitle ?? '文件检查器' } : {}),
    leftCollapse: options.leftCollapse ?? 'icon',
    defaultLayout: options.defaultLayout ?? {
      leftWidth: 264,
      rightWidth: 320,
      leftCollapsed: false,
      rightCollapsed: false,
    },
    Provider: BoundFilesProvider,
    ...(Left === undefined ? {} : { Left }),
    Main: cardsEnabled ? FilesMain : FilesMainPlaceholder,
    ...(inspectorEnabled ? { Right: FilesInspector } : {}),
    ...(statusEnabled ? { Status: FilesStatus } : {}),
  }

  return app
}

/**
 * 文件浏览器工作区的标准装配：全量能力 + `FilesSidebar` 左栏。
 *
 * 保留这个名字是因为它同时是 `base-files-ui` 的测试夹具入口——三份既有 UI 测试
 * 全部通过它挂载，改名字会让那些测试失去「行为不变」的对照价值。
 */
export function createFilesApp(
  getInteractions?: () => FolioInteractionsService | undefined,
): FrameAppDefinition {
  return createFilesFrameApp({
    workspaceId: 'files',
    appId: 'files.browser',
    title: '文件浏览器',
    subtitle: '本地文件与缩略图',
    pluginId: '@folio/workspace-files-ui',
    left: FilesSidebar,
    getInteractions,
  })
}

export const name = 'base-files-ui'

/**
 * 库形态的浏览器插件：把模块挂进 DSH 的模块表供工作区 import，并向 `ctx.folioFiles`
 * 提供扩展注册表。它自己**不注册任何工作区**——那是工作区插件的事。
 */
export function apply(ctx: Context): void {
  ctx.effect(() => {
    const service = createFolioFilesUiService()
    setFilesUiService(service)
    const dispose = ctx.provide('folioFiles', service)
    return () => {
      dispose()
      setFilesUiService(null)
    }
  }, 'base-files-ui: folioFiles extension registry')
}

export default { name, apply }
