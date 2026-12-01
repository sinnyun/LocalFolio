import type { FloatingPanelDefaults } from './shell.js'
import type { TaskSnapshot } from './tasks.js'

/** 依赖检测悬浮面板的固定 id；其它插件只通过它打开面板，不自己实现检测界面。 */
export const ENV_CHECK_PANEL_ID = 'envcheck.dependencies'

/**
 * 打开依赖检测面板。返回 false 表示该面板没有注册（依赖管理插件未安装），
 * 调用方据此显示提示而不是静默无反应。
 */
export function openDependencyCheckPanel(shell: {
  listFloatingPanels(): readonly { readonly id: string }[]
  toggleFloatingPanel(id: string, defaults?: FloatingPanelDefaults): void
}): boolean {
  const available = shell.listFloatingPanels().some(panel => panel.id === ENV_CHECK_PANEL_ID)
  if (!available) return false
  shell.toggleFloatingPanel(ENV_CHECK_PANEL_ID)
  return true
}

/**
 * 环境依赖检测。
 *
 * 面板要回答三件事：本机装了什么、版本够不够、缺的能不能一键补上。
 * 检测本身不独占任何软件的知识：内置项优先向拥有该软件的插件（归档 / 搜索 /
 * 缩略图 / 物料）要状态，拿不到才退回本插件自己的路径探测。
 */

export type EnvItemCategory = 'archive' | 'search' | 'media' | 'material' | 'system' | 'custom'

/** `ok` 已装且满足最低版本；`outdated` 已装但版本过低；`unknown` 装了但拿不到版本。 */
export type EnvItemState = 'ok' | 'outdated' | 'missing' | 'unknown' | 'error'

/**
 * `managed-download` 由面板自己下载并落位到插件存储目录；
 * `installer-download` 只下载官方安装包，安装仍需用户交互；
 * `manual` 只能引导到官方下载页；`none` 没有安装动作（自定义项）。
 */
export type EnvInstallKind = 'managed-download' | 'installer-download' | 'manual' | 'none'

/** 探测结论的来源，界面据此解释「这个路径是怎么来的」。 */
export type EnvProbeSource = 'action' | 'configured' | 'managed' | 'system' | 'missing'

export interface EnvRequirement {
  /** 依赖该软件的插件加载名，例如 `@folio/feature-archive-host`。 */
  readonly pluginId: string
  /** 该软件在这个插件里承担的能力，例如「项目去重归档」。 */
  readonly label: string
}

/** 配置字段的控件形态：路径 / 地址用文本框，通道选择用下拉。 */
export type EnvConfigFieldKind = 'text' | 'select'

export interface EnvConfigOption {
  readonly value: string
  readonly label: string
}

/**
 * 一条可配置项。`id` 是面板侧的稳定标识，`actionField` 是写回依赖插件动作时的字段名——
 * 两者分开是为了让动作改名时不必牵动面板的取值逻辑。
 */
export interface EnvConfigField {
  readonly id: string
  readonly label: string
  readonly actionField: string
  readonly value: string | null
  readonly placeholder: string | null
  readonly kind: EnvConfigFieldKind
  readonly options?: readonly EnvConfigOption[]
  readonly hint?: string
}

/** 由依赖插件自己的设置动作承载，面板只负责展示与转发。 */
export interface EnvItemConfig {
  readonly actionId: string
  readonly fields: readonly EnvConfigField[]
}

export interface EnvItemStatus {
  readonly id: string
  readonly name: string
  readonly category: EnvItemCategory
  readonly description: string
  readonly state: EnvItemState
  readonly installed: boolean
  readonly version: string | null
  readonly minimumVersion: string | null
  /** 未声明最低版本或拿不到版本时为 `true`，即「不构成阻塞」。 */
  readonly versionOk: boolean
  readonly binaryPath: string | null
  readonly source: EnvProbeSource
  /** 一句话说明探测结论（来源、通道、为何失败）。 */
  readonly detail: string
  readonly requirements: readonly EnvRequirement[]
  readonly installKind: EnvInstallKind
  readonly installLabel: string
  readonly canAutoInstall: boolean
  readonly canImportLocal: boolean
  readonly homepage: string | null
  readonly custom: boolean
  /** 该软件的具体配置入口；没有可配置项或依赖插件未启用时为 null。 */
  readonly config: EnvItemConfig | null
  /** 单项探测耗时，用于解释「为什么扫描慢」。 */
  readonly durationMs: number
}

