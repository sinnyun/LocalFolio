import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  FolioError,
  meetsMinimumEnvVersion,
  summarizeEnvScan,
  type EnvCheckSettings,
  type EnvCustomItem,
  type EnvCustomItemInput,
  type EnvInstallResult,
  type EnvImportResult,
  type EnvItemStatus,
  type EnvScanResult,
  type EnvToolRegistration,
  type FolioEnvCheckService,
  type FolioEagleService,
  type FolioNativeService,
  type FolioRuntimeService,
  type FolioTasksService,
  type PluginStorageNamespace,
} from '@folio/base-contract'
import { builtinEnvItems, findBuiltinItem } from './catalog.js'
import { installFromSpec, importBinary, type FetchLike } from './download.js'
import { firstVersionNumber, probeBinary, probeVersion } from './probe.js'
import {
  EnvCheckSettingsDefaults,
  EnvCheckSettingsSchema,
  EnvCustomItemSchema,
  EnvCustomItemsFileSchema,
  type AggregatedProbe,
  type BuiltinEnvItem,
  type EnvCustomItemRecord,
} from './types.js'

const execFileAsync = promisify(execFile)

/** 扫描结果缓存时窗：面板重开时先用缓存渲染，避免每次闪一遍「扫描中」。 */
const SCAN_CACHE_MS = 8_000
/** 安装任务落在独立 scope 里，任务监控面板按它过滤。 */
export const ENV_CHECK_TASK_SCOPE = 'envcheck'

export interface EnvCheckServiceDeps {
  readonly runtime: FolioRuntimeService
  readonly storage: PluginStorageNamespace
  readonly tasks: FolioTasksService
  readonly native: FolioNativeService
  readonly eagle?: FolioEagleService | null
  readonly fetchImpl?: FetchLike
  readonly now?: () => number
}

export interface ManagedEnvCheckService extends FolioEnvCheckService {
  dispose(): void
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 给依赖插件的动作加一层上限，别让某一次卡住的探测拖住整张面板。 */
async function withTimeout<T>(task: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      task,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} 超过 ${timeoutMs}ms 未返回`)), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function dedupeCandidates(candidates: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const candidate of candidates) {
    const key = candidate.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(candidate)
  }
  return out
}

function isHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** 用系统默认浏览器打开一个受控 URL；native.openPath 只接受真实路径，不能拿来开链接。 */
async function openExternalUrl(url: string): Promise<void> {
  if (!isHttpUrl(url)) {
    throw new FolioError('env_invalid_url', `不是合法的 http(s) 地址：${url}`, 400)
  }
  if (process.platform === 'win32') {
    const escaped = url.replace(/'/g, "''")
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath '${escaped}'`],
      { timeout: 10_000, windowsHide: true },
    )
    return
  }
  await execFileAsync(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], {
    timeout: 10_000,
  })
}

