import type { Context } from '@deepseek-ai/cordis'
import {
  FolioError,
  defineAction,
  registerEnvCheckItems,
  type FolioEagleService,
  type FolioStorageService,
} from '@folio/base-contract'
import { z } from 'zod'
import {
  createEagleClient,
  DEFAULT_EAGLE_API_BASE,
  DEFAULT_EAGLE_PING_TIMEOUT_MS,
  DEFAULT_EAGLE_TIMEOUT_MS,
  safeDecodePercent,
  type FetchLike,
} from './client.js'
import {
  buildCleanLaunchEnv,
  extractItemIdFromDeepLink,
  isValidEagleItemId,
  normalizeDeepLinkOrItemId,
  openDeepLink,
  openDeepLinkUri,
  type CleanLaunchEnvResult,
  type OpenDeepLinkOptions,
} from './deeplink.js'
import {
  EAGLE_SETTINGS_DEFAULTS,
  EagleSettingsSchema,
  eagleEffectiveBaseUrl,
  isValidEagleBaseUrl,
  type EagleSettings,
} from './settings.js'

export interface CreateFolioEagleServiceOptions {
  readonly defaultBaseUrl?: string
  readonly defaultTimeoutMs?: number
  readonly fetchImpl?: FetchLike
  /** 每次未显式给出 baseUrl 时向宿主设置要一次；返回 undefined 表示用内置默认值。 */
  readonly resolveBaseUrl?: () => Promise<string | undefined>
  readonly openDeepLinkImpl?: (
    deepLink: string,
  ) => Promise<{ readonly strippedElectronRunAsNode?: boolean } | void>
}

export function createFolioEagleService(
  options: CreateFolioEagleServiceOptions = {},
): FolioEagleService {
  const client = createEagleClient({
    defaultBaseUrl: options.defaultBaseUrl,
    defaultTimeoutMs: options.defaultTimeoutMs,
    fetchImpl: options.fetchImpl,
  })

  const resolve = async (explicit?: string): Promise<string | undefined> => {
    const trimmed = explicit?.trim()
    if (trimmed) return trimmed
    return options.resolveBaseUrl ? await options.resolveBaseUrl() : undefined
  }

  return {
    requestJson: async (apiPath, reqOptions = {}) =>
      client.requestJson(apiPath, { ...reqOptions, baseUrl: await resolve(reqOptions.baseUrl) }),
    ping: async (baseUrl, timeoutMs, signal) =>
      client.ping(await resolve(baseUrl), timeoutMs, signal),
    getLibraryInfo: async (baseUrl, callOptions) =>
      client.getLibraryInfo(await resolve(baseUrl), callOptions),
    switchLibrary: async (libraryPath, baseUrl, callOptions) =>
      client.switchLibrary(libraryPath, await resolve(baseUrl), callOptions),
    getItem: async (itemId, baseUrl, callOptions) =>
      client.getItem(itemId, await resolve(baseUrl), callOptions),
    getFolder: async (folderId, baseUrl, callOptions) =>
      client.getFolder(folderId, await resolve(baseUrl), callOptions),
    getItemThumbnailPath: async (itemId, baseUrl, callOptions) =>
      client.getItemThumbnailPath(itemId, await resolve(baseUrl), callOptions),
    addItemFromPath: async (input, baseUrl, callOptions) =>
      client.addItemFromPath(input, await resolve(baseUrl), callOptions),
    listItems: async (query, baseUrl, callOptions) =>
      client.listItems(query, await resolve(baseUrl), callOptions),
    moveItemsToTrash: async (itemIds, baseUrl, callOptions) =>
      client.moveItemsToTrash(itemIds, await resolve(baseUrl), callOptions),
    openDeepLink: itemIdOrDeepLink =>
      openDeepLink(itemIdOrDeepLink, { openUrlImpl: options.openDeepLinkImpl }),
    extractItemIdFromDeepLink,
  }
}

export const name = 'bridge-eagle-host'
export const inject = ['folioRuntime', 'folioFs', 'folioStorage'] as const

