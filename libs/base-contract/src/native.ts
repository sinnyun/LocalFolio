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
}