export function createEnvCheckService(deps: EnvCheckServiceDeps): ManagedEnvCheckService {
  const { runtime, storage, tasks, native } = deps
  const now = deps.now ?? (() => Date.now())

  const settingsStore = storage.jsonStore<EnvCheckSettings>(
    'env-check-settings.json',
    EnvCheckSettingsSchema,
    () => ({ ...EnvCheckSettingsDefaults }),
  )
  const customStore = storage.jsonStore<{ items: EnvCustomItemRecord[] }>(
    'env-check-custom.json',
    EnvCustomItemsFileSchema,
    () => ({ items: [] }),
  )

  let cache: { readonly at: number; readonly items: readonly EnvItemStatus[] } | null = null
  let inflightScan: Promise<EnvScanResult> | null = null
  const registeredItems = new Map<string, EnvToolRegistration>()

  interface EffectiveEnvItem extends BuiltinEnvItem {
    readonly registered?: EnvToolRegistration
  }

  const mergeWithRegistration = (
    reg: EnvToolRegistration,
    fallback?: BuiltinEnvItem | null,
  ): EffectiveEnvItem => ({
    id: reg.id,
    name: reg.name,
    category: reg.category,
    description: reg.description,
    homepage: reg.homepage,
    command: reg.command,
    versionArgs: reg.versionArgs,
    parseVersion: reg.parseVersion ?? fallback?.parseVersion ?? firstVersionNumber,
    minimumVersion: reg.minimumVersion,
    requirements: reg.requirements,
    candidates: reg.candidates ?? fallback?.candidates ?? (() => []),
    installKind: reg.installKind,
    installLabel: reg.installLabel,
    canImportLocal: reg.canImportLocal,
    optional: reg.optional,
    download: fallback?.download,
    aggregate: fallback?.aggregate,
    configFrom: fallback?.configFrom,
    applyPath: fallback?.applyPath,
    probeLocalApi: fallback?.probeLocalApi,
    registered: reg,
  })

  const resolveEffectiveItem = (id: string): EffectiveEnvItem | null => {
    const reg = registeredItems.get(id)
    const fallback = findBuiltinItem(id)
    if (reg) return mergeWithRegistration(reg, fallback)
    return fallback
  }

  const listEffectiveItems = (
    onlyIds?: readonly string[],
    showOptional = true,
  ): readonly EffectiveEnvItem[] => {
    const merged = new Map<string, EffectiveEnvItem>()
    for (const fallback of builtinEnvItems()) {
      const reg = registeredItems.get(fallback.id)
      merged.set(fallback.id, reg ? mergeWithRegistration(reg, fallback) : fallback)
    }
    for (const reg of registeredItems.values()) {
      if (!merged.has(reg.id)) {
        merged.set(reg.id, mergeWithRegistration(reg, null))
      }
    }
    const all = Array.from(merged.values())
    if (!onlyIds) return showOptional ? all : all.filter(item => !item.optional)
    return all.filter(item => onlyIds.includes(item.id))
  }

  const toolsRoot = (id: string): string => storage.dataPath('tools', id)

  const managedCandidates = (item: BuiltinEnvItem): readonly string[] => {
    const exeName = item.download?.exeName ?? item.command
    const root = toolsRoot(item.id)
    return dedupeCandidates([path.join(root, exeName), path.join(root, 'bin', exeName)])
  }

  const buildStatus = (
    item: BuiltinEnvItem,
    probe: {
      readonly installed: boolean
      readonly version: string | null
      readonly binaryPath: string | null
      readonly source: EnvItemStatus['source']
      readonly detail: string
      readonly config: EnvItemStatus['config']
    },
    startedAt: number,
  ): EnvItemStatus => {
    const versionOk = meetsMinimumEnvVersion(probe.version, item.minimumVersion)
    let state: EnvItemStatus['state']
    if (!probe.installed) state = 'missing'
    else if (item.minimumVersion && !probe.version) state = 'unknown'
    else if (!versionOk) state = 'outdated'
    else state = 'ok'
    return {
      id: item.id,
      name: item.name,
      category: item.category,
      description: item.description,
      state,
      installed: probe.installed,
      version: probe.version,
      minimumVersion: item.minimumVersion,
      versionOk,
      binaryPath: probe.binaryPath,
      source: probe.source,
      detail: probe.detail,
      requirements: item.requirements,
      installKind: item.installKind,
      installLabel: item.installLabel,
      canAutoInstall: item.installKind === 'managed-download',
      canImportLocal: item.canImportLocal && item.installKind === 'managed-download',
      homepage: item.homepage,
      custom: false,
      config: probe.config,
      durationMs: Math.max(0, now() - startedAt),
    }
  }

  /** 问拥有该软件的插件要状态；优先走注册回调，其次兼容动作表，均缺席时退回路径探测。 */
  const readAggregate = async (
    item: EffectiveEnvItem,
    timeoutMs: number,
  ): Promise<{ readonly probe: AggregatedProbe; readonly failure: string | null } | null> => {
    if (item.registered?.readStatus) {
      try {
        const probed = await withTimeout(
          item.registered.readStatus(),
          timeoutMs,
          `${item.id}.readStatus`,
        )
        if (!probed) return null
        return { probe: probed, failure: null }
      } catch (error) {
        return {
          probe: { installed: false, version: null, binaryPath: null, detail: '' },
          failure: errorMessage(error),
        }
      }
    }
    if (!item.aggregate) return null
    if (!runtime.getAction(item.aggregate.actionId)) return null
    try {
      const data = await withTimeout(
        runtime.executeAction<unknown>(item.aggregate.actionId, {}, { source: 'internal' }),
        timeoutMs,
        item.aggregate.actionId,
      )
      const probed = item.aggregate.read(data)
      if (!probed) return null
      return { probe: probed, failure: null }
    } catch (error) {
      return { probe: { installed: false, version: null, binaryPath: null, detail: '' }, failure: errorMessage(error) }
    }
  }

  const readConfigFrom = async (
    item: EffectiveEnvItem,
    timeoutMs: number,
  ): Promise<EnvItemStatus['config']> => {
    if (item.registered?.readConfig) {
      try {
        return await withTimeout(item.registered.readConfig(), timeoutMs, `${item.id}.readConfig`)
      } catch {
        return null
      }
    }
    const spec = item.configFrom
    if (!spec) return null
    if (!runtime.getAction(spec.actionId)) return null
    try {
      const data = await withTimeout(
        runtime.executeAction<unknown>(spec.actionId, {}, { source: 'internal' }),
        timeoutMs,
        spec.actionId,
      )
      return spec.read(data)
    } catch {
      return null
    }
  }

  const probeBuiltin = async (item: EffectiveEnvItem, settings: EnvCheckSettings): Promise<EnvItemStatus> => {
    const startedAt = now()
    const timeoutMs = settings.probeTimeoutMs

    const aggregate = await readAggregate(item, timeoutMs)
    const config = aggregate?.probe.config ?? (await readConfigFrom(item, timeoutMs))
    let apiDetail: string | null = null
    let apiAvailable = false
    if (item.registered?.probeApi) {
      try {
        const apiProbe = await withTimeout(
          item.registered.probeApi(),
          timeoutMs,
          `${item.id}.probeApi`,
        )
        if (apiProbe) {
          apiAvailable = apiProbe.available
          apiDetail = apiProbe.detail
        }
      } catch (error) {
        apiDetail = `${item.name} API 探测失败：${errorMessage(error)}`
      }
    } else if (item.probeLocalApi === 'eagle' && deps.eagle) {
      try {
        apiAvailable = await withTimeout(deps.eagle.ping(), timeoutMs, 'Eagle Web API ping')
        apiDetail = apiAvailable
          ? 'Eagle Web API 可访问（127.0.0.1:41595）'
          : 'Eagle Web API 未响应，请在 Eagle 设置中开启「开发者 API」'
      } catch (error) {
        apiDetail = `Eagle Web API 探测失败：${errorMessage(error)}`
      }
    }

    const binary = await probeBinary({
      managedCandidates: managedCandidates(item),
      commonCandidates: item.candidates(process.env),
      command: item.command,
      versionArgs: item.versionArgs,
      parseVersion: item.parseVersion,
      timeoutMs,
      // 托管副本低于最低版本时继续找系统安装，避免旧副本挡住系统里的新版。
      minimumVersion: item.minimumVersion,
    })

    const aggregateInstalled = aggregate?.probe.installed === true
    const installed = aggregateInstalled || apiAvailable || binary.installed
    const version = aggregate?.probe.version ?? binary.version
    const binaryPath = aggregate?.probe.binaryPath ?? binary.binaryPath

    const details: string[] = []
    if (aggregate?.failure) details.push(`依赖插件状态动作失败：${aggregate.failure}`)
    if (aggregate?.probe.detail) details.push(aggregate.probe.detail)
    if (apiDetail) details.push(apiDetail)
    if (binary.installed) details.push(binary.detail)
    if (details.length === 0) details.push(binary.detail)

    let source: EnvItemStatus['source'] = 'missing'
    if (aggregate?.probe.installed) source = 'action'
    else if (binary.installed) source = binary.source

    return buildStatus(
      item,
      {
        installed,
        version,
        binaryPath,
        source,
        detail: details.join('；'),
        config,
      },
      startedAt,
    )
  }

  const readCustomItems = async (): Promise<readonly EnvCustomItemRecord[]> =>
    (await customStore.read()).items

  const probeCustom = async (
    record: EnvCustomItemRecord,
    settings: EnvCheckSettings,
  ): Promise<EnvItemStatus> => {
    const startedAt = now()
    const command = record.command.trim()
    const isPath = !path.win32.isAbsolute(command) ? false : true
    const binary = await probeBinary({
      configuredPath: isPath ? command : null,
      managedCandidates: [],
      commonCandidates: [],
      command,
      versionArgs: record.versionArgs,
      parseVersion: firstVersionNumber,
      timeoutMs: settings.probeTimeoutMs,
    })
    const versionOk = meetsMinimumEnvVersion(binary.version, record.minimumVersion)
    const state: EnvItemStatus['state'] = !binary.installed
      ? 'missing'
      : record.minimumVersion && !binary.version
        ? 'unknown'
        : versionOk
          ? 'ok'
          : 'outdated'
    return {
      id: record.id,
      name: record.name,
      category: 'custom',
      description: '自定义检测项',
      state,
      installed: binary.installed,
      version: binary.version,
      minimumVersion: record.minimumVersion,
      versionOk,
      binaryPath: binary.binaryPath,
      source: binary.source,
      detail: binary.detail,
      requirements: [],
      installKind: 'none',
      installLabel: '自定义项',
      canAutoInstall: false,
      canImportLocal: false,
      homepage: record.homepage,
      custom: true,
      config: null,
      durationMs: Math.max(0, now() - startedAt),
    }
  }

  const scanAll = async (options: {
    readonly refresh?: boolean
    readonly items?: readonly string[]
  }): Promise<EnvScanResult> => {
    const settings = await settingsStore.read()
    const customs = await readCustomItems()
    const builtins = listEffectiveItems(options.items, settings.showOptional)
    const wantedCustoms = options.items
      ? customs.filter(item => options.items!.includes(item.id))
      : customs

    const results = await Promise.all([
      ...builtins.map(item => probeBuiltin(item, settings).catch(error => errorStatus(item, error, now()))),
      ...wantedCustoms.map(record => probeCustom(record, settings).catch(error => customErrorStatus(record, error, now()))),
    ])

    const items = results.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    cache = { at: now(), items }
    return {
      scannedAt: cache.at,
      platform: process.platform,
      items,
      summary: summarizeEnvScan(items),
      settings,
    }
  }

  const scanItem = async (id: string, refresh = false): Promise<EnvItemStatus> => {
    if (!refresh && cache && now() - cache.at < SCAN_CACHE_MS) {
      const hit = cache.items.find(item => item.id === id)
      if (hit) return hit
    }
    const settings = await settingsStore.read()
    const builtin = resolveEffectiveItem(id)
    if (builtin) return probeBuiltin(builtin, settings)
    const record = (await readCustomItems()).find(item => item.id === id)
    if (!record) throw new FolioError('env_item_not_found', `未知的检测项：${id}`, 404)
    return probeCustom(record, settings)
  }

  /** 只对托管项写回依赖方配置；优先走注册回调，动作缺席时明确告诉调用方「已落位但未自动接入」。 */
  const applyBinaryToDependents = async (
    item: EffectiveEnvItem,
    binaryPath: string,
  ): Promise<string | null> => {
    if (item.registered?.applyBinaryPath) {
      try {
        return await item.registered.applyBinaryPath(binaryPath)
      } catch (error) {
        return `已落位，但写回 ${item.name} 配置失败：${errorMessage(error)}`
      }
    }
    if (!item.applyPath) return null
    if (!runtime.getAction(item.applyPath.actionId)) {
      return `${item.name} 已落位，但 ${item.applyPath.actionId} 不可用（依赖插件未启用），需要手动在对应插件里配置路径`
    }
    try {
      await runtime.executeAction(item.applyPath.actionId, item.applyPath.build(binaryPath), {
        source: 'internal',
      })
      return `已把路径写回 ${item.applyPath.actionId}`
    } catch (error) {
      return `已落位，但写回 ${item.applyPath.actionId} 失败：${errorMessage(error)}`
    }
  }

  /**
   * 落位后先确认版本达标，再写回依赖插件的配置。
   *
   * 「已经下载成功」与「可以启用」是两件事：官方 es.zip 停在 1.1.0.18 且不支持 `-json`，
   * 把它写进 `search.settings.esPath` 会让搜索通道看起来可用、实际查询失败。
   */
  const applyAfterVersionCheck = async (
    item: BuiltinEnvItem,
    binaryPath: string,
  ): Promise<string | null> => {
    if (!item.minimumVersion) return applyBinaryToDependents(item, binaryPath)
    const version = await probeVersion(binaryPath, {
      command: item.command,
      versionArgs: item.versionArgs,
      parseVersion: item.parseVersion,
      timeoutMs: 4_000,
    }).catch(() => null)
    if (meetsMinimumEnvVersion(version, item.minimumVersion)) {
      return applyBinaryToDependents(item, binaryPath)
    }
    return `已落位 ${version ?? '未知版本'}，低于最低版本 ${item.minimumVersion}，未写回依赖插件配置`
  }

  const service: ManagedEnvCheckService = {
    registerItem(spec) {
      registeredItems.set(spec.id, spec)
      cache = null
      runtime.events.emitInvalidate('envcheck')
      return () => {
        if (registeredItems.get(spec.id) === spec) {
          registeredItems.delete(spec.id)
          cache = null
          runtime.events.emitInvalidate('envcheck')
        }
      }
    },

    async scan(options = {}) {
      if (!options.refresh && cache && now() - cache.at < SCAN_CACHE_MS && !options.items) {
        return {
          scannedAt: cache.at,
          platform: process.platform,
          items: cache.items,
          summary: summarizeEnvScan(cache.items),
          settings: await settingsStore.read(),
        }
      }
      if (inflightScan) return inflightScan
      inflightScan = scanAll(options).finally(() => {
        inflightScan = null
      })
      return inflightScan
    },

    scanItem,

    async install(id) {
      const item = resolveEffectiveItem(id)
      if (!item) throw new FolioError('env_item_not_found', `未知的检测项：${id}`, 404)
      if (item.installKind !== 'managed-download' || !item.download) {
        return {
          itemId: id,
          kind: item.installKind,
          task: null,
          message:
            item.installKind === 'manual'
              ? `${item.name} 需要手动安装：${item.homepage ? '点击「打开官方下载页」按官方引导安装' : '请使用其官方安装包安装'}`
              : `${item.name} 没有可用的自动安装方式`,
        }
      }
      const settings = await settingsStore.read()

      const targetDir = toolsRoot(id)
      const handle = tasks.enqueue({
        scope: ENV_CHECK_TASK_SCOPE,
        queue: 'env-install',
        concurrency: 1,
        pausable: false,
        cancellable: true,
        title: `下载安装 ${item.name}`,
        meta: { mode: 'env-install', itemId: id },
        run: async helpers => {
          try {
            const outcome = await installFromSpec({
              spec: item.download!,
              targetDir,
              mirrorPrefix: settings.mirrorPrefix,
              fetchImpl: deps.fetchImpl,
              signal: helpers.signal,
              onProgress: progress => helpers.reportProgress(progress),
              // 7z 包（ImageMagick）需要 7-Zip 解码器；托管在本插件目录里，只下载一次。
              decoderDir: storage.dataPath('tools', '_decoders'),
            })
            const applied = await applyAfterVersionCheck(item, outcome.binaryPath)
            helpers.reportProgress({
              current: outcome.bytes,
              total: outcome.bytes,
              message: applied ? `${item.name} 安装完成，${applied}` : `${item.name} 安装完成`,
            })
            return { ...outcome, applied }
          } finally {
            // 无论成功失败都让面板重扫：失败的项也要立刻反映「仍未安装」，并让界面拿到失败原因。
            runtime.events.emitInvalidate('envcheck')
          }
        },
      })
      return {
        itemId: id,
        kind: 'managed-download',
        task: handle.snapshot(),
        message: `已开始下载 ${item.name}`,
      }
    },

    async importLocal(id, filePath) {
      const item = resolveEffectiveItem(id)
      if (!item) throw new FolioError('env_item_not_found', `未知的检测项：${id}`, 404)
      if (!item.canImportLocal || item.installKind !== 'managed-download') {
        throw new FolioError('env_import_unsupported', `${item.name} 不支持手动导入可执行文件`, 400)
      }
      let chosen = filePath?.trim() ?? ''
      if (!chosen) {
        const picked = await native.pickFiles({
          title: `选择 ${item.name} 可执行文件`,
          filter: '可执行程序 (*.exe)|*.exe|所有文件 (*.*)|*.*',
          multi: false,
        })
        if (picked.cancelled || picked.paths.length === 0) {
          return {
            itemId: id,
            cancelled: true,
            status: await scanItem(id, true),
          }
        }
        chosen = picked.paths[0]!
      }
      const exeName = item.download?.exeName ?? path.win32.basename(chosen)
      const binaryPath = await importBinary(chosen, toolsRoot(id), exeName)
      await applyBinaryToDependents(item, binaryPath)
      runtime.events.emitInvalidate('envcheck')
      return {
        itemId: id,
        cancelled: false,
        status: await scanItem(id, true),
      }
    },

    async configure(id, values) {
      const item = resolveEffectiveItem(id)
      if (!item) throw new FolioError('env_item_not_found', `未知的检测项：${id}`, 404)
      const current = await scanItem(id, true)
      if (!current.config) {
        throw new FolioError(
          'env_config_unsupported',
          `${item.name} 没有可在依赖面板中修改的配置`,
          400,
        )
      }
      const { actionId, fields } = current.config
      const payload: Record<string, string> = {}
      for (const field of fields) {
        const next = values[field.id]
        if (next === undefined) continue
        // 空串对依赖插件统一表示「清空 / 回到自动探测」。
        payload[field.actionField] = next.trim()
      }
      if (Object.keys(payload).length === 0) {
        throw new FolioError('env_config_empty', '没有要保存的配置项', 400)
      }
      if (item.registered?.configure) {
        await item.registered.configure(payload)
      } else {
        if (!runtime.getAction(actionId)) {
          throw new FolioError(
            'env_config_unavailable',
            `${item.name} 的配置动作 ${actionId} 不可用（依赖插件未启用）`,
            503,
          )
        }
        await runtime.executeAction(actionId, payload, { source: 'internal' })
      }
      cache = null
      runtime.events.emitInvalidate('envcheck')
      return scanItem(id, true)
    },

    async reveal(id) {
      const builtin = resolveEffectiveItem(id)
      if (builtin) {
        const managed = managedCandidates(builtin).find(candidate => candidate.length > 0)
        const status = await scanItem(id, true)
        if (status.binaryPath) return native.revealPath(status.binaryPath)
        await fsp.mkdir(toolsRoot(id), { recursive: true }).catch(() => {})
        return native.revealPath(managed ? path.dirname(managed) : toolsRoot(id))
      }
      const record = (await readCustomItems()).find(item => item.id === id)
      if (!record) throw new FolioError('env_item_not_found', `未知的检测项：${id}`, 404)
      const status = await scanItem(id, true)
      if (!status.binaryPath) {
        throw new FolioError('env_binary_missing', `${record.name} 尚未检测到可执行文件，无法定位`, 404)
      }
      return native.revealPath(status.binaryPath)
    },

    async openHomepage(id) {
      const builtin = resolveEffectiveItem(id)
      const homepage = builtin?.homepage ?? (await readCustomItems()).find(item => item.id === id)?.homepage ?? null
      if (!homepage) {
        throw new FolioError('env_homepage_missing', '该检测项没有登记官方下载页', 404)
      }
      await openExternalUrl(homepage)
      return { openedUrl: homepage }
    },

    listCustom: async () => readCustomItems(),

    async upsertCustom(input) {
      return upsertCustomItem(input)
    },

    async removeCustom(id) {
      const current = await customStore.read()
      const next = current.items.filter(item => item.id !== id)
      if (next.length === current.items.length) {
        throw new FolioError('env_item_not_found', `未知的自定义检测项：${id}`, 404)
      }
      await customStore.write({ items: next })
      cache = null
      runtime.events.emitInvalidate('envcheck')
      return next
    },

    getSettings: () => settingsStore.read(),

    async updateSettings(patch) {
      const next = await settingsStore.update(current => ({ ...current, ...patch }))
      cache = null
      runtime.events.emitInvalidate('envcheck')
      return next
    },

    dispose() {
      cache = null
      inflightScan = null
    },
  }

  const upsertCustomItem = async (
    input: EnvCustomItemInput,
  ): Promise<readonly EnvCustomItem[]> => {
    const name = input.name.trim()
    const command = input.command.trim()
    if (!name) throw new FolioError('env_invalid_input', '检测项名称不能为空', 400)
    if (!command) throw new FolioError('env_invalid_input', '命令或可执行文件路径不能为空', 400)
    const homepage = input.homepage?.trim() || null
    if (homepage && !isHttpUrl(homepage)) {
      throw new FolioError('env_invalid_input', '官网地址必须是 http(s) 链接', 400)
    }

    const current = await customStore.read()
    const existingIndex = input.id ? current.items.findIndex(item => item.id === input.id) : -1
    const previous = existingIndex >= 0 ? current.items[existingIndex] : null

    const record = EnvCustomItemSchema.parse({
      id: previous?.id ?? `custom-${crypto.randomUUID().slice(0, 8)}`,
      name,
      command,
      versionArgs: input.versionArgs ?? previous?.versionArgs ?? ['--version'],
      minimumVersion: input.minimumVersion ?? previous?.minimumVersion ?? null,
      homepage,
      createdAt: previous?.createdAt ?? now(),
    })

    const next =
      existingIndex >= 0
        ? current.items.map((item, index) => (index === existingIndex ? record : item))
        : [...current.items, record]
    await customStore.write({ items: next })
    cache = null
    runtime.events.emitInvalidate('envcheck')
    return next
  }

  return service
}

