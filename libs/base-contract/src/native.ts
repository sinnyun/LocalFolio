export interface NativeThumbOptions {
  readonly allowIconFallback?: boolean
  readonly preferPng?: boolean
  readonly signal?: AbortSignal
}

export interface NativeImageProxyOptions {
  readonly preferPng?: boolean
  readonly strictWicOnly?: boolean
  readonly signal?: AbortSignal
}

export interface NativeImageProxyResult {
  readonly buffer: Buffer
  readonly mime: 'image/jpeg' | 'image/png'
}

/**
 * 系统是否为某个扩展名注册了缩略图处理器。
 *
 * - `registered`：注册表里找到 `IThumbnailProvider`，值得发起一次 Shell 取图；
 * - `absent`：三处注册位置都没有，试了也只会空跑一次 COM 调用；
 * - `unknown`：探测不可用（非 Windows / 探测失败），调用方应按「照常尝试」处理。
 */
export type NativeThumbProviderStatus = 'registered' | 'absent' | 'unknown'

/** 命中来源，仅用于诊断：直接扩展名键 / ProgID 间接注册 / 文件关联兜底。 */
export type NativeThumbProviderSource = 'extension' | 'progid' | 'system-file-associations'

export interface NativeThumbProviderProbe {
  readonly ext: string
  readonly status: NativeThumbProviderStatus
  readonly source?: NativeThumbProviderSource
}

export interface NativePickFolderOptions {
  readonly title?: string
  readonly initialDir?: string
}

export interface NativePickFolderResult {
  readonly supported: boolean
  readonly cancelled: boolean
  readonly folderPath: string | null
}

export interface NativePickFilesOptions {
  readonly title?: string
  readonly filter?: string
  readonly multi?: boolean
  readonly initialDir?: string
}

export interface NativePickFilesResult {
  readonly supported: boolean
  readonly cancelled: boolean
  readonly paths: readonly string[]
}

export interface NativePickSaveFileOptions {
  readonly title?: string
  readonly filter?: string
  readonly defaultExt?: string
  readonly defaultName?: string
  readonly initialDir?: string
}

export interface NativePickSaveFileResult {
  readonly supported: boolean
  readonly cancelled: boolean
  readonly filePath: string | null
}

/**
 * 预览失败的原因，界面据此决定提示文案：
 * `not-installed` 表示系统里找不到 Quick Look，`not-found` 表示目标路径不存在。
 */
export type NativePreviewReason =
  | 'ok'
  | 'not-installed'
  | 'not-found'
  | 'unsupported'
  | 'failed'

export interface NativePreviewResult {
  readonly supported: boolean
  readonly previewedPath: string | null
  readonly reason: NativePreviewReason
}

export interface NativeShellContextMenuOptions {
  /** 目标文件或文件夹；`background` 为真时表示在该文件夹的空白处打开。 */
  readonly path: string
  /**
   * 多选目标（与 `path` 一起给出）。全部位于同一父目录时打开 Shell 的多选菜单；
   * 不同父目录无法合并成一个系统菜单，原生层会返回 `mixed-parents`。
   */
  readonly paths?: readonly string[]
  /**
   * 物理屏幕坐标（Windows 坐标，不是 CSS 像素）。缺省时由系统取当前鼠标位置。
   * 界面负责按 `devicePixelRatio` 把 `window.screenX/screenY + clientX/clientY` 换算成物理像素。
   */
  readonly screenX?: number
  readonly screenY?: number
  /** 打开目录背景菜单（新建、粘贴、属性…），而不是目录自身的菜单。 */
  readonly background?: boolean
}

export type NativeShellContextMenuReason =
  | 'unsupported-platform'
  | 'not-found'
  | 'mixed-parents'
  | 'failed'

export interface NativeShellContextMenuResult {
  /** 平台是否具备这项能力（目前只有 Windows 有）。 */
  readonly supported: boolean
  /** 菜单是否已经弹出。用户在菜单里的选择由系统自行执行。 */
  readonly shown: boolean
  readonly reason?: NativeShellContextMenuReason
  /** 失败细节，供界面提示；成功时为空。 */
  readonly error?: string
}

export interface NativeSubprocessOptions {
  readonly command: string
  readonly args?: readonly string[]
  readonly cwd?: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly timeoutMs?: number
  readonly maxOutputBytes?: number
  readonly signal?: AbortSignal
  readonly windowsHide?: boolean
}

export interface NativeSubprocessResult {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
  readonly timedOut: boolean
  readonly backend: 'dsh-subprocess' | 'node-spawn'
}

export interface NativeOpenPathOptions {
  /** 使用指定程序打开文件，无需系统文件关联。 */
  readonly executable?: string
}

/**
 * Host Cordis service (`ctx.folioNative`) provided by `@folio/base-native-host`.
 * Centralizes Windows native Shell/WIC thumbnail & proxy worker pools,
 * OS file/folder pickers, explorer reveal, default-app open, terminal launch,
 * managed subprocess execution, and hidden attributes.
 */
export interface FolioNativeService {
  getThumbnail(
    filePath: string,
    size: number,
    options?: NativeThumbOptions,
  ): Promise<NativeImageProxyResult | null>
  renderImageProxy(
    filePath: string,
    maxDim: number,
    options?: NativeImageProxyOptions,
  ): Promise<NativeImageProxyResult | null>
  /**
   * 向系统询问某扩展名是否注册了缩略图处理器（Windows 下查 `IThumbnailProvider`，
   * 覆盖 `.ext`、默认 ProgID 与 `SystemFileAssociations` 三处注册位置）。
   * 结论按扩展名缓存，安装/卸载软件后用 `invalidateThumbProviderProbes()` 失效。
   *
   * 缺省实现（测试替身或旧 service）视为 `unknown`，调用方应继续尝试生成。
   */
  probeThumbProvider?(ext: string): Promise<NativeThumbProviderProbe>
  /** 清空探测结论缓存（安装 CorelDRAW / 更新 Office 之后调用）。 */
  invalidateThumbProviderProbes?(): void
  pickFolder(options?: NativePickFolderOptions): Promise<NativePickFolderResult>
  pickFiles(options?: NativePickFilesOptions): Promise<NativePickFilesResult>
  pickSaveFile?(options?: NativePickSaveFileOptions): Promise<NativePickSaveFileResult>
  revealPath(targetPath: string): Promise<{ readonly revealedPath: string }>
  openPath(targetPath: string, options?: NativeOpenPathOptions): Promise<{ readonly openedPath: string }>
  openTerminalAt?(dirPath: string): Promise<{ readonly cwd: string }>
  runSubprocess?(options: NativeSubprocessOptions): Promise<NativeSubprocessResult>
  /**
   * 用系统 Quick Look 预览文件（Windows 为 QL-Win，macOS 为 `qlmanage`）。
   * 幂等：重复预览同一文件不会关闭已经打开的窗口。
   */
  previewPath?(targetPath: string): Promise<NativePreviewResult>
  setHiddenAttribute(targetPath: string, hidden?: boolean): Promise<boolean>
  recyclePaths?(paths: readonly string[]): Promise<{ readonly recycled: number }>
  /**
   * 在原位置弹出 Windows 资源管理器同款系统右键菜单（`IContextMenu`）。
   * 菜单里的命令由 Shell 自行执行，调用方不参与其中的复制 / 重命名 / 属性等操作。
   */
  showShellContextMenu?(
    options: NativeShellContextMenuOptions,
  ): Promise<NativeShellContextMenuResult>
}