export function apply(ctx: Context): void {
  ctx.effect(() => {
    const storage: FolioStorageService = ctx.folioStorage
    // Keep legacy storage namespace 'base-eagle-host' so upgraded users keep saved Eagle Web API settings.
    const settingsStore = storage
      .forPlugin('base-eagle-host')
      .jsonStore<EagleSettings>('eagle-settings.json', EagleSettingsSchema, () => ({
        ...EAGLE_SETTINGS_DEFAULTS,
      }))
    let cachedSettings: EagleSettings | null = null
    const getSettings = async (): Promise<EagleSettings> => {
      if (!cachedSettings) cachedSettings = await settingsStore.read()
      return cachedSettings
    }

    const service = createFolioEagleService({
      resolveBaseUrl: async () => {
        const settings = await getSettings()
        return settings.baseUrl.trim() || undefined
      },
    })

    const disposeService = ctx.provide('folioEagle', service)
    const disposeGet = ctx.folioRuntime.registerAction(
      defineAction({
        id: 'eagle.settings.get',
        title: '读取 Eagle Web API 地址设置',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => ({
          settings: await getSettings(),
          defaultBaseUrl: DEFAULT_EAGLE_API_BASE,
        }),
      }),
    )
    const disposeUpdate = ctx.folioRuntime.registerAction(
      defineAction({
        id: 'eagle.settings.update',
        title: '更新 Eagle Web API 地址',
        description: '空串表示回到内置默认地址 http://127.0.0.1:41595。',
        tier: 'modify',
        input: z.object({ baseUrl: z.string() }),
        run: async input => {
          if (!isValidEagleBaseUrl(input.baseUrl)) {
            throw new FolioError('invalid_eagle_base_url', 'Eagle API 地址必须是 http(s) 链接或留空', 400)
          }
          const next = await settingsStore.update(current => ({
            ...current,
            baseUrl: input.baseUrl.trim(),
          }))
          cachedSettings = next
          ctx.folioRuntime.events.emitInvalidate('eagle')
          return { settings: next, effectiveBaseUrl: eagleEffectiveBaseUrl(next) }
        },
      }),
    )

    return () => {
      disposeUpdate()
      disposeGet()
      disposeService()
    }
  }, 'bridge-eagle-host: provide folioEagle + configurable Web API base URL')

  registerEnvCheckItems(
    ctx,
    () => [
      {
        id: 'eagle',
        name: 'Eagle',
        category: 'material',
        description: '素材库。开启 Web API 后，画板工作区可解析 Eagle 条目、缩略图补全也依赖它。',
        homepage: 'https://cn.eagle.cool/',
        command: 'Eagle.exe',
        versionArgs: [],
        minimumVersion: null,
        requirements: [
          { pluginId: '@folio/bridge-eagle-host', label: 'Eagle Web API 通信' },
          { pluginId: '@folio/feature-thumbs-eagle-ui', label: 'Eagle 缩略图手动补全' },
        ],
        installKind: 'manual',
        installLabel: '打开官方下载页',
        canImportLocal: false,
        probeApi: async () => {
          const eagle = ctx.get('folioEagle')
          if (!eagle) return null
          const available = await eagle.ping()
          return {
            available,
            detail: available
              ? 'Eagle Web API 可访问（127.0.0.1:41595）'
              : 'Eagle Web API 未响应，请在 Eagle 设置中开启「开发者 API」',
          }
        },
        readConfig: async () => {
          const payload = await ctx.folioRuntime.executeAction<{
            settings?: { baseUrl?: string }
            defaultBaseUrl?: string
          }>('eagle.settings.get', {}, { source: 'internal' })
          const configured = payload?.settings?.baseUrl ?? ''
          return {
            actionId: 'eagle.settings.update',
            fields: [
              {
                id: 'baseUrl',
                label: 'Eagle Web API 地址',
                actionField: 'baseUrl',
                value: configured.length > 0 ? configured : null,
                placeholder: payload?.defaultBaseUrl || DEFAULT_EAGLE_API_BASE,
                kind: 'text',
                hint: '留空使用内置默认地址；Eagle 改过 API 端口时填这里',
              },
            ],
          }
        },
        configure: async values => {
          await ctx.folioRuntime.executeAction('eagle.settings.update', values, { source: 'internal' })
        },
      },
    ],
    'bridge-eagle-host: register Eagle onto folioEnvCheck',
  )
}

export default { name, inject, apply }

export { EagleSettingsSchema, EAGLE_SETTINGS_DEFAULTS, eagleEffectiveBaseUrl, isValidEagleBaseUrl }
export type { EagleSettings }

export {
  createEagleClient,
  DEFAULT_EAGLE_API_BASE,
  DEFAULT_EAGLE_PING_TIMEOUT_MS,
  DEFAULT_EAGLE_TIMEOUT_MS,
  safeDecodePercent,
  type FetchLike,
} from './client.js'
export {
  buildCleanLaunchEnv,
  extractItemIdFromDeepLink,
  isValidEagleItemId,
  normalizeDeepLinkOrItemId,
  openDeepLink,
  openDeepLinkUri,
  type CleanLaunchEnvResult,
  type OpenDeepLinkOptions,
} from './deeplink.js'
