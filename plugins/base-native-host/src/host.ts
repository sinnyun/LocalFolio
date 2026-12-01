import type { Context } from '@deepseek-ai/cordis'
import { registerEnvCheckItems, type FolioNativeService } from '@folio/base-contract'
import {
  createDarwinQuickLookPreviewer,
  createUnsupportedPreviewer,
  createWindowsQuickLookPreviewer,
  type NativePreviewer,
} from './win-quicklook.js'
import {
  createNoopNativeMediaPool,
  createWindowsNativeMediaPool,
  type NativeMediaPool,
} from './win-media-pool.js'
import {
  createWindowsThumbProviderProbe,
  type WindowsThumbProviderProbe,
} from './win-thumb-probe.js'
import { showWindowsShellContextMenu } from './win-context-menu.js'
import {
  runManagedSubprocess,
  type DshSubprocessServiceLike,
} from './subprocess.js'
import {
  openLocalPath,
  openTerminalAt,
  pickNativeFiles,
  pickNativeFolder,
  pickNativeSaveFile,
  recycleLocalPaths,
  revealLocalPath,
  setWindowsHiddenAttribute,
} from './win-shell.js'

export interface CreateFolioNativeServiceOptions {
  readonly mediaPool?: NativeMediaPool
  readonly previewer?: NativePreviewer
  readonly thumbProbe?: WindowsThumbProviderProbe
  readonly getDshSubprocess?: () => DshSubprocessServiceLike | null | undefined
}

export interface ManagedFolioNativeService extends FolioNativeService {
  dispose(): void
}

function createDefaultPreviewer(): NativePreviewer {
  if (process.platform === 'win32') return createWindowsQuickLookPreviewer()
  if (process.platform === 'darwin') return createDarwinQuickLookPreviewer()
  return createUnsupportedPreviewer()
}

export function createFolioNativeService(
  options: CreateFolioNativeServiceOptions = {},
): ManagedFolioNativeService {
  const ownsPool = !options.mediaPool
  const pool =
    options.mediaPool ??
    (process.platform === 'win32'
      ? createWindowsNativeMediaPool()
      : createNoopNativeMediaPool())
  const previewer = options.previewer ?? createDefaultPreviewer()
  const ownsProbe = !options.thumbProbe
  const thumbProbe = options.thumbProbe ?? createWindowsThumbProviderProbe()

  return {
    getThumbnail: (filePath, size, opts) => pool.getThumbnail(filePath, size, opts),
    renderImageProxy: (filePath, maxDim, opts) => pool.renderImageProxy(filePath, maxDim, opts),
    probeThumbProvider: ext => thumbProbe.probe(ext),
    invalidateThumbProviderProbes: () => thumbProbe.invalidate(),
    pickFolder: opts => pickNativeFolder(opts),
    pickFiles: opts => pickNativeFiles(opts),
    pickSaveFile: opts => pickNativeSaveFile(opts),
    revealPath: targetPath => revealLocalPath(targetPath),
    openPath: (targetPath, options) => openLocalPath(targetPath, options),
    openTerminalAt: dirPath => openTerminalAt(dirPath),
    runSubprocess: opts => runManagedSubprocess(opts, options.getDshSubprocess?.()),
    previewPath: targetPath => previewer.preview(targetPath),
    setHiddenAttribute: (targetPath, hidden) => setWindowsHiddenAttribute(targetPath, hidden),
    recyclePaths: paths => recycleLocalPaths(paths),
    showShellContextMenu: options => showWindowsShellContextMenu(options),
    dispose(): void {
      if (ownsPool) pool.dispose()
      if (ownsProbe) thumbProbe.dispose()
    },
  }
}

export const name = 'base-native-host'
export const inject = ['folioRuntime'] as const

export function apply(ctx: Context): void {
  ctx.effect(() => {
    const service = createFolioNativeService({
      getDshSubprocess: () =>
        (ctx as unknown as { get(name: string): unknown }).get('subprocess') as
          | DshSubprocessServiceLike
          | undefined,
    })
    const disposeProvide = ctx.provide('folioNative', service)
    return () => {
      disposeProvide()
      service.dispose()
    }
  }, 'base-native-host: provide folioNative')

  registerEnvCheckItems(
    ctx,
    () => [
      {
        id: 'quicklook',
        name: 'QuickLook',
        category: 'system',
        description: '系统级空格预览（QL-Win），在文件浏览器里按下空格即可预览文件。',
        homepage: 'https://github.com/QL-Win/QuickLook/releases',
        command: 'QuickLook.exe',
        versionArgs: [],
        minimumVersion: null,
        requirements: [
          { pluginId: '@folio/base-native-host', label: '空格键 Quick Look 预览' },
          { pluginId: '@folio/workspace-files-ui', label: '文件浏览器快速预览' },
        ],
        installKind: 'manual',
        installLabel: '打开官方下载页',
        canImportLocal: false,
      },
    ],
    'base-native-host: register QuickLook onto folioEnvCheck',
  )
}

export default { name, inject, apply }

export { runManagedSubprocess, type DshSubprocessHandle, type DshSubprocessServiceLike } from './subprocess.js'

export { createWindowsNativeMediaPool, createNoopNativeMediaPool } from './win-media-pool.js'
export type { NativeMediaPool } from './win-media-pool.js'
export {
  createWindowsThumbProviderProbe,
  type ThumbProbeFact,
  type ThumbProbeRunner,
  type WindowsThumbProviderProbe,
} from './win-thumb-probe.js'
export {
  buildQuickLookMessage,
  createDarwinQuickLookPreviewer,
  createDefaultQuickLookTransport,
  createUnsupportedPreviewer,
  createWindowsQuickLookPreviewer,
  QUICKLOOK_INVOKE,
  QUICKLOOK_PIPE_PREFIX,
  QUICKLOOK_PIPE_ROOT,
  type CreateQuickLookPreviewerOptions,
  type NativePreviewer,
  type QuickLookTransport,
} from './win-quicklook.js'
export {
  normalizeLocalPath,
  pickNativeFolder,
  pickNativeFiles,
  pickNativeSaveFile,
  recycleLocalPaths,
  revealLocalPath,
  openLocalPath,
  setWindowsHiddenAttribute,
} from './win-shell.js'
export {
  buildWindowsShellMenuScript,
  showWindowsShellContextMenu,
} from './win-context-menu.js'
