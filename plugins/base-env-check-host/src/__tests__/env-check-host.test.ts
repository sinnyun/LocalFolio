import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  FolioEagleService,
  FolioNativeService,
  FolioRuntimeService,
  FolioTasksService,
  PluginStorageNamespace,
} from '@folio/base-contract'
import { compareEnvVersions, meetsMinimumEnvVersion } from '@folio/base-contract'
import {
  applyMirrorPrefix,
  archiveExtension,
  installFromSpec,
  resolve7zBinary,
  resolveGithubAsset,
  resolveGithubDirectUrl,
} from '../download.js'
import { createEnvCheckService } from '../service.js'
import { dedupePaths, packageManagerCandidates } from '../candidates.js'
import { findBuiltinItem } from '../catalog.js'
import { probeBinary } from '../probe.js'

const tempDirs: string[] = []
const execFileAsync = promisify(execFile)

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })))
})

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function peBuffer(bytes = 20 * 1024): Buffer {
  const buffer = Buffer.alloc(bytes, 0x20)
  buffer[0] = 0x4d
  buffer[1] = 0x5a
  return buffer
}

function createMemoryStorage(root: string): PluginStorageNamespace {
  const files = new Map<string, unknown>()
  const namespace = {
    pluginId: 'base-env-check-host',
    rootDir: root,
    dataDir: path.join(root, 'data'),
    cacheDir: path.join(root, 'cache'),
    fs: {} as never,
    dataPath: (...segments: string[]) => path.join(root, 'data', ...segments),
    cachePath: (...segments: string[]) => path.join(root, 'cache', ...segments),
    jsonStore<T>(name: string, schema: { parse: (value: unknown) => T }, defaults: () => T) {
      const read = async (): Promise<T> => {
        const raw = files.get(name)
        return raw === undefined ? defaults() : schema.parse(raw)
      }
      return {
        filePath: path.join(root, name),
        schemaVersion: 1,
        read,
        readEnvelope: async () => ({
          data: await read(),
          schemaVersion: 1,
          readOnly: false,
          migratedFrom: null,
          unknownKeys: [],
        }),
        write: async (data: T) => {
          const parsed = schema.parse(data)
          files.set(name, parsed)
          return parsed
        },
        update: async (updater: (current: T) => T) => {
          const parsed = schema.parse(updater(await read()))
          files.set(name, parsed)
          return parsed
        },
      }
    },
  }
  return namespace as unknown as PluginStorageNamespace
}

function createRuntime(handlers: Record<string, (input: unknown) => Promise<unknown>>): {
  readonly runtime: FolioRuntimeService
  readonly ok: ReturnType<typeof vi.fn>
} {
  const ok = vi.fn()
  const runtime = {
    routePrefix: '/lf',
    storage: {} as never,
    events: { emitInvalidate: ok, emitEvent: vi.fn(), subscriberCount: () => 0 },
    rpc: { fetch: async () => new Response() },
    registerAction: () => () => {},
    registerRoute: () => () => {},
    getAction: (id: string) => (handlers[id] ? ({ id } as never) : undefined),
    listActions: () => [],
    executeAction: async (id: string, input: unknown) => {
      const handler = handlers[id]
      if (!handler) throw new Error(`action not registered: ${id}`)
      return handler(input)
    },
  } as unknown as FolioRuntimeService
  return { runtime, ok }
}

function createTasks(): FolioTasksService {
  return {
    enqueue: vi.fn(() => ({
      id: 'task-env-install',
      done: Promise.resolve(),
      snapshot: () => ({
        id: 'task-env-install',
        scope: 'envcheck',
        queue: 'env-install',
        title: '下载安装',
        status: 'queued',
        progress: { current: 0, total: null },
        pausable: false,
        cancellable: true,
        createdAt: Date.now(),
        startedAt: null,
        updatedAt: Date.now(),
        finishedAt: null,
        error: null,
      }),
    })),
  } as unknown as FolioTasksService
}

const native: FolioNativeService = {
  getThumbnail: async () => null,
  renderImageProxy: async () => null,
  pickFolder: async () => ({ supported: false, cancelled: true, folderPath: null }),
  pickFiles: async () => ({ supported: false, cancelled: true, paths: [] }),
  revealPath: async targetPath => ({ revealedPath: targetPath }),
  openPath: async targetPath => ({ openedPath: targetPath }),
  setHiddenAttribute: async () => false,
}

