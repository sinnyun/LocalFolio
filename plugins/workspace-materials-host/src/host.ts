import fsp from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import {
  FolioError,
  registerEnvCheckItems,
  type FolioFsService,
  type FolioMaterialCatalogService,
  type FolioNativeService,
  type FolioRuntimeService,
  type FolioStorageService,
  type FolioTasksService,
} from '@folio/base-contract'
import {
  registerMaterialsCatalogActions,
  registerMaterialsProjectActions,
} from './actions-catalog.js'
import { registerMaterialsPageActions } from './actions-pages.js'
import {
  createWindowsMaterialsDialogProvider,
  normalizeLocalPath,
  type MaterialsDialogProvider,
} from './dialogs.js'
import type { MaterialsHostContext } from './host-context.js'
import { createMaterialsPreviewRouteHandler } from './preview-route.js'
import { createMaterialsStore } from './store.js'
import {
  type MaterialFileRef,
  type MaterialFileState,
  type MaterialProject,
  type VectorCraftSymbolicCommand,
} from './types.js'
import {
  createRealVectorCraftBridge,
  type VectorCraftBridge,
} from './vectorcraft-bridge.js'
import {
  buildEnsureHeaderLayerCommands,
  buildHeaderCommandsForArtboard,
  formatSpecLine,
  parseVectorCraftDocument,
  parseVectorCraftObject,
} from './vectorcraft-parser.js'
import { createMaterialsSyncManager } from './watcher.js'

export interface RegisterWorkspaceMaterialsHostOptions {
  readonly catalog: FolioMaterialCatalogService
  readonly runtime: FolioRuntimeService
  readonly storage: FolioStorageService
  readonly native?: FolioNativeService
  readonly fs?: FolioFsService
  readonly tasks?: FolioTasksService
  readonly bridge?: VectorCraftBridge
  readonly dialogProvider?: MaterialsDialogProvider
  readonly disableAutoSync?: boolean
}

function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  return normalizeLocalPath(a).toLowerCase() === normalizeLocalPath(b).toLowerCase()
}

