import fs from 'node:fs'
import path from 'node:path'
import {
  appPathFromRegistry,
  cachedCandidates,
  dedupePaths,
  driveScanCandidates,
  packageManagerCandidates,
  wingetPackageCandidates,
} from './candidates.js'
import type { AggregatedProbe, BuiltinEnvItem } from './types.js'

interface FallbackSearchStatus {
  readonly providers?: readonly { readonly id: string; readonly available: boolean; readonly detail: string }[]
  readonly settings?: { readonly httpBaseUrl?: string; readonly prefer?: string; readonly esPath?: string }
}

interface FallbackThumbExternalTool {
  readonly id: string
  readonly available: boolean
  readonly source: string
  readonly version: string | null
  readonly binaryPath: string | null
}

/**
 * 内置检测项目录。
 *
 * 每一项都指向「真正需要它的插件」，并优先通过该插件已注册的状态动作取结论；
 * 动作缺席（插件未启用）时才退回本面板自己的路径探测，因此禁用任一功能插件都不会让面板失效。
 */

function programFiles(env: NodeJS.ProcessEnv): string {
  return env['ProgramFiles'] || 'C:\\Program Files'
}

function programFilesX86(env: NodeJS.ProcessEnv): string {
  return env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
}

function localAppData(env: NodeJS.ProcessEnv): string {
  return env['LOCALAPPDATA'] || ''
}

function withLocal(env: NodeJS.ProcessEnv, ...rest: string[]): string[] {
  const base = localAppData(env)
  return base ? [path.win32.join(base, ...rest)] : []
}

/** 安装器登记在 App Paths 里的主程序路径（没有就返回空数组，方便展开）。 */
function withRegistry(exeName: string): string[] {
  const found = appPathFromRegistry(exeName)
  return found ? [found] : []
}

/** 盘符浅扫的通用目录组合：`<drive>:\<dir>\<exe>`。 */
function scanDrives(directoryPaths: readonly (readonly string[])[], fileName: string): string[] {
  return driveScanCandidates({ fileNames: [fileName], directoryPaths })
}

