import fsp from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
  defineAction,
  FolioError,
  type FolioNativeService,
  type FolioRuntimeService,
} from '@folio/base-contract'

export interface ShellActionOptions {
  readonly runtime: FolioRuntimeService
  readonly native?: FolioNativeService
  /** 归档内条目没有磁盘实体，弹系统菜单前先交给项目库解析器提取。 */
  readonly resolveProjectTarget?: (
    targetPath: string,
    purpose: 'open',
  ) => Promise<{ readonly localPath: string } | null>
}

/** Windows 资源管理器同款原生右键菜单：只做路径校验与原生能力转发。 */
export function createShellActionDisposers(options: ShellActionOptions): Array<() => void> {
  const { runtime, native, resolveProjectTarget } = options
  return [
    runtime.registerAction(
      defineAction({
        id: 'files.shell.contextMenu',
        title: '打开 Windows 系统右键菜单',
        tier: 'read',
        input: z.object({
          path: z.string().min(1).optional(),
          paths: z.array(z.string().min(1)).max(200).optional(),
          x: z.number().int().optional(),
          y: z.number().int().optional(),
          background: z.boolean().optional().default(false),
        }),
        run: async input => {
          if (!native?.showShellContextMenu) {
            throw new FolioError('native_unavailable', '基础桌面原生服务未就绪', 503)
          }
          const requested =
            input.paths && input.paths.length > 0
              ? input.paths
              : input.path
                ? [input.path]
                : []
          if (requested.length === 0) {
            throw new FolioError('invalid_path', '没有可打开系统菜单的目标', 400)
          }

          const targets: string[] = []
          for (const raw of Array.from(new Set(requested))) {
            let targetPath = raw
            const exists = await fsp.stat(targetPath).then(
              () => true,
              () => false,
            )
            if (!exists) {
              const resolved = await resolveProjectTarget?.(targetPath, 'open')
              if (!resolved) {
                throw new FolioError('not_found', `目标路径不存在: ${raw}`, 404)
              }
              targetPath = resolved.localPath
            }
            targets.push(targetPath)
          }

          if (targets.length > 1) {
            const parents = new Set(
              targets.map(targetPath => path.dirname(targetPath).toLowerCase()),
            )
            if (parents.size > 1) {
              throw new FolioError(
                'mixed_parents',
                '多选项目不在同一文件夹，系统右键菜单只支持同一文件夹内的多选',
                400,
              )
            }
          }

          const result = await native.showShellContextMenu({
            path: targets[0]!,
            paths: targets.length > 1 ? targets : undefined,
            screenX: input.x,
            screenY: input.y,
            background: targets.length === 1 ? input.background : false,
          })
          if (!result.supported) {
            throw new FolioError(
              'shell_menu_unavailable',
              result.reason === 'unsupported-platform'
                ? '当前系统不支持打开系统原生右键菜单'
                : result.reason === 'not-found'
                  ? '目标路径不存在，无法打开系统右键菜单'
                  : result.reason === 'mixed-parents'
                    ? '多选项目不在同一文件夹，无法合并成一个系统右键菜单'
                    : '系统右键菜单不可用',
              503,
            )
          }
          return result
        },
      }),
    ),
  ]
}