export function registerWorkspaceMaterialsHost(
  options: RegisterWorkspaceMaterialsHostOptions,
): () => void {
  const { runtime, storage, native, fs } = options
  const pluginStorage = storage.forPlugin('workspace-materials-host')
  const store = createMaterialsStore(pluginStorage, options.catalog.forWorkspace('materials'))
  const dialogProvider = options.dialogProvider ?? createWindowsMaterialsDialogProvider(native)

  let syncManager: ReturnType<typeof createMaterialsSyncManager> | null = null

  const ownsBridge = !options.bridge
  const bridge =
    options.bridge ??
    createRealVectorCraftBridge(() => store.getSettings(), {
      onBeforeWrite: filePath => {
        syncManager?.markSelfWrite(filePath)
      },
    })

  syncManager = createMaterialsSyncManager({
    bridge,
    fs,
    getTrackedPaths: async () => {
      const ps = await store.listProjects()
      return ps.projects.flatMap(p => p.files.map(f => f.path))
    },
    shouldWatchFiles: async () => {
      const s = await store.getSettings()
      return s.autoWatchFiles
    },
    shouldPollLive: async () => {
      const s = await store.getSettings()
      return s.autoPollLiveControl
    },
    onExternalFileChange: filePath => {
      invalidate(filePath)
    },
    onLiveControlChange: changedPath => {
      invalidate(changedPath ?? undefined)
    },
  })

  if (!options.disableAutoSync) {
    syncManager.start()
  }

  function invalidate(target?: string): void {
    runtime.events.emitInvalidate('materials', target)
  }

  async function refreshWatches(): Promise<void> {
    await syncManager?.refreshWatches()
  }

  async function inspectSingleFile(
    fileRef: MaterialFileRef,
    liveDocs?: Awaited<ReturnType<VectorCraftBridge['probeLiveControl']>>['documents'],
  ): Promise<MaterialFileState> {
    const docs = liveDocs ?? (await bridge.probeLiveControl()).documents
    const liveMatch = docs.find(d => samePath(d.path, fileRef.path))

    let stSize = 0
    let stMtime = 0
    let exists = false
    try {
      const st = await fsp.stat(fileRef.path)
      exists = st.isFile()
      stSize = st.size
      stMtime = st.mtimeMs
    } catch {
      exists = false
    }

    if (!exists) {
      return {
        fileId: fileRef.id,
        path: fileRef.path,
        name: fileRef.name,
        exists: false,
        mtimeMs: 0,
        size: 0,
        documentTitle: fileRef.name,
        artboardCount: 0,
        activeInLiveControl: Boolean(liveMatch?.active),
        dirtyInLiveControl: Boolean(liveMatch?.dirty),
        error: '文件不存在或已被移动',
        pages: [],
      }
    }

    try {
      const sidecar = await store.getFileSidecar(fileRef.path)
      let parsed
      if (liveMatch?.dirty) {
        const liveJson = await bridge.readLiveDocumentJson(fileRef.path)
        if (liveJson) {
          parsed = parseVectorCraftObject(liveJson, {
            fileId: fileRef.id,
            filePath: fileRef.path,
            fileName: fileRef.name,
            sidecarEntries: sidecar,
          })
        }
      }
      if (!parsed) {
        parsed = await parseVectorCraftDocument(fileRef.path, {
          fileId: fileRef.id,
          fileName: fileRef.name,
          sidecarEntries: sidecar,
        })
      }

      return {
        fileId: fileRef.id,
        path: fileRef.path,
        name: fileRef.name,
        exists: true,
        mtimeMs: stMtime,
        size: stSize,
        documentTitle: parsed.documentTitle,
        artboardCount: parsed.pages.length,
        activeInLiveControl: Boolean(liveMatch?.active),
        dirtyInLiveControl: Boolean(liveMatch?.dirty),
        error: null,
        pages: parsed.pages,
      }
    } catch (err) {
      return {
        fileId: fileRef.id,
        path: fileRef.path,
        name: fileRef.name,
        exists: true,
        mtimeMs: stMtime,
        size: stSize,
        documentTitle: fileRef.name,
        artboardCount: 0,
        activeInLiveControl: Boolean(liveMatch?.active),
        dirtyInLiveControl: Boolean(liveMatch?.dirty),
        error: err instanceof Error ? err.message : String(err),
        pages: [],
      }
    }
  }

  async function resolveProjectFile(
    projectId: string,
    fileId: string,
  ): Promise<{ readonly project: MaterialProject; readonly fileRef: MaterialFileRef }> {
    const project = await store.getProject(projectId)
    const fileRef = project.files.find(f => f.id === fileId)
    if (!fileRef) {
      throw new FolioError('file_not_found', `项目中未找到文件: ${fileId}`, 404)
    }
    return { project, fileRef }
  }

  async function syncAllHeadersInFile(
    project: MaterialProject,
    fileRef: MaterialFileRef,
    optionsOverride?: { readonly renameArtboards?: boolean },
  ): Promise<MaterialFileState> {
    const sidecar = await store.getFileSidecar(fileRef.path)
    const parsed = await parseVectorCraftDocument(fileRef.path, {
      fileId: fileRef.id,
      fileName: fileRef.name,
      sidecarEntries: sidecar,
    })

    const cmds: VectorCraftSymbolicCommand[] = buildEnsureHeaderLayerCommands(parsed.headerLayerId)
    for (const page of parsed.pages) {
      const existingGroups = parsed.headerGroupsByArtboardIndex.get(page.artboardIndex) ?? []
      cmds.push(
        ...buildHeaderCommandsForArtboard({
          artboardIndex: page.artboardIndex,
          x: page.x,
          y: page.y,
          width: page.widthPt,
          height: page.heightPt,
          fields: page.fields,
          projectDisplayName: project.name,
          existingHeaderGroups: existingGroups,
          renameArtboard: optionsOverride?.renameArtboards,
        }),
      )
      await store.setPageSidecar(fileRef.path, {
        artboardKey: page.artboardKey,
        fields: page.fields,
        lastRenderedSpecText: formatSpecLine(page.fields) || '待填写物料信息',
        lastRenderedTitle: page.fields.title.trim() || `第 ${page.pageNumber} 页`,
        updatedAt: Date.now(),
      })
    }

    await bridge.runBatchOnFile(fileRef.path, cmds, { save: true })
    return inspectSingleFile(fileRef)
  }

  const host: MaterialsHostContext = {
    store,
    bridge,
    dialogProvider,
    runtime,
    pluginStorage,
    tasks: options.tasks,
    invalidate,
    refreshWatches,
    resolveProjectFile,
    inspectSingleFile,
    syncAllHeadersInFile,
  }

  const disposers = [
    ...registerMaterialsProjectActions(host),
    ...registerMaterialsPageActions(host),
    ...registerMaterialsCatalogActions(host),
    runtime.registerRoute(
      'GET',
      '/materials/preview',
      createMaterialsPreviewRouteHandler({
        cacheDir: pluginStorage.cacheDir,
        bridge,
        fs,
        tasks: options.tasks,
      }),
    ),
  ]

  return () => {
    syncManager?.dispose()
    for (const dispose of disposers.reverse()) dispose()
    if (ownsBridge) {
      bridge.dispose()
    }
  }
}

