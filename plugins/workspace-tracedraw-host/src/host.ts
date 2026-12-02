import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import {
  defineAction,
  FolioError,
  observeTask,
  type FolioMaterialCatalogService,
  type FolioNativeService,
  type FolioRuntimeService,
  type FolioStorageService,
  type FolioTasksService,
} from '@folio/base-contract'
import { MaterialDataScopeSchema, MaterialFieldCategorySchema, MaterialFieldsSchema } from '@folio/base-contract/material-forms'
import { createTraceDrawAdapter, type McpManagerLike, type ToolDispatcher } from './mcp-adapter.js'
import { ensureDefaultStyleLibrary, listStyleGroups, STYLE_PREFIX_ALL, writeDefaultStyleLibrary } from './style-library.js'
import { createTraceDrawWindowService } from './window-session.js'
import { registerBatchActions } from './batch-actions.js'

export interface TraceDrawHostOptions {
  runtime: FolioRuntimeService
  storage: FolioStorageService
  catalog: FolioMaterialCatalogService
  native?: FolioNativeService
  tasks?: FolioTasksService
  manager?: McpManagerLike
  tools?: ToolDispatcher
}

export function registerTraceDrawHost(o: TraceDrawHostOptions): () => void {
  const namespace = o.storage.forPlugin('workspace-tracedraw-host')
  const defaultStyleLibraryPath = namespace.dataPath('style-library.tdraw')
  const settings = namespace.jsonStore(
    'settings.json',
    z.object({
      executable: z.string().default(''),
      styleLibraryPath: z.string().default(''),
    }),
    () => ({ executable: '', styleLibraryPath: '' }),
  )
  const catalog = o.catalog.forWorkspace('tracedraw')
  const adapter = createTraceDrawAdapter(o.manager, o.tools)
  const windowSession = createTraceDrawWindowService({
    namespace,
    adapter,
    executable: async () => (await settings.read()).executable,
  })

  async function resolveStyleLibraryPath(): Promise<{ libraryPath: string; isCustomPath: boolean }> {
    const custom = (await settings.read()).styleLibraryPath.trim()
    if (custom) return { libraryPath: custom, isCustomPath: true }
    await ensureDefaultStyleLibrary(defaultStyleLibraryPath)
    return { libraryPath: defaultStyleLibraryPath, isCustomPath: false }
  }

  async function buildStyleList(prefix?: string) {
    const { libraryPath, isCustomPath } = await resolveStyleLibraryPath()
    const groups = await listStyleGroups(libraryPath, prefix || STYLE_PREFIX_ALL)
    return { libraryPath, isCustomPath, groups }
  }

  const disposers = registerBatchActions({
    runtime: o.runtime,
    tasks: o.tasks,
    namespace,
    resolveStyleLibraryPath,
    open: windowSession.openBatchDocument,
  })
  const projectId = z.string().min(1).optional()
  const scope = { scope: MaterialDataScopeSchema, projectId }

  function catalogAction<S extends z.ZodType>(id: string, tier: 'read' | 'modify' | 'delete', schema: S, run: (v: z.infer<S>) => Promise<unknown>) {
    disposers.push(o.runtime.registerAction(defineAction({ id: `tracedraw.catalog.${id}`, title: `TraceDraw 物料：${id}`, tier, input: schema, run })))
  }

  catalogAction('get', 'read', z.object({ projectId }), v => catalog.getCatalog(v.projectId))
  const mutation = async <T extends { projectId?: string }>(v: T, fn: (v: T) => Promise<unknown>) => {
    await fn(v)
    return catalog.getCatalog(v.projectId)
  }
  catalogAction('option.upsert', 'modify', z.object({ ...scope, id: z.string().optional(), category: MaterialFieldCategorySchema, value: z.string().min(1), label: z.string().optional(), description: z.string().optional() }), v => mutation(v, catalog.upsertOption))
  catalogAction('option.delete', 'delete', z.object({ ...scope, ids: z.array(z.string()).min(1) }), v => mutation(v, catalog.deleteOptions))
  catalogAction('template.upsert', 'modify', MaterialFieldsSchema.partial().extend({ ...scope, id: z.string().optional(), name: z.string().min(1) }), v => mutation(v, catalog.upsertTemplate))
  catalogAction('template.delete', 'delete', z.object({ ...scope, ids: z.array(z.string()).min(1) }), v => mutation(v, catalog.deleteTemplates))
  const copy = z.object({ id: z.string(), fromScope: MaterialDataScopeSchema, toScope: MaterialDataScopeSchema, projectId: z.string().min(1) })
  catalogAction('option.copy', 'modify', copy, v => mutation(v, catalog.copyOption))
  catalogAction('template.copy', 'modify', copy, v => mutation(v, catalog.copyTemplate))
  catalogAction('resetDefaults', 'modify', z.object({ projectId }), async v => {
    await catalog.resetDefaults()
    return catalog.getCatalog(v.projectId)
  })

  disposers.push(
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.detect',
      title: '检测正在运行的 TraceDraw',
      tier: 'read',
      input: z.object({}),
      run: async () => {
        if (!o.native?.runSubprocess) return { executable: '' }
        const result = await o.native.runSubprocess({
          command: 'powershell.exe',
          args: [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; (Get-CimInstance Win32_Process -Filter \"Name='tracedraw.exe'\" | Select-Object -First 1).ExecutablePath | ConvertTo-Json -Compress",
          ],
          timeoutMs: 8000,
        })
        if (result.code !== 0) throw new FolioError('detect_failed', '无法检测 TraceDraw，请手动选择程序', 503)
        const detectedPath: unknown = JSON.parse(result.stdout.replace(/^\uFEFF/, ''))
        return { executable: typeof detectedPath === 'string' ? detectedPath : '' }
      },
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.status',
      title: 'TraceDraw 连接状态',
      tier: 'read',
      input: z.object({}),
      run: async () => ({ connection: adapter.state(), ...await settings.read() }),
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.pickExecutable',
      title: '选择 TraceDraw 程序',
      tier: 'read',
      input: z.object({}),
      run: async () => {
        if (!o.native) throw new FolioError('native_unavailable', '文件选择能力未加载', 503)
        return o.native.pickFiles({ title: '选择 tracedraw.exe', multi: false })
      },
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.connect',
      title: '连接 TraceDraw 窗口',
      tier: 'modify',
      input: z.object({ executable: z.string().min(1) }),
      run: async (input, context) => {
        await settings.update(curr => ({ ...curr, executable: input.executable }))
        return observeTask(o.tasks, { scope: 'tracedraw', key: 'connect', title: '连接 TraceDraw 窗口' }, () =>
          windowSession.exclusive(() => adapter.connect(input.executable, context.signal)),
        )
      },
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.window.status',
      title: 'TraceDraw 窗口文档状态',
      tier: 'read',
      input: z.object({}),
      run: (_input, context) => windowSession.getStatus(context.signal),
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.styles.list',
      title: '读取 TraceDraw 样式库',
      tier: 'read',
      input: z.object({ prefix: z.string().optional() }),
      run: input => buildStyleList(input.prefix),
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.styles.setPath',
      title: '设置 TraceDraw 样式库路径',
      tier: 'modify',
      input: z.object({ libraryPath: z.string() }),
      run: async input => {
        const trimmed = input.libraryPath.trim()
        await settings.update(curr => ({ ...curr, styleLibraryPath: trimmed }))
        return buildStyleList()
      },
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.styles.pickLibrary',
      title: '选择 TraceDraw 样式库文件',
      tier: 'read',
      input: z.object({}),
      run: async () => {
        if (!o.native) throw new FolioError('native_unavailable', '文件选择能力未加载', 503)
        return o.native.pickFiles({ title: '选择 TraceDraw 样式库 (.tdraw)', multi: false })
      },
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.styles.openLibrary',
      title: '在 TraceDraw 中编辑样式库',
      tier: 'read',
      input: z.object({}),
      run: async (_input, context) => {
        const { libraryPath } = await resolveStyleLibraryPath()
        if (await windowSession.openFileInWindow(libraryPath, context.signal)) {
          return { openedPath: libraryPath, mode: 'window' }
        }
        if (!o.native) throw new FolioError('native_unavailable', '本机文件能力未加载', 503)
        const executable = (await settings.read()).executable.trim()
        return o.native.openPath(libraryPath, executable ? { executable } : {})
      },
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.styles.resetDefault',
      title: '恢复 TraceDraw 默认样式库',
      tier: 'modify',
      input: z.object({}),
      run: async () => {
        await writeDefaultStyleLibrary(defaultStyleLibraryPath)
        await settings.update(curr => ({ ...curr, styleLibraryPath: '' }))
        return buildStyleList()
      },
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.template.write',
      title: '无损写入样式模板到 TraceDraw',
      tier: 'modify',
      input: z.object({
        mode: z.enum(['new', 'update']),
        styleId: z.string().min(1),
        values: z.record(z.string(), z.string().nullable()),
        targetGroupName: z.string().optional(),
      }),
      run: async (input, context) => {
        const { libraryPath } = await resolveStyleLibraryPath()
        return observeTask(
          o.tasks,
          {
            scope: 'tracedraw',
            key: input.mode === 'new' ? 'template-new' : 'template-update',
            title: input.mode === 'new' ? 'TraceDraw：无损写入样式模板' : 'TraceDraw：更新样式模板变量',
          },
          () => windowSession.writeStyleTemplate({ ...input, libraryPath }, context.signal),
        )
      },
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.materials.write',
      title: '写入物料栏到 TraceDraw 新建空白页',
      tier: 'modify',
      input: z.object({
        mode: z.enum(['new', 'update']),
        fields: MaterialFieldsSchema,
        number: z.string().trim().min(1).max(20).default('01'),
        styleId: z.string().optional(),
      }),
      run: async (input, context) => {
        const { libraryPath } = await resolveStyleLibraryPath()
        return observeTask(
          o.tasks,
          {
            scope: 'tracedraw',
            key: input.mode === 'new' ? 'write-new' : 'write-update',
            title: input.mode === 'new' ? 'TraceDraw：新建空白页并写入物料栏' : 'TraceDraw：更新空白页物料栏',
          },
          () => windowSession.writeMaterial({ ...input, libraryPath }, context.signal),
        )
      },
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.text.insert',
      title: 'TraceDraw 定位添加文本',
      tier: 'modify',
      input: z.object({
        mode: z.enum(['new', 'append']),
        text: z.string().trim().min(1),
        xMm: z.number().finite(),
        yMm: z.number().finite(),
        styleId: z.string().optional(),
      }),
      run: async (input, context) => {
        const { libraryPath } = await resolveStyleLibraryPath()
        return observeTask(
          o.tasks,
          {
            scope: 'tracedraw',
            key: 'text-insert',
            title: 'TraceDraw：添加样式文本',
          },
          () => windowSession.writeQuickText({ ...input, libraryPath }, context.signal),
        )
      },
    })),
    o.runtime.registerAction(defineAction({
      id: 'tracedraw.window.newBlank',
      title: 'TraceDraw 新建空白 A3 页',
      tier: 'modify',
      input: z.object({}),
      run: (_input, context) =>
        observeTask(o.tasks, { scope: 'tracedraw', key: 'new-blank', title: 'TraceDraw：新建空白 A3 页' }, () =>
          windowSession.newBlankTab(context.signal),
        ),
    })),
  )

  return () => {
    windowSession.dispose()
    adapter.dispose()
    for (const dispose of disposers.reverse()) dispose()
  }
}

export const name = 'workspace-tracedraw-host'
export const inject = ['folioRuntime', 'folioStorage', 'folioMaterialCatalog', 'folioNative', 'folioTasks', 'mcpManager', 'tools'] as const

export function apply(ctx: Context): void {
  ctx.effect(
    () =>
      registerTraceDrawHost({
        runtime: ctx.folioRuntime,
        storage: ctx.folioStorage,
        catalog: ctx.folioMaterialCatalog,
        native: ctx.folioNative,
        tasks: ctx.folioTasks,
        manager: ctx.get('mcpManager') as McpManagerLike | undefined,
        tools: ctx.get('tools') as ToolDispatcher | undefined,
      }),
    'TraceDraw workspace actions',
  )
}

export default { name, inject, apply }