function createService(options: {
  readonly handlers?: Record<string, (input: unknown) => Promise<unknown>>
  readonly root: string
  readonly eagle?: FolioEagleService | null
  readonly fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>
}) {
  const { runtime, ok } = createRuntime(options.handlers ?? {})
  const service = createEnvCheckService({
    runtime,
    storage: createMemoryStorage(options.root),
    tasks: createTasks(),
    native,
    eagle: options.eagle ?? null,
    fetchImpl: options.fetchImpl,
  })
  return { service, invalidations: ok }
}

describe('版本比较', () => {
  it('按数字段比较并忽略前缀', () => {
    expect(compareEnvVersions('65.11', '65.10')).toBe(1)
    expect(compareEnvVersions('v7.1.1', '7.1')).toBe(1)
    expect(compareEnvVersions('1.1.1', '1.1.1')).toBe(0)
    expect(compareEnvVersions('65.9', '65.11')).toBe(-1)
  })

  it('未声明最低版本或版本未知时不构成阻塞', () => {
    expect(meetsMinimumEnvVersion(null, null)).toBe(true)
    expect(meetsMinimumEnvVersion('1.0', null)).toBe(true)
    expect(meetsMinimumEnvVersion(null, '2.0')).toBe(true)
    expect(meetsMinimumEnvVersion('1.0', '2.0')).toBe(false)
  })
})

describe('镜像与 Release 解析', () => {
  it('拼镜像前缀时只补一个斜杠', () => {
    expect(applyMirrorPrefix('https://a/b.exe', '')).toBe('https://a/b.exe')
    expect(applyMirrorPrefix('https://a/b.exe', 'https://mirror/')).toBe('https://mirror/https://a/b.exe')
    expect(applyMirrorPrefix('https://a/b.exe', 'https://mirror')).toBe('https://mirror/https://a/b.exe')
  })

  it('跳过 draft，按资产正则取第一个匹配', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify([
          { tag_name: 'draft', draft: true, assets: [] },
          {
            tag_name: 'v1.2.3',
            assets: [
              { name: 'readme.txt', browser_download_url: 'https://x/readme.txt' },
              { name: 'tool.zip', browser_download_url: 'https://x/tool.zip' },
            ],
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )
    const asset = await resolveGithubAsset({
      repo: 'demo/tool',
      assetPattern: /^tool\.zip$/,
      fetchImpl,
    })
    expect(asset).toMatchObject({ url: 'https://x/tool.zip', tag: 'v1.2.3' })
  })

  it('找不到资产时报可读错误', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify([{ tag_name: 'v1', assets: [] }]), { status: 200 }),
    )
    await expect(
      resolveGithubAsset({ repo: 'demo/tool', assetPattern: /tool\.zip$/, fetchImpl }),
    ).rejects.toThrow(/没有匹配/)
  })

  it('按资产地址识别 zip / 7z，未知扩展名回退 zip', () => {
    expect(archiveExtension('https://x/ImageMagick-7.1.2-36-portable-Q16-x64.7z')).toBe('.7z')
    expect(archiveExtension('https://x/es.zip?raw=1')).toBe('.zip')
    expect(archiveExtension('https://x/download')).toBe('.zip')
  })

  it('下载直链：资产名固定时走 latest/download，不消耗 API', async () => {
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 500 }))
    const asset = await resolveGithubDirectUrl({
      repo: 'demo/tool',
      assetName: 'tool-full.exe',
      fetchImpl,
    })
    expect(asset.url).toBe('https://github.com/demo/tool/releases/latest/download/tool-full.exe')
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('API 限流时退到 releases/latest 的 302 跳转取 tag', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('api.github.com')) {
        return new Response('rate limited', { status: 403 })
      }
      if (url.endsWith('/releases/latest')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://github.com/demo/tool/releases/tag/v2.0.0' },
        })
      }
      return new Response('unexpected', { status: 500 })
    })
    const asset = await resolveGithubDirectUrl({
      repo: 'demo/tool',
      assetName: tag => `tool-${tag}.7z`,
      fetchImpl,
    })
    expect(asset.tag).toBe('v2.0.0')
    expect(asset.url).toBe('https://github.com/demo/tool/releases/download/v2.0.0/tool-v2.0.0.7z')
  })

  it('API 与跳转都拿不到 tag 时报可读错误', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('api.github.com')) return new Response('denied', { status: 403 })
      return new Response('not found', { status: 404 })
    })
    await expect(
      resolveGithubDirectUrl({ repo: 'demo/tool', assetName: tag => `x-${tag}.zip`, fetchImpl }),
    ).rejects.toThrow(/无法确定 demo\/tool 的最新版本/)
  })
})

