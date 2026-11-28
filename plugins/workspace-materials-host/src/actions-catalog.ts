import path from 'node:path'
import { z } from 'zod'
import { defineAction } from '@folio/base-contract'
import type { MaterialsHostContext } from './host-context.js'
import { MaterialDataScopeSchema, MaterialFieldCategorySchema } from './types.js'

/**
 * 运行环境、设置、项目 CRUD、文件归属（9 个动作）。
 * 注册顺序保持原 `host.ts` 255–419 的声明序。
 */
export function registerMaterialsProjectActions(host: MaterialsHostContext): Array<() => void> {
  const { store, bridge, runtime } = host

  return [
    runtime.registerAction(
      defineAction({
        id: 'materials.status',
        title: '获取 VectorCraft 运行环境与连接状态',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => bridge.getStatus(),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.settings.update',
        title: '更新物料工作区与 VectorCraft 配置',
        tier: 'modify',
        input: z.object({
          cliPath: z.string().optional(),
          appPath: z.string().optional(),
          controlPort: z.number().int().min(1024).max(65535).optional(),
          autoWatchFiles: z.boolean().optional(),
          autoPollLiveControl: z.boolean().optional(),
          defaultExportDir: z.string().optional(),
        }),
        run: async input => {
          const settings = await store.updateSettings(input)
          await host.refreshWatches()
          host.invalidate('settings')
          return { settings, status: await bridge.getStatus() }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.projects.list',
        title: '获取物料项目列表',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => store.listProjects(),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.projects.create',
        title: '新建物料项目',
        tier: 'modify',
        input: z.object({
          name: z.string().min(1),
          description: z.string().optional(),
        }),
        run: async input => {
          const res = await store.createProject(input)
          host.invalidate(res.project.id)
          return res
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.projects.update',
        title: '更新或切换物料项目',
        tier: 'modify',
        input: z.object({
          id: z.string().min(1),
          name: z.string().optional(),
          description: z.string().optional(),
          setActive: z.boolean().optional(),
        }),
        run: async input => {
          const state = await store.updateProject(input)
          host.invalidate(input.id)
          return { state }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.projects.delete',
        title: '删除物料项目',
        tier: 'delete',
        input: z.object({
          id: z.string().min(1),
        }),
        run: async input => {
          const state = await store.deleteProject(input.id)
          await host.refreshWatches()
          host.invalidate(input.id)
          return { state }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.files.add',
        title: '将现有 .vectorcraft 文件加入项目',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          paths: z.array(z.string().min(1)).min(1),
        }),
        run: async input => {
          const res = await store.addFilesToProject(input.projectId, input.paths)
          await host.refreshWatches()
          host.invalidate(input.projectId)
          return res
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.files.create',
        title: '新建固定 A3 横版 .vectorcraft 文件并加入项目',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          filePath: z.string().min(1),
          title: z.string().optional(),
          artboardCount: z.number().int().min(1).max(50).default(1),
        }),
        run: async input => {
          const targetPath = input.filePath.toLowerCase().endsWith('.vectorcraft')
            ? input.filePath
            : `${input.filePath}.vectorcraft`
          const project = await store.getProject(input.projectId)
          const docTitle =
            input.title?.trim() || path.basename(targetPath, '.vectorcraft') || project.name
          await bridge.createA3Document({
            filePath: targetPath,
            title: docTitle,
            artboardCount: input.artboardCount,
          })
          const res = await store.addFilesToProject(input.projectId, [targetPath])
          const addedFile = res.added[0]
          if (addedFile) {
            await host.syncAllHeadersInFile(res.project, addedFile, { renameArtboards: false })
          }
          await host.refreshWatches()
          host.invalidate(input.projectId)
          return res
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.files.remove',
        title: '从项目中移除 .vectorcraft 文件引用',
        tier: 'delete',
        input: z.object({
          projectId: z.string().min(1),
          fileId: z.string().min(1),
        }),
        run: async input => {
          const project = await store.removeFileFromProject(input.projectId, input.fileId)
          await host.refreshWatches()
          host.invalidate(input.projectId)
          return { project }
        },
      }),
    ),
  ]
}

/**
 * 物料目录（8 个动作）与原生对话框（4 个动作）。
 * 注册顺序保持原 `host.ts` 987–1205 的声明序。
 */
export function registerMaterialsCatalogActions(host: MaterialsHostContext): Array<() => void> {
  const { store, dialogProvider, runtime } = host

  return [
    runtime.registerAction(
      defineAction({
        id: 'materials.catalog.get',
        title: '读取默认物料数据与当前项目自定义数据',
        tier: 'read',
        input: z
          .object({
            projectId: z.string().nullable().optional(),
          })
          .default({}),
        run: async input => store.getCatalog(input.projectId),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.catalog.option.upsert',
        title: '新增或编辑快捷物料字段选项',
        tier: 'modify',
        input: z.object({
          scope: MaterialDataScopeSchema,
          projectId: z.string().optional(),
          id: z.string().optional(),
          category: MaterialFieldCategorySchema,
          label: z.string().optional(),
          value: z.string().min(1),
          description: z.string().optional(),
          sortOrder: z.number().int().optional(),
        }),
        run: async input => {
          await store.upsertOption(input)
          const catalog = await store.getCatalog(input.projectId)
          host.invalidate('catalog')
          return catalog
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.catalog.option.delete',
        title: '批量删除快捷物料字段选项',
        tier: 'delete',
        input: z.object({
          scope: MaterialDataScopeSchema,
          projectId: z.string().optional(),
          ids: z.array(z.string().min(1)).min(1),
        }),
        run: async input => {
          await store.deleteOptions(input)
          const catalog = await store.getCatalog(input.projectId)
          host.invalidate('catalog')
          return catalog
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.catalog.option.copy',
        title: '在默认数据与项目数据间复制快捷字段选项',
        tier: 'modify',
        input: z.object({
          id: z.string().min(1),
          fromScope: MaterialDataScopeSchema,
          toScope: MaterialDataScopeSchema,
          projectId: z.string().min(1),
        }),
        run: async input => {
          await store.copyOption(input)
          const catalog = await store.getCatalog(input.projectId)
          host.invalidate('catalog')
          return catalog
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.catalog.template.upsert',
        title: '新增或编辑物料模板',
        tier: 'modify',
        input: z.object({
          scope: MaterialDataScopeSchema,
          projectId: z.string().optional(),
          id: z.string().optional(),
          name: z.string().min(1),
          title: z.string().optional(),
          material: z.string().optional(),
          craft: z.string().optional(),
          size: z.string().optional(),
          quantity: z.string().optional(),
          note: z.string().optional(),
          showProjectName: z.boolean().optional(),
          sortOrder: z.number().int().optional(),
        }),
        run: async input => {
          await store.upsertTemplate(input)
          const catalog = await store.getCatalog(input.projectId)
          host.invalidate('catalog')
          return catalog
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.catalog.template.delete',
        title: '批量删除物料模板',
        tier: 'delete',
        input: z.object({
          scope: MaterialDataScopeSchema,
          projectId: z.string().optional(),
          ids: z.array(z.string().min(1)).min(1),
        }),
        run: async input => {
          await store.deleteTemplates(input)
          const catalog = await store.getCatalog(input.projectId)
          host.invalidate('catalog')
          return catalog
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.catalog.template.copy',
        title: '在默认数据与项目数据间复制物料模板',
        tier: 'modify',
        input: z.object({
          id: z.string().min(1),
          fromScope: MaterialDataScopeSchema,
          toScope: MaterialDataScopeSchema,
          projectId: z.string().min(1),
        }),
        run: async input => {
          await store.copyTemplate(input)
          const catalog = await store.getCatalog(input.projectId)
          host.invalidate('catalog')
          return catalog
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.catalog.resetDefaults',
        title: '重置全局默认物料选项与模板数据',
        tier: 'modify',
        input: z
          .object({
            projectId: z.string().optional(),
          })
          .default({}),
        run: async input => {
          await store.resetDefaults()
          const catalog = await store.getCatalog(input.projectId)
          host.invalidate('catalog')
          return catalog
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.dialog.pickFiles',
        title: '选择本地 VectorCraft 文件',
        tier: 'read',
        input: z
          .object({
            multi: z.boolean().optional(),
            initialDir: z.string().optional(),
          })
          .default({}),
        run: async input => dialogProvider.pickVectorCraftFiles(input),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.dialog.pickSaveFile',
        title: '选择新建 VectorCraft 文件保存位置',
        tier: 'read',
        input: z
          .object({
            defaultName: z.string().optional(),
            initialDir: z.string().optional(),
          })
          .default({}),
        run: async input => dialogProvider.pickSaveVectorCraftFile(input),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.dialog.pickFolder',
        title: '选择本地导出文件夹',
        tier: 'read',
        input: z
          .object({
            initialDir: z.string().optional(),
            description: z.string().optional(),
          })
          .default({}),
        run: async input => dialogProvider.pickFolder(input),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.files.reveal',
        title: '在系统资源管理器中定位文件',
        tier: 'read',
        input: z.object({
          path: z.string().min(1),
        }),
        run: async input => dialogProvider.revealPath(input.path),
      }),
    ),
  ]
}