export interface EnvScanSummary {
  readonly total: number
  readonly ok: number
  readonly outdated: number
  readonly missing: number
  readonly unknown: number
  readonly error: number
}

export interface EnvCheckSettings {
  /** GitHub / 大文件下载的镜像前缀，原样拼在源 URL 前；空串直连。 */
  readonly mirrorPrefix: string
  /** 单项探测超时，单位毫秒。 */
  readonly probeTimeoutMs: number
  /** 是否在面板里显示「可选依赖」（例如只影响 es.exe 通道的项）。 */
  readonly showOptional: boolean
}

export interface EnvScanResult {
  readonly scannedAt: number
  readonly platform: string
  readonly items: readonly EnvItemStatus[]
  readonly summary: EnvScanSummary
  readonly settings: EnvCheckSettings
}

export interface EnvCustomItem {
  readonly id: string
  readonly name: string
  /** 可执行文件名（走 PATH 解析）或绝对路径。 */
  readonly command: string
  /** 版本参数，默认 `--version`；留空数组表示只检测文件存在。 */
  readonly versionArgs: readonly string[]
  readonly minimumVersion: string | null
  readonly homepage: string | null
  readonly createdAt: number
}

export interface EnvCustomItemInput {
  readonly id?: string
  readonly name: string
  readonly command: string
  readonly versionArgs?: readonly string[]
  readonly minimumVersion?: string | null
  readonly homepage?: string | null
}

export interface EnvInstallResult {
  readonly itemId: string
  readonly kind: EnvInstallKind
  /** 托管下载在后台任务里跑，界面据此显示进度。 */
  readonly task: TaskSnapshot | null
  readonly message: string
}

export interface EnvImportResult {
  readonly itemId: string
  readonly status: EnvItemStatus
  readonly cancelled: boolean
}

export interface EnvToolAggregateProbe {
  readonly installed: boolean
  readonly version: string | null
  readonly binaryPath: string | null
  readonly detail: string
  readonly config?: EnvItemConfig | null
}

/**
 * 上层插件向 `ctx.folioEnvCheck` 注册的依赖工具描述与回调，
 * 让检测面板反转依赖方向：由需要该软件的插件自己提供状态、配置与路径回写。
 */
export interface EnvToolRegistration {
  readonly id: string
  readonly name: string
  readonly category: 'archive' | 'search' | 'media' | 'material' | 'system'
  readonly description: string
  readonly homepage: string | null
  readonly command: string
  readonly versionArgs: readonly string[]
  readonly parseVersion?: (raw: string) => string | null
  readonly minimumVersion: string | null
  readonly requirements: readonly EnvRequirement[]
  readonly candidates?: (env: Readonly<Record<string, string | undefined>>) => readonly string[]
  readonly installKind: 'managed-download' | 'installer-download' | 'manual'
  readonly installLabel: string
  readonly canImportLocal: boolean
  readonly optional?: boolean
  readonly readStatus?: () => Promise<EnvToolAggregateProbe | null>
  readonly readConfig?: () => Promise<EnvItemConfig | null>
  readonly configure?: (values: Readonly<Record<string, string>>) => Promise<void>
  readonly applyBinaryPath?: (binaryPath: string) => Promise<string | null>
  readonly probeApi?: () => Promise<{ readonly available: boolean; readonly detail: string } | null>
}

/**
 * Host Cordis service (`ctx.folioEnvCheck`) provided by `@folio/base-env-check-host`.
 * 统一回答「本地依赖装没装、版本够不够、怎么补」。
 */