describe('托管下载落位', () => {
  it('单文件直下：校验 PE 头后落位到目标目录', async () => {    const root = await makeTempDir('lf-env-install-')
    const target = path.join(root, 'zpaqfranz')
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array(peBuffer()), { status: 200 }))
    const outcome = await installFromSpec({
      spec: {
        source: { kind: 'direct-exe', url: 'https://example.com/zpaqfranz.exe' },
        exePattern: /zpaqfranz\.exe$/i,
        exeName: 'zpaqfranz.exe',
        singleFile: true,
      },
      targetDir: target,
      mirrorPrefix: '',
      fetchImpl,
    })
    expect(outcome.binaryPath).toBe(path.join(target, 'zpaqfranz.exe'))
    const stat = await fs.stat(outcome.binaryPath)
    expect(stat.size).toBeGreaterThan(1024)
  })

  it.skipIf(process.platform !== 'win32')('zip 包解压后剥掉顶层目录落位，并清掉暂存目录', async () => {
    const root = await makeTempDir('lf-env-zip-')
    // ZipFile.CreateFromDirectory 会把 buildDir 的内容按相对路径写进包，
    // 于是包内顶层是 ImageMagick-portable/，正好覆盖「剥掉唯一顶层目录」。
    const buildDir = path.join(root, 'build')
    const packageDir = path.join(buildDir, 'ImageMagick-portable')
    await fs.mkdir(packageDir, { recursive: true })
    await fs.writeFile(path.join(packageDir, 'magick.exe'), peBuffer())
    await fs.writeFile(path.join(packageDir, 'CORE_RL_MagickCore.dll'), 'dll')

    const zipPath = path.join(root, 'pkg.zip')
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${buildDir}', '${zipPath}')`,
      ],
      { timeout: 30_000, windowsHide: true },
    )
    const zipBytes = await fs.readFile(zipPath)
    expect(zipBytes.length).toBeGreaterThan(100)
    const targetDir = path.join(root, 'tools', 'imagemagick')

    const outcome = await installFromSpec({
      spec: {
        source: { kind: 'direct-zip', url: 'https://example.com/portable.zip' },
        exePattern: /^magick\.exe$/i,
        exeName: 'magick.exe',
      },
      targetDir,
      mirrorPrefix: '',
      fetchImpl: async () => new Response(new Uint8Array(zipBytes), { status: 200 }),
    })

    // 顶层目录被剥掉，exe 与同目录 dll 一起落在 targetDir 根下。
    expect(outcome.binaryPath).toBe(path.join(targetDir, 'magick.exe'))
    expect(await fs.readFile(path.join(targetDir, 'CORE_RL_MagickCore.dll'), 'utf8')).toBe('dll')
    const leftovers = await fs.readdir(path.join(root, 'tools'))
    expect(leftovers.some(name => name.startsWith('.staging-'))).toBe(false)
  })

  it('7z 解码器：托管目录已有 7zr.exe 时直接复用，不重复下载', async () => {
    const root = await makeTempDir('lf-env-7z-')
    const decoderDir = path.join(root, 'decoders')
    await fs.mkdir(decoderDir, { recursive: true })
    const managed = path.join(decoderDir, '7zr.exe')
    await fs.writeFile(managed, peBuffer())
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 500 }))

    const found = await resolve7zBinary({ decoderDir, fetchImpl, installedCandidates: [] })
    expect(found).toBe(managed)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('7z 解码器：下载到 HTML 时返回 null 并清掉半成品', async () => {
    const root = await makeTempDir('lf-env-7z-')
    const decoderDir = path.join(root, 'decoders')
    const fetchImpl = vi.fn(
      async () => new Response('<html>not found</html>', { status: 200 }),
    )

    const found = await resolve7zBinary({ decoderDir, fetchImpl, installedCandidates: [] })
    expect(found).toBeNull()
    const leftovers = await fs.readdir(decoderDir).catch(() => [] as string[])
    expect(leftovers).not.toContain('7zr.exe')
  })

  it('下载到 HTML 错误页时拒绝落位', async () => {
    const root = await makeTempDir('lf-env-install-')
    const fetchImpl = vi.fn(async () => new Response('<html>not found</html>', { status: 200 }))
    await expect(
      installFromSpec({
        spec: {
          source: { kind: 'direct-exe', url: 'https://example.com/x.exe' },
          exePattern: /x\.exe$/i,
          exeName: 'x.exe',
          singleFile: true,
        },
        targetDir: path.join(root, 'x'),
        mirrorPrefix: '',
        fetchImpl,
      }),
    ).rejects.toThrow(/不是有效的 Windows 可执行程序/)
  })
})