function errorStatus(item: BuiltinEnvItem, error: unknown, startedAt: number): EnvItemStatus {
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    description: item.description,
    state: 'error',
    installed: false,
    version: null,
    minimumVersion: item.minimumVersion,
    versionOk: false,
    binaryPath: null,
    source: 'missing',
    detail: `探测失败：${errorMessage(error)}`,
    requirements: item.requirements,
    installKind: item.installKind,
    installLabel: item.installLabel,
    canAutoInstall: item.installKind === 'managed-download',
    canImportLocal: item.canImportLocal && item.installKind === 'managed-download',
    homepage: item.homepage,
    custom: false,
    config: null,
    durationMs: Math.max(0, Date.now() - startedAt),
  }
}

function customErrorStatus(
  record: EnvCustomItemRecord,
  error: unknown,
  startedAt: number,
): EnvItemStatus {
  return {
    id: record.id,
    name: record.name,
    category: 'custom',
    description: '自定义检测项',
    state: 'error',
    installed: false,
    version: null,
    minimumVersion: record.minimumVersion,
    versionOk: false,
    binaryPath: null,
    source: 'missing',
    detail: `探测失败：${errorMessage(error)}`,
    requirements: [],
    installKind: 'none',
    installLabel: '自定义项',
    canAutoInstall: false,
    canImportLocal: false,
    homepage: record.homepage,
    custom: true,
    config: null,
    durationMs: Math.max(0, Date.now() - startedAt),
  }
}