export interface FolioEnvCheckService {
  registerItem?(spec: EnvToolRegistration): () => void
  scan(options?: {
    readonly refresh?: boolean
    readonly items?: readonly string[]
  }): Promise<EnvScanResult>
  scanItem(id: string, refresh?: boolean): Promise<EnvItemStatus>
  /**
   * 触发一次安装。能自动下载的项会创建后台任务并立刻返回快照；
   * 只能引导的项返回 `task: null` 与说明文案，由界面打开官网。
   */
  install(id: string): Promise<EnvInstallResult>
  /** 手动导入一个已存在的本地可执行文件（托管项）或 bin 目录（便携包）。 */
  importLocal(id: string, filePath?: string): Promise<EnvImportResult>
  /**
   * 把该软件的具体配置写回拥有它的插件。`values` 的键是 `EnvConfigField.id`，
   * 空串表示清空该字段（回到自动探测）。
   */
  configure(id: string, values: Readonly<Record<string, string>>): Promise<EnvItemStatus>
  reveal(id: string): Promise<{ readonly revealedPath: string }>
  openHomepage(id: string): Promise<{ readonly openedUrl: string }>
  listCustom(): Promise<readonly EnvCustomItem[]>
  upsertCustom(input: EnvCustomItemInput): Promise<readonly EnvCustomItem[]>
  removeCustom(id: string): Promise<readonly EnvCustomItem[]>
  getSettings(): Promise<EnvCheckSettings>
  updateSettings(patch: Partial<EnvCheckSettings>): Promise<EnvCheckSettings>
}

/**
 * 在上层 Host 插件的 `apply(ctx)` 中按可选子作用域向 `ctx.folioEnvCheck` 注册依赖项，
 * 顺序无关且不阻塞未启用检测面板时的插件启动。
 */
export function registerEnvCheckItems(
  ctx: unknown,
  buildSpecs: () => readonly EnvToolRegistration[],
  label = 'folio: register env-check items',
): void {
  const injectable = ctx as {
    inject?: (
      deps: string[],
      cb: (scope: {
        folioEnvCheck?: FolioEnvCheckService
        effect: (fn: () => (() => void) | void, label?: string) => () => void
      }) => void,
    ) => void
  }
  injectable.inject?.(['folioEnvCheck'], scope => {
    const envCheck = scope.folioEnvCheck
    if (!envCheck?.registerItem) return
    scope.effect(() => {
      const disposers = buildSpecs().map(spec => envCheck.registerItem!(spec))
      return () => {
        for (const dispose of disposers.reverse()) dispose()
      }
    }, label)
  })
}

/** 版本号比较：只按数字段比较，缺段按 0；无法解析的一段按 0 处理。 */
export function compareEnvVersions(left: string, right: string): number {
  const parse = (value: string): number[] =>
    value
      .trim()
      .replace(/^v/i, '')
      .split(/[.\-+_]/)
      .map(part => {
        const match = /^\d+/.exec(part)
        return match ? Number(match[0]) : 0
      })
  const a = parse(left)
  const b = parse(right)
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0)
    if (diff !== 0) return diff < 0 ? -1 : 1
  }
  return 0
}

export function meetsMinimumEnvVersion(
  version: string | null | undefined,
  minimum: string | null | undefined,
): boolean {
  if (!minimum) return true
  if (!version) return true
  return compareEnvVersions(version, minimum) >= 0
}

export function summarizeEnvScan(items: readonly EnvItemStatus[]): EnvScanSummary {
  let ok = 0
  let outdated = 0
  let missing = 0
  let unknown = 0
  let error = 0
  for (const item of items) {
    if (item.state === 'ok') ok += 1
    else if (item.state === 'outdated') outdated += 1
    else if (item.state === 'missing') missing += 1
    else if (item.state === 'unknown') unknown += 1
    else error += 1
  }
  return { total: items.length, ok, outdated, missing, unknown, error }
}
