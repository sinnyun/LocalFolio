import { z } from 'zod'
import { defineAction, type FolioRuntimeService } from '@folio/base-contract'
import type { ManagedEnvCheckService } from './service.js'

/**
 * 面板的 RPC 入口。动作只做参数校验与转发，检测与安装都留在 service 里，
 * 这样 HTTP 网关、进程内调用与将来的其它界面共用同一条路径。
 */
export function createEnvCheckActionDisposers(
  runtime: FolioRuntimeService,
  service: ManagedEnvCheckService,
): Array<() => void> {
  return [
    runtime.registerAction(
      defineAction({
        id: 'envcheck.scan',
        title: '扫描本地依赖软件与插件配置状态',
        description:
          '聚合归档、搜索、缩略图、物料等插件已有的状态动作，并补充路径探测，给出安装状态、版本与最低版本结论。',
        tier: 'read',
        input: z
          .object({
            refresh: z.boolean().optional(),
            items: z.array(z.string().min(1)).optional(),
          })
          .default({}),
        run: async input => service.scan({ refresh: input.refresh, items: input.items }),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'envcheck.install',
        title: '一键下载安装缺失的本地依赖软件',
        description:
          '能托管下载的项会创建后台任务并落位到插件目录，同时把路径写回依赖插件配置；只能引导的项返回官方下载页说明。',
        tier: 'modify',
        input: z.object({ id: z.string().min(1) }),
        run: async input => service.install(input.id),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'envcheck.importLocal',
        title: '手动导入本地已下载的可执行文件到托管目录',
        tier: 'modify',
        input: z.object({
          id: z.string().min(1),
          filePath: z.string().optional(),
        }),
        run: async input => service.importLocal(input.id, input.filePath),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'envcheck.configure',
        title: '保存依赖软件的具体配置（路径 / 通道 / 地址）',
        description:
          '面板不直接写依赖插件的存储，只把字段转发给拥有该软件的插件动作；空串表示清空回到自动探测。',
        tier: 'modify',
        input: z.object({
          id: z.string().min(1),
          values: z.record(z.string(), z.string()),
        }),
        run: async input => service.configure(input.id, input.values),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'envcheck.custom.list',
        title: '列出用户自定义的检测项',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => ({ items: await service.listCustom() }),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'envcheck.custom.upsert',
        title: '新增或更新自定义检测项',
        description: '用任意可执行文件名或绝对路径追加检测项，版本参数留空表示只检测文件是否存在。',
        tier: 'modify',
        input: z.object({
          id: z.string().optional(),
          name: z.string().min(1),
          command: z.string().min(1),
          versionArgs: z.array(z.string()).optional(),
          minimumVersion: z.string().nullable().optional(),
          homepage: z.string().nullable().optional(),
        }),
        run: async input => ({ items: await service.upsertCustom(input) }),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'envcheck.custom.remove',
        title: '删除自定义检测项',
        tier: 'modify',
        input: z.object({ id: z.string().min(1) }),
        run: async input => ({ items: await service.removeCustom(input.id) }),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'envcheck.reveal',
        title: '在资源管理器中定位检测到的可执行文件或托管目录',
        tier: 'read',
        input: z.object({ id: z.string().min(1) }),
        run: async input => service.reveal(input.id),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'envcheck.openHomepage',
        title: '用默认浏览器打开检测项的官方下载页',
        tier: 'read',
        input: z.object({ id: z.string().min(1) }),
        run: async input => service.openHomepage(input.id),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'envcheck.settings.get',
        title: '读取环境检测面板设置',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => service.getSettings(),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'envcheck.settings.update',
        title: '更新环境检测面板设置（镜像前缀与探测超时）',
        tier: 'modify',
        input: z.object({
          mirrorPrefix: z.string().optional(),
          probeTimeoutMs: z.number().int().min(500).max(15_000).optional(),
          showOptional: z.boolean().optional(),
        }),
        run: async input => service.updateSettings(input),
      }),
    ),
  ]
}
