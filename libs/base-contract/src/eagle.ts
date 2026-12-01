export interface EagleLibraryInfo {
  readonly path: string
  readonly name: string
}

export interface EagleFolderInfo {
  readonly id: string
  readonly name: string
  readonly children?: readonly EagleFolderInfo[]
}

export interface EagleItemDetail {
  readonly id: string
  readonly name: string
  readonly ext: string
  readonly size: number
  readonly folders?: readonly string[]
  readonly tags?: readonly string[]
  readonly isDeleted?: boolean
  readonly noThumbnail?: boolean
  readonly url?: string
  readonly annotation?: string
  readonly width?: number
  readonly height?: number
  readonly modificationTime?: number
}

export interface EagleItemSummary {
  readonly id: string
  readonly name: string
  readonly ext?: string
  readonly size?: number
  readonly tags?: readonly string[]
  readonly folders?: readonly string[]
  readonly isDeleted?: boolean
}

export interface EagleAddFromPathInput {
  readonly path: string
  readonly name?: string
  readonly website?: string
  readonly tags?: readonly string[]
  readonly annotation?: string
  readonly folderId?: string
}

export interface EagleListItemsQuery {
  readonly limit?: number
  readonly offset?: number
  readonly orderBy?: string
  readonly keyword?: string
  readonly ext?: string
  readonly tags?: string | readonly string[]
  readonly folders?: string | readonly string[]
}

export interface EagleRequestOptions {
  readonly baseUrl?: string
  readonly method?: 'GET' | 'POST'
  readonly body?: unknown
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

export interface EagleCallOptions {
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

export const DEFAULT_EAGLE_API_BASE = 'http://127.0.0.1:41595'
export const DEFAULT_EAGLE_TIMEOUT_MS = 2500
export const DEFAULT_EAGLE_PING_TIMEOUT_MS = 500

export type EagleFetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface CleanLaunchEnvResult {
  readonly env: Record<string, string | undefined>
  readonly strippedElectronRunAsNode: boolean
}

const EAGLE_ITEM_ID_RE = /^[A-Za-z0-9]+$/
const EAGLE_DEEP_LINK_RE = /^eagle:\/\/item\/([A-Za-z0-9]+)(?:\/(?:[?#].*)?|[?#].*)?$/i

const STRIPPED_ELECTRON_ENV_KEYS = new Set([
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_NO_ATTACH_CONSOLE',
  'NODE_OPTIONS',
  'NODE_CHANNEL_FD',
  'NODE_CHANNEL_SERIALIZATION_MODE',
])

export function isValidEagleItemId(itemId: string): boolean {
  return EAGLE_ITEM_ID_RE.test(itemId.trim())
}

export function extractItemIdFromDeepLink(raw: string): string | null {
  const match = raw.trim().match(EAGLE_DEEP_LINK_RE)
  if (!match?.[1]) return null
  return isValidEagleItemId(match[1]) ? match[1] : null
}

export const extractEagleItemIdFromDeepLink = extractItemIdFromDeepLink

/**
 * Strip Electron/Node host inheritance flags (notably ELECTRON_RUN_AS_NODE=1 from
 * DeepSeek Harness Desktop) so launching Eagle.exe via protocol handler boots Eagle's
 * GUI process cleanly instead of falling back to Node.js CLI mode.
 */
export function buildCleanLaunchEnv(
  baseEnv: Readonly<Record<string, string | undefined>> = typeof process !== 'undefined' ? process.env : {},
): CleanLaunchEnvResult {
  const env: Record<string, string | undefined> = {}
  let strippedElectronRunAsNode = false
  for (const [key, value] of Object.entries(baseEnv)) {
    const upper = key.toUpperCase()
    if (STRIPPED_ELECTRON_ENV_KEYS.has(upper)) {
      if (upper === 'ELECTRON_RUN_AS_NODE' && value !== undefined) {
        strippedElectronRunAsNode = true
      }
      continue
    }
    env[key] = value
  }
  return { env, strippedElectronRunAsNode }
}

/**
 * Host Cordis service (`ctx.folioEagle`) provided by `@folio/bridge-eagle-host`.
 * Centralizes local Eagle desktop Web API communication (default `http://127.0.0.1:41595`),
 * timeout/abort handling, JSON envelope validation, percent-decoded thumbnail paths,
 * and cross-platform `eagle://item/{id}` deep-link launching.
 */
export interface FolioEagleService {
  requestJson<T>(path: string, options?: EagleRequestOptions): Promise<T>
  ping(baseUrl?: string, timeoutMs?: number, signal?: AbortSignal): Promise<boolean>
  getLibraryInfo(baseUrl?: string, options?: EagleCallOptions): Promise<EagleLibraryInfo | null>
  switchLibrary(
    libraryPath: string,
    baseUrl?: string,
    options?: EagleCallOptions,
  ): Promise<boolean>
  getItem(
    itemId: string,
    baseUrl?: string,
    options?: EagleCallOptions,
  ): Promise<EagleItemDetail | null>
  getFolder(
    folderId: string,
    baseUrl?: string,
    options?: EagleCallOptions,
  ): Promise<EagleFolderInfo | null>
  getItemThumbnailPath(
    itemId: string,
    baseUrl?: string,
    options?: EagleCallOptions,
  ): Promise<string | null>
  addItemFromPath(
    input: EagleAddFromPathInput,
    baseUrl?: string,
    options?: EagleCallOptions,
  ): Promise<string | null>
  listItems(
    query: EagleListItemsQuery,
    baseUrl?: string,
    options?: EagleCallOptions,
  ): Promise<readonly EagleItemSummary[]>
  moveItemsToTrash(
    itemIds: readonly string[],
    baseUrl?: string,
    options?: EagleCallOptions,
  ): Promise<boolean>
  openDeepLink(itemId: string): Promise<void>
  extractItemIdFromDeepLink(raw: string): string | null
}