export function builtinEnvItems(): readonly BuiltinEnvItem[] {
  return [
    {
      id: 'zpaqfranz',
      name: 'zpaqfranz',
      category: 'archive',
      description: 'ZPAQ 去重归档引擎，项目库打包、校验与按需提取都依赖它。',
      homepage: 'https://github.com/fcorbelli/zpaqfranz/releases',
      command: 'zpaqfranz.exe',
      versionArgs: ['-v'],
      parseVersion: raw =>
        /zpaqfranz\s+v?([0-9]+(?:\.[0-9]+)*[a-z]?)/i.exec(raw)?.[1] ??
        /\bversion\s+v?([0-9]+(?:\.[0-9]+)*[a-z]?)/i.exec(raw)?.[1] ??
        null,
      minimumVersion: '65.11',
      requirements: [
        { pluginId: '@folio/feature-archive-host', label: '项目去重归档与校验' },
        { pluginId: '@folio/feature-archive-ui', label: '归档包导出与提取界面' },
      ],
      candidates: () => [],
      installKind: 'managed-download',
      installLabel: '一键下载安装',
      canImportLocal: true,
      aggregate: {
        actionId: 'archive.tool.status',
        read: data => {
          const status = data as {
            installed?: unknown
            version?: unknown
            binaryPath?: unknown
            source?: unknown
            supportsChunkBackup?: unknown
            settings?: { customBinaryPath?: unknown }
          } | null
          if (!status || typeof status.installed !== 'boolean') return null
          const version = typeof status.version === 'string' ? status.version : null
          const binaryPath = typeof status.binaryPath === 'string' ? status.binaryPath : null
          const source = typeof status.source === 'string' ? status.source : 'none'
          const chunk = status.supportsChunkBackup === true ? '，支持分卷追加' : ''
          const custom =
            typeof status.settings?.customBinaryPath === 'string' &&
            status.settings.customBinaryPath.length > 0
              ? status.settings.customBinaryPath
              : null
          return {
            installed: status.installed,
            version,
            binaryPath,
            detail: status.installed
              ? `归档插件报告已安装（${source}${chunk}）`
              : '归档插件报告未安装',
            config: {
              actionId: 'archive.settings.update',
              fields: [
                {
                  id: 'binaryPath',
                  label: '自定义 zpaqfranz.exe 路径',
                  actionField: 'customBinaryPath',
                  value: custom,
                  placeholder: binaryPath ?? '留空则使用依赖面板托管的副本',
                  kind: 'text',
                  hint: '填绝对路径可改用自己准备的引擎；留空回到托管副本',
                },
              ],
            },
          }
        },
      },
      // 下载归依赖管理插件自己完成：归档插件只从 settings 读取路径，不再维护第二套安装器。
      applyPath: {
        actionId: 'archive.settings.update',
        build: binaryPath => ({ customBinaryPath: binaryPath }),
      },
      download: {
        source: {
          kind: 'github-direct',
          repo: 'fcorbelli/zpaqfranz',
          assetName: 'zpaqfranz-full.exe',
        },
        exePattern: /\.exe$/i,
        exeName: 'zpaqfranz.exe',
        singleFile: true,
      },
    },
    {
      id: 'everything',
      name: 'Everything',
      category: 'search',
      description: '全盘文件名索引服务。开启 HTTP Server 后，「全盘搜索」工作区可直接查询。',
      homepage: 'https://www.voidtools.com/zh-cn/downloads/',
      command: 'Everything.exe',
      versionArgs: [],
      parseVersion: () => null,
      minimumVersion: null,
      requirements: [{ pluginId: '@folio/workspace-search-ui', label: '全盘搜索工作区（HTTP 通道）' }],
      candidates: env =>
        cachedCandidates('everything', () =>
          dedupePaths([
            ...withRegistry('Everything.exe'),
            path.win32.join(programFiles(env), 'Everything', 'Everything.exe'),
            path.win32.join(programFilesX86(env), 'Everything', 'Everything.exe'),
            ...withLocal(env, 'Programs', 'Everything', 'Everything.exe'),
            ...scanDrives(
              [['Everything'], ['Program Files', 'Everything'], ['Program Files (x86)', 'Everything'], ['Programs', 'Everything']],
              'Everything.exe',
            ),
          ]),
        ),
      installKind: 'manual',
      installLabel: '打开官方下载页',
      canImportLocal: false,
      aggregate: {
        actionId: 'search.status',
        read: data => {
          const status = data as FallbackSearchStatus | null
          const http = status?.providers?.find(entry => entry.id === 'everything-http')
          if (!http) return null
          const settings = status?.settings
          return {
            installed: http.available,
            version: null,
            binaryPath: null,
            detail: http.available ? `HTTP 通道可用：${http.detail}` : http.detail,
            config: {
              actionId: 'search.settings.update',
              fields: [
                {
                  id: 'httpBaseUrl',
                  label: 'Everything HTTP Server 地址',
                  actionField: 'httpBaseUrl',
                  value: settings?.httpBaseUrl ?? '',
                  placeholder: 'http://127.0.0.1/',
                  kind: 'text',
                  hint: '留空禁用 HTTP 通道；启用需在 Everything 里打开 HTTP Server',
                },
                {
                  id: 'prefer',
                  label: '优先通道',
                  actionField: 'prefer',
                  value: settings?.prefer ?? 'auto',
                  placeholder: null,
                  kind: 'select',
                  options: [
                    { value: 'auto', label: '自动（HTTP → es.exe）' },
                    { value: 'everything-http', label: '只用 HTTP Server' },
                    { value: 'everything-es', label: '只用 es.exe' },
                  ],
                },
              ],
            },
          }
        },
      },
    },
    {
      id: 'everything-es',
      name: 'Everything es.exe',
      category: 'search',
      description: 'Everything 官方命令行通道，无需开启 HTTP Server 也能全盘搜索。',
      homepage: 'https://www.voidtools.com/zh-cn/downloads/',
      command: 'es.exe',
      versionArgs: ['-version'],
      parseVersion: raw => /(\d+\.\d+(?:\.\d+)*)/.exec(raw)?.[1] ?? null,
      minimumVersion: '1.1.1',
      requirements: [{ pluginId: '@folio/workspace-search-ui', label: '全盘搜索工作区（es.exe 通道）' }],
      candidates: env =>
        cachedCandidates('everything-es', () =>
          dedupePaths([
            ...withRegistry('es.exe'),
            path.win32.join(programFiles(env), 'Everything', 'es.exe'),
            path.win32.join(programFilesX86(env), 'Everything', 'es.exe'),
            ...withLocal(env, 'Programs', 'Everything', 'es.exe'),
            ...scanDrives(
              [['Everything'], ['Program Files', 'Everything'], ['Program Files (x86)', 'Everything'], ['Programs', 'Everything']],
              'es.exe',
            ),
          ]),
        ),
      installKind: 'managed-download',
      installLabel: '一键下载 es.exe',
      canImportLocal: true,
      optional: true,
      aggregate: {
        actionId: 'search.status',
        read: data => {
          const status = data as FallbackSearchStatus | null
          const es = status?.providers?.find(entry => entry.id === 'everything-es')
          if (!es) return null
          const version = /es\.exe\s+(\d+(?:\.\d+)*)/i.exec(es.detail)?.[1] ?? null
          const configured = status?.settings?.esPath ?? ''
          return {
            installed: es.available,
            version,
            binaryPath: null,
            detail: es.available ? `es.exe 通道可用：${es.detail}` : es.detail,
            config: {
              actionId: 'search.settings.update',
              fields: [
                {
                  id: 'esPath',
                  label: 'es.exe 路径',
                  actionField: 'esPath',
                  value: configured.length > 0 ? configured : null,
                  placeholder: '留空自动探测 PATH 与 Everything 安装目录',
                  kind: 'text',
                },
              ],
            },
          }
        },
      },
      download: {
        // 官方 es.zip 停在 1.1.0.18，不支持 `-json`；持续更新的是 GitHub 上的 ES 仓库，
        // 资产名固定为 `ES-<tag>.x64.zip`，包里只有一个 es.exe。
        source: {
          kind: 'github-direct',
          repo: 'voidtools/ES',
          assetName: tag => `ES-${tag}.x64.zip`,
        },
        exePattern: /^es\.exe$/i,
        exeName: 'es.exe',
      },
      applyPath: {
        actionId: 'search.settings.update',
        build: binaryPath => ({ esPath: binaryPath }),
      },
    },
    {
      id: 'ffmpeg',
      name: 'FFmpeg',
      category: 'media',
      description: '视频关键帧抽帧，让视频文件也有缩略图。',
      homepage: 'https://www.gyan.dev/ffmpeg/builds/',
      command: 'ffmpeg.exe',
      versionArgs: ['-version'],
      parseVersion: raw => /ffmpeg\s+version\s+(\d+(?:\.\d+)+)/i.exec(raw)?.[1] ?? null,
      minimumVersion: '4.0',
      requirements: [
        { pluginId: '@folio/base-thumbs-host', label: '视频缩略图（L2 抽帧）' },
        { pluginId: '@folio/workspace-projects-ui', label: '项目库视频封面' },
      ],
      candidates: env =>
        cachedCandidates('ffmpeg', () =>
          dedupePaths([
            ...withRegistry('ffmpeg.exe'),
            path.win32.join(programFiles(env), 'ffmpeg', 'bin', 'ffmpeg.exe'),
            path.win32.join(programFilesX86(env), 'ffmpeg', 'bin', 'ffmpeg.exe'),
            'C:\\ffmpeg\\bin\\ffmpeg.exe',
            ...withLocal(env, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
            ...packageManagerCandidates(env, ['ffmpeg.exe']),
            // winget 的包目录形如 Gyan.FFmpeg_<hash>\ffmpeg-<版本>-essentials_build\bin\
            ...wingetPackageCandidates(env, 'Gyan.FFmpeg', 'ffmpeg.exe', [['bin']]),
            ...scanDrives(
              [
                ['ffmpeg', 'bin'],
                ['Program Files', 'ffmpeg', 'bin'],
                ['Program Files (x86)', 'ffmpeg', 'bin'],
                ['Tools', 'ffmpeg', 'bin'],
                ['soft', 'ffmpeg', 'bin'],
              ],
              'ffmpeg.exe',
            ),
          ]),
        ),
      installKind: 'managed-download',
      installLabel: '一键下载安装',
      canImportLocal: true,
      aggregate: {
        actionId: 'thumbs.tools.status',
        read: data => readThumbTool(data, 'ffmpeg'),
      },
      download: {
        source: {
          kind: 'direct-zip',
          url: 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
        },
        exePattern: /^ffmpeg\.exe$/i,
        exeName: 'ffmpeg.exe',
      },
      applyPath: {
        actionId: 'thumbs.tools.config',
        build: binaryPath => ({ ffmpegPath: binaryPath }),
      },
    },
    {
      id: 'imagemagick',
      name: 'ImageMagick',
      category: 'media',
      description: '设计格式抽层（PSD / TIFF / AI / PDF 等），大文件缩略图的关键一环。',
      homepage: 'https://imagemagick.org/script/download.php#windows',
      command: 'magick.exe',
      versionArgs: ['-version'],
      parseVersion: raw => /ImageMagick\s+(\d+(?:\.\d+)+)/i.exec(raw)?.[1] ?? null,
      minimumVersion: '7.0',
      requirements: [
        { pluginId: '@folio/base-thumbs-host', label: '设计格式缩略图（L2 抽层）' },
        { pluginId: '@folio/workspace-projects-ui', label: '项目库 PSD / PDF 封面' },
      ],
      candidates: env => {
        const candidates: string[] = []
        try {
          for (const name of fs.readdirSync(programFiles(env))) {
            if (/^ImageMagick-7/i.test(name)) {
              candidates.push(path.win32.join(programFiles(env), name, 'magick.exe'))
            }
          }
        } catch {
          // Program Files 不可读时只是少了几个候选，不影响后续探测。
        }
        candidates.push(...withLocal(env, 'Programs', 'ImageMagick', 'magick.exe'))
        candidates.push('C:\\ImageMagick\\magick.exe')
        return candidates
      },
      installKind: 'managed-download',
      installLabel: '一键下载安装',
      canImportLocal: true,
      aggregate: {
        actionId: 'thumbs.tools.status',
        read: data => readThumbTool(data, 'magick'),
      },
      download: {
        source: {
          kind: 'github-direct',
          repo: 'ImageMagick/ImageMagick',
          // 官方 Windows 便携包只发 .7z；资产名里的版本号与 tag 完全一致。
          assetName: tag => `ImageMagick-${tag}-portable-Q16-x64.7z`,
        },
        exePattern: /^magick\.exe$/i,
        exeName: 'magick.exe',
      },
      applyPath: {
        actionId: 'thumbs.tools.config',
        build: binaryPath => ({ magickPath: binaryPath }),
      },
    },
    {
      id: 'eagle',
      name: 'Eagle',
      category: 'material',
      description: '素材库。开启 Web API 后，画板工作区可解析 Eagle 条目、缩略图补全也依赖它。',
      homepage: 'https://cn.eagle.cool/',
      command: 'Eagle.exe',
      versionArgs: [],
      parseVersion: () => null,
      minimumVersion: null,
      requirements: [
        { pluginId: '@folio/bridge-eagle-host', label: 'Eagle Web API 通信' },
        { pluginId: '@folio/feature-thumbs-eagle-ui', label: 'Eagle 缩略图手动补全' },
      ],
      candidates: env =>
        cachedCandidates('eagle', () =>
          dedupePaths([
            // Eagle 安装器不一定写 App Paths；下面再用盘符浅扫兜住「装在 D 盘」的情况。
            ...withRegistry('Eagle.exe'),
            path.win32.join(programFiles(env), 'Eagle', 'Eagle.exe'),
            path.win32.join(programFilesX86(env), 'Eagle', 'Eagle.exe'),
            ...withLocal(env, 'Programs', 'Eagle', 'Eagle.exe'),
            ...scanDrives(
              [
                ['Eagle'],
                ['Program Files', 'Eagle'],
                ['Program Files (x86)', 'Eagle'],
                ['Programs', 'Eagle'],
                ['Tools', 'Eagle'],
              ],
              'Eagle.exe',
            ),
          ]),
        ),
      installKind: 'manual',
      installLabel: '打开官方下载页',
      canImportLocal: false,
      probeLocalApi: 'eagle',
      configFrom: {
        actionId: 'eagle.settings.get',
        read: data => {
          const payload = data as
            | { settings?: { baseUrl?: unknown }; defaultBaseUrl?: unknown }
            | null
          const configured = payload?.settings?.baseUrl
          const fallback =
            typeof payload?.defaultBaseUrl === 'string'
              ? payload.defaultBaseUrl
              : 'http://127.0.0.1:41595'
          return {
            actionId: 'eagle.settings.update',
            fields: [
              {
                id: 'baseUrl',
                label: 'Eagle Web API 地址',
                actionField: 'baseUrl',
                value: typeof configured === 'string' && configured.length > 0 ? configured : null,
                placeholder: fallback,
                kind: 'text',
                hint: '留空使用内置默认地址；Eagle 改过 API 端口时填这里',
              },
            ],
          }
        },
      },
    },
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
      candidates: env =>
        cachedCandidates('vectorcraft', () =>
          dedupePaths([
            path.win32.join(programFiles(env), 'VectorCraft', 'vectorcraft-cli.exe'),
            path.win32.join(programFilesX86(env), 'VectorCraft', 'vectorcraft-cli.exe'),
            ...withLocal(env, 'Programs', 'VectorCraft', 'vectorcraft-cli.exe'),
            ...scanDrives(
              [
                ['VectorCraft'],
                ['Program Files', 'VectorCraft'],
                ['Program Files (x86)', 'VectorCraft'],
                ['Programs', 'VectorCraft'],
              ],
              'vectorcraft-cli.exe',
            ),
          ]),
        ),
      installKind: 'manual',
      installLabel: '打开官方下载页',
      canImportLocal: false,
      aggregate: {
        actionId: 'materials.status',
        read: data => {
          const status = data as
            | {
                cliFound?: unknown
                cliVersion?: unknown
                cliPath?: unknown
                appFound?: unknown
                appPath?: unknown
                settings?: unknown
              }
            | null
          if (!status || typeof status.cliFound !== 'boolean') return null
          const rawCliVersion = typeof status.cliVersion === 'string' ? status.cliVersion : null
          // 物料插件回的是 `vectorcraft-cli 0.24.1` 这种带前缀的串，取出语义版本再比较。
          const cliVersion = rawCliVersion
            ? /(\d+(?:\.\d+)+)/.exec(rawCliVersion)?.[1] ?? rawCliVersion
            : null
          const cliPath = typeof status.cliPath === 'string' ? status.cliPath : null
          const appFound = status.appFound === true
          const appPath = typeof status.appPath === 'string' ? status.appPath : null
          const pieces = [
            status.cliFound ? `CLI${rawCliVersion ? ` ${rawCliVersion}` : ''}` : 'CLI 未找到',
            appFound ? '前台程序已找到' : '前台程序未找到',
          ]
          return {
            installed: Boolean(status.cliFound || appFound),
            version: cliVersion,
            binaryPath: cliPath ?? appPath,
            detail: `物料插件报告：${pieces.join('，')}`,
            config: {
              actionId: 'materials.settings.update',
              fields: [
                {
                  id: 'cliPath',
                  label: 'vectorcraft-cli.exe 路径',
                  actionField: 'cliPath',
                  value: (status.settings as { cliPath?: unknown } | undefined)?.cliPath
                    ? String((status.settings as { cliPath?: unknown }).cliPath)
                    : null,
                  placeholder: '留空自动探测 Program Files\\VectorCraft',
                  kind: 'text',
                  hint: 'CLI 负责导出与实时控制通道',
                },
                {
                  id: 'appPath',
                  label: 'vectorcraft.exe 路径',
                  actionField: 'appPath',
                  value: (status.settings as { appPath?: unknown } | undefined)?.appPath
                    ? String((status.settings as { appPath?: unknown }).appPath)
                    : null,
                  placeholder: '留空自动探测 Program Files\\VectorCraft',
                  kind: 'text',
                  hint: '前台程序负责打开 .vectorcraft 文件',
                },
              ],
            },
          }
        },
      },
    },
    {
      id: 'quicklook',
      name: 'QuickLook',
      category: 'system',
      description: '系统级空格预览（QL-Win），在文件浏览器里按下空格即可预览文件。',
      homepage: 'https://github.com/QL-Win/QuickLook/releases',
      command: 'QuickLook.exe',
      versionArgs: [],
      parseVersion: () => null,
      minimumVersion: null,
      requirements: [
        { pluginId: '@folio/base-native-host', label: '空格键 Quick Look 预览' },
        { pluginId: '@folio/workspace-files-ui', label: '文件浏览器快速预览' },
      ],
      candidates: env =>
        cachedCandidates('quicklook', () =>
          dedupePaths([
            ...withRegistry('QuickLook.exe'),
            ...withLocal(env, 'Programs', 'QuickLook', 'QuickLook.exe'),
            path.win32.join(programFiles(env), 'QuickLook', 'QuickLook.exe'),
            path.win32.join(programFilesX86(env), 'QuickLook', 'QuickLook.exe'),
            ...scanDrives(
              [
                ['QuickLook'],
                ['Program Files', 'QuickLook'],
                ['Program Files (x86)', 'QuickLook'],
                ['Programs', 'QuickLook'],
              ],
              'QuickLook.exe',
            ),
          ]),
        ),
      installKind: 'manual',
      installLabel: '打开官方下载页',
      canImportLocal: false,
    },
  ]
}

