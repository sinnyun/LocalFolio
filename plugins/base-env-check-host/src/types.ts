import { z } from 'zod'
import type { EnvCheckSettings, EnvItemConfig } from '@folio/base-contract'

/** 面板自身的设置（镜像与超时），与各依赖插件的设置互不覆盖。 */
export const EnvCheckSettingsSchema = z.object({
  mirrorPrefix: z.string().default(''),
  probeTimeoutMs: z.number().int().min(500).max(15_000).default(4_000),
  showOptional: z.boolean().default(true),
})

export const EnvCheckSettingsDefaults: EnvCheckSettings = {
  mirrorPrefix: '',
  probeTimeoutMs: 4_000,
  showOptional: true,
}

export const EnvCustomItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  command: z.string().min(1),
  versionArgs: z.array(z.string()).default([]),
  minimumVersion: z.string().nullable().default(null),
  homepage: z.string().nullable().default(null),
  createdAt: z.number().int().nonnegative(),
})

export type EnvCustomItemRecord = z.infer<typeof EnvCustomItemSchema>

export const EnvCustomItemsFileSchema = z.object({
  items: z.array(EnvCustomItemSchema).default([]),
})

/** 一条命令的执行结果；`code` 为 null 表示进程没起来。 */
export interface CommandResult {
  readonly stdout: string
  readonly stderr: string
  readonly code: number | null
}

/** 探测一个可执行文件得到的结论。 */
export interface BinaryProbe {
  readonly installed: boolean
  readonly version: string | null
  readonly binaryPath: string | null
  readonly source: 'configured' | 'managed' | 'system' | 'missing'
  readonly detail: string
}

/** 拥有该软件的插件通过动作给出的状态。 */
export interface AggregatedProbe {
  readonly installed: boolean
  readonly version: string | null
  readonly binaryPath: string | null
  readonly detail: string
  /** 该软件的具体配置；由依赖插件的状态动作顺带带回。 */
  readonly config?: EnvItemConfig | null
}

/** 托管下载规格：从 GitHub Release 或直链 zip 拿到可执行文件。 */
export interface EnvDownloadSpec {
  readonly source:
    | {
        readonly kind: 'github-release'
        readonly repo: string
        readonly assetPattern: RegExp
      }
    | {
        /**
         * 不查资产列表，直接拼下载地址。
         *
         * API 有匿名配额（每 IP 每小时 60 次），用尽时整个「一键安装」会失效；
         * 固定资产名直接走 `releases/latest/download/`，依赖 tag 的资产名先取 tag
         * （API 不通就退到 `releases/latest` 的 302 Location）。
         */
        readonly kind: 'github-direct'
        readonly repo: string
        readonly assetName: string | ((tag: string) => string)
      }
    | {
        readonly kind: 'direct-zip'
        readonly url: string
      }
    | {
        readonly kind: 'direct-exe'
        readonly url: string
      }
  /** 解压后在目录里定位可执行文件；单文件直下时用于校验文件名。 */
  readonly exePattern: RegExp
  /** 落位后的可执行文件名。 */
  readonly exeName: string
  /** 单文件直下（无 zip），落位时不解压。 */
  readonly singleFile?: boolean
}

export interface BuiltinEnvItem {
  readonly id: string
  readonly name: string
  readonly category: 'archive' | 'search' | 'media' | 'material' | 'system'
  readonly description: string
  readonly homepage: string | null
  /** PATH 上使用的命令名。 */
  readonly command: string
  readonly versionArgs: readonly string[]
  readonly parseVersion: (raw: string) => string | null
  readonly minimumVersion: string | null
  readonly requirements: readonly { readonly pluginId: string; readonly label: string }[]
  /** 常见安装位置候选；托管根目录由 service 补在前面。 */
  readonly candidates: (env: NodeJS.ProcessEnv) => readonly string[]
  readonly installKind: 'managed-download' | 'installer-download' | 'manual'
  readonly installLabel: string
  readonly canImportLocal: boolean
  /** 拥有该软件的插件已注册的状态动作；缺失时退回路径探测。 */
  readonly aggregate?: {
    readonly actionId: string
    readonly read: (data: unknown) => AggregatedProbe | null
  }
  /** 状态动作不带配置时，单独从一个只读动作取配置描述（例如 Eagle 的 API 地址）。 */
  readonly configFrom?: {
    readonly actionId: string
    readonly read: (data: unknown) => EnvItemConfig | null
  }
  readonly download?: EnvDownloadSpec
  /** 下载落位后把路径写回依赖方配置，让功能真正生效。 */
  readonly applyPath?: {
    readonly actionId: string
    readonly build: (binaryPath: string) => Record<string, unknown>
  }
  /** 需要额外 ping 本地 Web API 的项（目前只有 Eagle）。 */
  readonly probeLocalApi?: 'eagle'
  /**
   * 可选依赖：与其它项二选一即可满足需求（例如 HTTP 通道与 es.exe），
   * 面板设置里关掉「显示可选依赖」后不再列出。
   */
  readonly optional?: boolean
}