describe('状态聚合', () => {
  it('优先采用拥有该软件的插件给出的状态，并判定最低版本', async () => {
    const root = await makeTempDir('lf-env-scan-')
    const { service } = createService({
      root,
      handlers: {
        'archive.tool.status': async () => ({
          installed: true,
          version: '65.10',
          binaryPath: 'C:\\Tools\\zpaqfranz.exe',
          source: 'managed',
          supportsChunkBackup: false,
        }),
      },
    })

    const scan = await service.scan({ items: ['zpaqfranz'] })
    const item = scan.items[0]
    expect(item).toBeDefined()
    expect(item!.installed).toBe(true)
    expect(item!.version).toBe('65.10')
    expect(item!.binaryPath).toBe('C:\\Tools\\zpaqfranz.exe')
    expect(item!.source).toBe('action')
    expect(item!.state).toBe('outdated')
    expect(item!.minimumVersion).toBe('65.11')
  })

  it('插件状态动作缺席时退回路径探测，缺失项标记为 missing', async () => {
    const root = await makeTempDir('lf-env-scan-')
    const { service } = createService({ root })
    const status = await service.scanItem('zpaqfranz', true)
    expect(status.installed).toBe(false)
    expect(status.state).toBe('missing')
    expect(status.source).toBe('missing')
    expect(status.detail).toContain('zpaqfranz.exe')
  })

  it('Eagle 探测会把 Web API 未响应的原因写进详情', async () => {
    const root = await makeTempDir('lf-env-scan-')
    const eagle = { ping: vi.fn(async () => false) } as unknown as FolioEagleService
    const { service } = createService({ root, eagle })
    const status = await service.scanItem('eagle', true)
    expect(status.category).toBe('material')
    expect(status.detail).toContain('Web API')
  })
})

describe('自定义检测项', () => {
  it('新增、更新、删除并探测真实可执行文件版本', async () => {
    const root = await makeTempDir('lf-env-custom-')
    const { service } = createService({ root })

    const items = await service.upsertCustom({
      name: '当前 Node',
      command: process.execPath,
      versionArgs: ['--version'],
      minimumVersion: '10.0',
    })
    expect(items).toHaveLength(1)
    const record = items[0]!
    expect(record.id.startsWith('custom-')).toBe(true)

    const scan = await service.scan({ refresh: true })
    const custom = scan.items.find(item => item.id === record.id)
    expect(custom?.installed).toBe(true)
    expect(custom?.state).toBe('ok')

    const updated = await service.upsertCustom({ id: record.id, name: 'Node 运行时', command: process.execPath })
    expect(updated[0]?.name).toBe('Node 运行时')

    const removed = await service.removeCustom(record.id)
    expect(removed).toHaveLength(0)
  })

  it('拒绝非法官网地址与空命令', async () => {
    const root = await makeTempDir('lf-env-custom-')
    const { service } = createService({ root })
    await expect(
      service.upsertCustom({ name: 'x', command: 'x.exe', homepage: 'javascript:alert(1)' }),
    ).rejects.toThrow(/http\(s\)/)
    await expect(service.upsertCustom({ name: 'x', command: '   ' })).rejects.toThrow(/不能为空/)
  })
})