export const name = 'workspace-materials-host'
export const inject = ['folioRuntime', 'folioStorage', 'folioNative', 'folioFs', 'folioTasks', 'folioMaterialCatalog'] as const

export function apply(ctx: Context): void {
  ctx.effect(
    () =>
      registerWorkspaceMaterialsHost({
        catalog: ctx.folioMaterialCatalog,
        runtime: ctx.folioRuntime,
        storage: ctx.folioStorage,
        native: ctx.folioNative,
        fs: ctx.folioFs,
        tasks: ctx.folioTasks,
      }),
    'workspace-materials-host: actions + vectorcraft bridge + preview route',
  )

  registerEnvCheckItems(
    ctx,
    () => [
      {
        id: 'vectorcraft',
        name: 'VectorCraft',
        category: 'material',
        description: '物料工作区的前台程序与 CLI：打开 .vectorcraft 文件、导出图片与多页 PDF。',
        homepage: null,
        command: 'vectorcraft-cli.exe',
        versionArgs: ['--version'],
        parseVersion: raw => /(\d+\.\d+(?:\.\d+)*)/.exec(raw)?.[1] ?? null,
        minimumVersion: null,
        requirements: [
          { pluginId: '@folio/workspace-materials-host', label: '物料画板读写与导出' },
          { pluginId: '@folio/workspace-materials-ui', label: '物料工作区界面' },
        ],
        installKind: 'manual',
        installLabel: '打开官方下载页',
        canImportLocal: false,
        readStatus: async () => {
          const status = await ctx.folioRuntime.executeAction<{
            cliFound?: boolean
            cliVersion?: string | null
            cliPath?: string | null
            appFound?: boolean
            appPath?: string | null
            settings?: { cliPath?: string; appPath?: string }
          }>('materials.status', {}, { source: 'internal' })
          if (typeof status?.cliFound !== 'boolean') return null
          const rawCliVersion = status.cliVersion ?? null
          const cliVersion = rawCliVersion
            ? /(\d+(?:\.\d+)+)/.exec(rawCliVersion)?.[1] ?? rawCliVersion
            : null
          const pieces = [
            status.cliFound ? `CLI${rawCliVersion ? ` ${rawCliVersion}` : ''}` : 'CLI 未找到',
            status.appFound ? '前台程序已找到' : '前台程序未找到',
          ]
          return {
            installed: Boolean(status.cliFound || status.appFound),
            version: cliVersion,
            binaryPath: status.cliPath ?? status.appPath ?? null,
            detail: `物料插件报告：${pieces.join('，')}`,
            config: {
              actionId: 'materials.settings.update',
              fields: [
                {
                  id: 'cliPath',
                  label: 'vectorcraft-cli.exe 路径',
                  actionField: 'cliPath',
                  value: status.settings?.cliPath ? String(status.settings.cliPath) : null,
                  placeholder: '留空自动探测 Program Files\\VectorCraft',
                  kind: 'text',
                  hint: 'CLI 负责导出与实时控制通道',
                },
                {
                  id: 'appPath',
                  label: 'vectorcraft.exe 路径',
                  actionField: 'appPath',
                  value: status.settings?.appPath ? String(status.settings.appPath) : null,
                  placeholder: '留空自动探测 Program Files\\VectorCraft',
                  kind: 'text',
                  hint: '前台程序负责打开 .vectorcraft 文件',
                },
              ],
            },
          }
        },
        configure: async values => {
          await ctx.folioRuntime.executeAction('materials.settings.update', values, { source: 'internal' })
        },
      },
    ],
    'workspace-materials-host: register VectorCraft onto folioEnvCheck',
  )
}

export default { name, inject, apply }

export * from './types.js'
export { createMaterialsStore } from './store.js'
export {
  buildEnsureHeaderLayerCommands,
  buildHeaderCommandsForArtboard,
  extractVectorCraftJson,
  formatPageNumber,
  formatSpecLine,
  isA3LandscapeSize,
  parseSpecLine,
  parseVectorCraftDocument,
  parseVectorCraftObject,
} from './vectorcraft-parser.js'
export { compileCliCommands, createRealVectorCraftBridge } from './vectorcraft-bridge.js'
export type { LiveDocumentSummary, LiveProbeResult, VectorCraftBridge } from './vectorcraft-bridge.js'
export { createMaterialsPreviewRouteHandler } from './preview-route.js'
export { createWindowsMaterialsDialogProvider, normalizeLocalPath } from './dialogs.js'
export type { MaterialsDialogProvider } from './dialogs.js'
