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

/**
 * Host Cordis service (`ctx.folioNative`) provided by `@folio/base-native-host`.
 * Centralizes Windows native Shell/WIC thumbnail & proxy worker pools,
 * OS file/folder pickers, explorer reveal, default-app open, and hidden attributes.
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
  pickFolder(options?: NativePickFolderOptions): Promise<NativePickFolderResult>
  pickFiles(options?: NativePickFilesOptions): Promise<NativePickFilesResult>
  pickSaveFile?(options?: NativePickSaveFileOptions): Promise<NativePickSaveFileResult>
  revealPath(targetPath: string): Promise<{ readonly revealedPath: string }>
  openPath(targetPath: string): Promise<{ readonly openedPath: string }>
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