/** 缩略图插件报告的两个外部工具共用一个动作，这里按 id 取出其中一项。 */
function readThumbTool(data: unknown, id: 'magick' | 'ffmpeg'): AggregatedProbe | null {
  const payload = data as
    | {
        tools?: readonly FallbackThumbExternalTool[]
        settings?: { magickPath?: unknown; ffmpegPath?: unknown }
      }
    | null
  const tool = payload?.tools?.find(entry => entry.id === id)
  if (!tool) return null
  const field = id === 'magick' ? 'magickPath' : 'ffmpegPath'
  const configured = payload?.settings?.[field]
  return {
    installed: tool.available,
    version: tool.version,
    binaryPath: tool.binaryPath,
    detail: tool.available
      ? `缩略图插件报告可用（${tool.source}${tool.version ? ` ${tool.version}` : ''}）`
      : '缩略图插件报告未安装',
    config: {
      actionId: 'thumbs.tools.config',
      fields: [
        {
          id: field,
          label: `${id === 'magick' ? 'magick.exe' : 'ffmpeg.exe'} 路径`,
          actionField: field,
          value: typeof configured === 'string' && configured.length > 0 ? configured : null,
          placeholder: '留空自动探测 PATH 与常见安装目录',
          kind: 'text',
        },
      ],
    },
  }
}

export function findBuiltinItem(id: string): BuiltinEnvItem | null {
  return builtinEnvItems().find(item => item.id === id) ?? null
}