describe('依赖软件配置', () => {
  it('把字段转发给拥有该软件的插件，并回读新状态', async () => {
    const root = await makeTempDir('lf-env-config-')
    const calls: Array<Record<string, unknown>> = []
    const { service } = createService({
      root,
      handlers: {
        'materials.status': async () => ({
          cliFound: true,
          cliVersion: 'vectorcraft-cli 0.24.1',
          cliPath: 'C:\\VC\\cli.exe',
          appFound: true,
          appPath: 'C:\\VC\\app.exe',
          settings: { cliPath: '', appPath: '' },
        }),
        'materials.settings.update': async input => {
          calls.push(input as Record<string, unknown>)
          return { settings: input, status: {} }
        },
      },
    })

    const scan = await service.scan({ items: ['vectorcraft'] })
    const item = scan.items[0]!
    expect(item.config?.actionId).toBe('materials.settings.update')
    expect(item.config?.fields.map(field => field.id)).toEqual(['cliPath', 'appPath'])

    await service.configure('vectorcraft', {
      cliPath: 'C:\\Custom\\vectorcraft-cli.exe',
      appPath: '   ',
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({ cliPath: 'C:\\Custom\\vectorcraft-cli.exe', appPath: '' })
  })

  it('Eagle 的 API 地址由 eagle.settings 动作读取并写回', async () => {
    const root = await makeTempDir('lf-env-config-')
    const calls: Array<Record<string, unknown>> = []
    const { service } = createService({
      root,
      handlers: {
        'eagle.settings.get': async () => ({
          settings: { baseUrl: '' },
          defaultBaseUrl: 'http://127.0.0.1:41595',
        }),
        'eagle.settings.update': async input => {
          calls.push(input as Record<string, unknown>)
          return { settings: input, effectiveBaseUrl: 'http://127.0.0.1:50000' }
        },
      },
    })

    const status = await service.scanItem('eagle', true)
    expect(status.config?.actionId).toBe('eagle.settings.update')
    expect(status.config?.fields[0]?.id).toBe('baseUrl')
    expect(status.config?.fields[0]?.placeholder).toBe('http://127.0.0.1:41595')

    await service.configure('eagle', { baseUrl: 'http://127.0.0.1:50000' })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({ baseUrl: 'http://127.0.0.1:50000' })
  })

  it('QuickLook 没有配置动作时面板不显示配置项', async () => {
    const root = await makeTempDir('lf-env-config-')
    const { service } = createService({ root })
    const status = await service.scanItem('quicklook', true)
    expect(status.config).toBeNull()
  })

  it('没有配置项或配置动作不可用时给出明确错误', async () => {
    const root = await makeTempDir('lf-env-config-')
    const { service } = createService({ root })
    await expect(service.configure('quicklook', {})).rejects.toThrow(
      /没有可在依赖面板中修改的配置/,
    )

    const { service: service2 } = createService({
      root,
      handlers: {
        'materials.status': async () => ({
          cliFound: true,
          cliVersion: 'vectorcraft-cli 1.0',
          cliPath: null,
          appFound: false,
          appPath: null,
          settings: {},
        }),
      },
    })
    await expect(service2.configure('vectorcraft', { cliPath: 'x' })).rejects.toThrow(/不可用/)
  })
})

describe('候选路径与版本门槛', () => {
  it('候选去重不区分大小写，包管理器目录按约定拼接', () => {
    expect(dedupePaths(['C:\\A\\x.exe', 'c:\\a\\X.EXE', 'C:\\B\\y.exe'])).toEqual([
      'C:\\A\\x.exe',
      'C:\\B\\y.exe',
    ])
    const candidates = packageManagerCandidates(
      { USERPROFILE: 'C:\\Users\\u', ProgramData: 'C:\\ProgramData' },
      ['ffmpeg.exe'],
    )
    expect(candidates).toContain('C:\\Users\\u\\scoop\\shims\\ffmpeg.exe')
    expect(candidates).toContain('C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe')
  })

  it('托管副本不满足最低版本时继续找系统安装', async () => {
    const probe = await probeBinary({
      managedCandidates: [path.join(os.tmpdir(), 'lf-missing-managed-es.exe')],
      commonCandidates: [process.execPath],
      command: 'lf-definitely-missing-command-xyz',
      versionArgs: ['--version'],
      parseVersion: raw => /v(\d+\.\d+\.\d+)/.exec(raw)?.[1] ?? null,
      timeoutMs: 5_000,
      minimumVersion: '1.0.0',
    })
    expect(probe.installed).toBe(true)
    expect(probe.source).toBe('system')
    expect(probe.binaryPath).toBe(process.execPath)
    expect(probe.version).not.toBeNull()
  })

  it('所有候选都低于最低版本时仍报告命中，由上层标成版本过低', async () => {
    const probe = await probeBinary({
      commonCandidates: [process.execPath],
      command: 'lf-definitely-missing-command-xyz',
      versionArgs: ['--version'],
      parseVersion: raw => /v(\d+\.\d+\.\d+)/.exec(raw)?.[1] ?? null,
      timeoutMs: 5_000,
      minimumVersion: '9999.0.0',
    })
    expect(probe.installed).toBe(true)
    expect(probe.version).not.toBeNull()
  })

  it('es.exe 改为从 voidtools/ES 发布下载，不再用停在 1.1.0.18 的 es.zip', () => {
    const item = findBuiltinItem('everything-es')
    expect(item?.download?.source).toMatchObject({ kind: 'github-direct', repo: 'voidtools/ES' })
    const source = item?.download?.source
    if (source?.kind !== 'github-direct') throw new Error('unexpected download source')
    const assetName = source.assetName
    const resolved = typeof assetName === 'function' ? assetName('1.1.1.40') : assetName
    expect(resolved).toBe('ES-1.1.1.40.x64.zip')
  })
})

describe('安装入口', () => {
  it('可引导项返回官方下载页说明，不创建任务', async () => {
    const root = await makeTempDir('lf-env-install-')
    const { service } = createService({ root })
    const result = await service.install('eagle')
    expect(result.kind).toBe('manual')
    expect(result.task).toBeNull()
    expect(result.message).toContain('Eagle')
  })

  it('zpaqfranz 由依赖管理插件自己下载，不委托归档插件', async () => {
    const root = await makeTempDir('lf-env-install-')
    const { service } = createService({ root })
    const result = await service.install('zpaqfranz')
    expect(result.kind).toBe('managed-download')
    expect(result.task).not.toBeNull()
    expect(result.message).toContain('zpaqfranz')
  })

  it('未知项与未知检测项给出明确错误', async () => {
    const root = await makeTempDir('lf-env-install-')
    const { service } = createService({ root })
    await expect(service.install('nope')).rejects.toThrow(/未知的检测项/)
    await expect(service.scanItem('nope')).rejects.toThrow(/未知的检测项/)
  })
})

describe('上层插件反转注册（registerItem）', () => {
  it('优先读取动态注册的状态与配置回调，注销后自动回退/移除', async () => {
    const root = await makeTempDir('lf-env-register-')
    const { service } = createService({ root })
    let configuredPort = '8080'

    const disposeCustomTool = service.registerItem?.({
      id: 'demo-tool',
      name: 'Demo Tool',
      category: 'system',
      description: '动态注册的外部工具',
      homepage: null,
      command: 'demo-tool.exe',
      versionArgs: ['--version'],
      minimumVersion: '1.0',
      requirements: [{ pluginId: '@folio/demo-plugin', label: '示例能力' }],
      installKind: 'manual',
      installLabel: '手动安装',
      canImportLocal: false,
      readStatus: async () => ({
        installed: true,
        version: '2.1.0',
        binaryPath: 'C:\\Tools\\demo-tool.exe',
        detail: `插件主动上报：端口 ${configuredPort}`,
        config: {
          actionId: 'demo.configure',
          fields: [
            {
              id: 'port',
              label: '端口',
              actionField: 'port',
              value: configuredPort,
              placeholder: '8080',
              kind: 'text',
            },
          ],
        },
      }),
      configure: async values => {
        if (typeof values.port === 'string') configuredPort = values.port
      },
    })
    expect(typeof disposeCustomTool).toBe('function')

    const first = await service.scanItem('demo-tool', true)
    expect(first.installed).toBe(true)
    expect(first.state).toBe('ok')
    expect(first.detail).toContain('端口 8080')

    const afterConfig = await service.configure('demo-tool', { port: '9090' })
    expect(afterConfig.detail).toContain('端口 9090')

    disposeCustomTool!()
    await expect(service.scanItem('demo-tool', true)).rejects.toThrow(/未知的检测项/)
  })
})
