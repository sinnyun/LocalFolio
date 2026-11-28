import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type { z } from 'zod'
import {
  FolioError,
  JSON_STORE_VERSION_KEY,
  type DirEntryInfo,
  type FsSeam,
  type JsonStore,
  type JsonStoreEnvelope,
  type JsonStoreOptions,
} from '@folio/base-contract'

interface DshFsTarget {
  targetKey: string
  displayPath: string
}

interface DshFsLike {
  resolve(filePath: string): Promise<DshFsTarget>
  readText(target: DshFsTarget): Promise<string>
  writeText(target: DshFsTarget, content: string): Promise<unknown>
  stat(target: DshFsTarget): Promise<object | undefined>
  listDir(target: DshFsTarget): Promise<Array<{ name: string; type: string; target: DshFsTarget }>>
  deleteFile(target: DshFsTarget): Promise<unknown>
}

interface ContextWithFsLike {
  get?(name: string): unknown
  fs?: DshFsLike
}

function resolveDshFs(ctx: unknown): DshFsLike | null {
  if (!ctx || typeof ctx !== 'object') return null
  const c = ctx as ContextWithFsLike
  let candidate: unknown
  if (typeof c.get === 'function') {
    try {
      candidate = c.get('fs')
    } catch {
      candidate = undefined
    }
  } else {
    try {
      candidate = c.fs
    } catch {
      candidate = undefined
    }
  }
  if (!candidate || typeof candidate !== 'object') return null
  const fsObj = candidate as DshFsLike
  const methods = ['resolve', 'readText', 'writeText', 'stat', 'listDir', 'deleteFile'] as const
  if (methods.every(method => typeof fsObj[method] === 'function')) {
    return fsObj
  }
  return null
}

function errorCode(error: unknown): unknown {
  return error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined
}

function isNotFoundError(error: unknown): boolean {
  const code = errorCode(error)
  return code === 'ENOENT' || code === 'FS_NOT_FOUND'
}

export function createLocalFsSeam(): FsSeam {
  return {
    provider: 'local-node-fs',

    async readText(filePath: string): Promise<string | null> {
      try {
        return await fsp.readFile(filePath, 'utf8')
      } catch (error) {
        if (isNotFoundError(error)) return null
        throw error
      }
    },

    async writeText(filePath: string, content: string): Promise<void> {
      await fsp.mkdir(path.dirname(filePath), { recursive: true })
      const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`
      try {
        await fsp.writeFile(tmpPath, content, 'utf8')
        await fsp.rename(tmpPath, filePath)
      } catch (error) {
        await fsp.rm(tmpPath, { force: true }).catch(() => {})
        throw error
      }
    },

    async exists(filePath: string): Promise<boolean> {
      try {
        await fsp.access(filePath)
        return true
      } catch {
        return false
      }
    },

    async listDir(dirPath: string): Promise<readonly DirEntryInfo[]> {
      try {
        const entries = await fsp.readdir(dirPath, { withFileTypes: true })
        return entries.map(entry => ({
          name: entry.name,
          path: path.join(dirPath, entry.name),
          isDirectory: entry.isDirectory(),
        }))
      } catch (error) {
        if (isNotFoundError(error)) return []
        throw error
      }
    },

    async remove(filePath: string): Promise<void> {
      await fsp.rm(filePath, { force: true })
    },
  }
}

export function createFsSeam(ctx?: unknown): FsSeam {
  const dshFs = resolveDshFs(ctx)
  if (!dshFs) return createLocalFsSeam()

  const exists = async (filePath: string): Promise<boolean> => {
    try {
      return (await dshFs.stat(await dshFs.resolve(filePath))) !== undefined
    } catch (error) {
      if (isNotFoundError(error)) return false
      throw error
    }
  }

  return {
    provider: 'dsh-ctx-fs',

    async readText(filePath: string): Promise<string | null> {
      try {
        return await dshFs.readText(await dshFs.resolve(filePath))
      } catch (error) {
        if (isNotFoundError(error)) return null
        throw error
      }
    },

    async writeText(filePath: string, content: string): Promise<void> {
      await dshFs.writeText(await dshFs.resolve(filePath), content)
    },

    exists,

    async listDir(dirPath: string): Promise<readonly DirEntryInfo[]> {
      try {
        const rows = await dshFs.listDir(await dshFs.resolve(dirPath))
        return rows.map(row => ({
          name: row.name,
          path: row.target.displayPath,
          isDirectory: row.type === 'directory',
        }))
      } catch (error) {
        if (isNotFoundError(error)) return []
        throw error
      }
    },

    async remove(filePath: string): Promise<void> {
      try {
        await dshFs.deleteFile(await dshFs.resolve(filePath))
      } catch (error) {
        if (isNotFoundError(error)) return
        // fs-local reports a missing delete target as a stale version.
        if (errorCode(error) === 'FS_STALE_VERSION' && !(await exists(filePath))) return
        throw error
      }
    },
  }
}

const LEGACY_STORE_VERSION = 1

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cloneValue<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value)
    } catch {
      // 非结构化可克隆的值（函数/句柄）不可能是合法 JSON 默认值，退回 JSON 往返。
    }
  }
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * 宽容读取的核心：把「默认值里有、候选里没有」的字段补上。
 * 只对普通对象递归，数组与非对象一律原样返回，交给 schema 判定。
 */
function fillMissingDefaults(candidate: unknown, defaults: unknown): unknown {
  if (!isPlainObject(defaults)) return candidate
  if (candidate === undefined || candidate === null) return cloneValue(defaults)
  if (!isPlainObject(candidate)) return candidate

  const next: Record<string, unknown> = { ...candidate }
  for (const [key, defaultValue] of Object.entries(defaults)) {
    if (!(key in next) || next[key] === undefined) {
      next[key] = cloneValue(defaultValue)
      continue
    }
    next[key] = fillMissingDefaults(next[key], defaultValue)
  }
  return next
}

/** 从 Zod schema 里尽量取出「已知顶层字段」，用于识别未知字段并原样保留。 */
function schemaKeySet(schema: z.ZodType): ReadonlySet<string> {
  const keys = new Set<string>()
  let node: unknown = schema
  for (let depth = 0; depth < 4 && node && typeof node === 'object'; depth += 1) {
    const def = (node as { def?: { shape?: unknown; innerType?: unknown; schema?: unknown } }).def
    if (def?.shape && isPlainObject(def.shape)) {
      for (const key of Object.keys(def.shape)) keys.add(key)
      break
    }
    node = def?.innerType ?? def?.schema ?? null
  }
  return keys
}

interface ResolvedStoreState<T> {
  readonly envelope: JsonStoreEnvelope<T>
  readonly unknownValues: Readonly<Record<string, unknown>>
}

export function createJsonStore<T>(
  fsSeam: FsSeam,
  filePath: string,
  schema: z.ZodType<T>,
  defaultValue: () => T,
  options: JsonStoreOptions<T> = {},
): JsonStore<T> {
  const currentVersion = options.version ?? LEGACY_STORE_VERSION
  if (!Number.isInteger(currentVersion) || currentVersion < 1) {
    throw new FolioError('invalid_store_version', `schema 版本必须是正整数: ${String(options.version)}`, 400)
  }
  const fileName = path.basename(filePath)
  let queue: Promise<unknown> = Promise.resolve()

  const resolveState = async (): Promise<ResolvedStoreState<T>> => {
    const raw = await fsSeam.readText(filePath)
    const fallback = (): ResolvedStoreState<T> => ({
      envelope: {
        data: schema.parse(defaultValue()),
        schemaVersion: currentVersion,
        readOnly: false,
        migratedFrom: null,
        unknownKeys: [],
      },
      unknownValues: {},
    })

    if (raw === null || raw.trim().length === 0) return fallback()

    let decoded: unknown
    try {
      decoded = JSON.parse(raw)
    } catch (error) {
      throw new FolioError(
        'json_store_corrupt',
        `本地 JSON 文件解析失败: ${fileName}`,
        500,
        { cause: error instanceof Error ? error.message : String(error) },
      )
    }

    // 兼容两种写法：新文件带 __schemaVersion 标记；历史文件没有标记，按基线版本处理。
    let fileVersion = LEGACY_STORE_VERSION
    let payload: unknown = decoded
    if (isPlainObject(decoded)) {
      const marker = decoded[JSON_STORE_VERSION_KEY]
      if (typeof marker === 'number' && Number.isInteger(marker) && marker >= 1) {
        fileVersion = marker
        const { [JSON_STORE_VERSION_KEY]: _omit, ...rest } = decoded
        payload = rest
      }
    }

    const readOnly = fileVersion > currentVersion
    let migratedFrom: number | null = null

    if (!readOnly && fileVersion < currentVersion && options.migrate) {
      try {
        payload = options.migrate(payload, fileVersion)
      } catch (error) {
        throw new FolioError(
          'json_store_migration_failed',
          `本地 JSON 迁移失败: ${fileName} (v${fileVersion} → v${currentVersion})`,
          500,
          { fromVersion: fileVersion, toVersion: currentVersion, cause: error instanceof Error ? error.message : String(error) },
        )
      }
      migratedFrom = fileVersion
    }

    const defaults = defaultValue()
    const filled = fillMissingDefaults(payload, defaults)
    let data: T
    const lenient = schema.safeParse(filled)
    if (lenient.success) {
      data = lenient.data
    } else {
      const strict = schema.safeParse(payload)
      if (strict.success) {
        data = strict.data
      } else {
        throw new FolioError(
          'json_store_incompatible',
          `本地 JSON 与当前版本不兼容: ${fileName} (v${fileVersion})`,
          500,
          { fileVersion, schemaVersion: currentVersion, issues: lenient.error.issues },
        )
      }
    }

    const known = schemaKeySet(schema)
    const unknownKeys: string[] = []
    const unknownValues: Record<string, unknown> = {}
    if (isPlainObject(payload)) {
      const knownKeys = known.size > 0 ? known : new Set(Object.keys(isPlainObject(defaults) ? defaults : {}))
      if (knownKeys.size > 0) {
        for (const [key, value] of Object.entries(payload)) {
          if (knownKeys.has(key)) continue
          unknownKeys.push(key)
          unknownValues[key] = value
        }
      }
    }

    return {
      envelope: {
        data,
        schemaVersion: fileVersion,
        readOnly,
        migratedFrom,
        unknownKeys,
      },
      unknownValues,
    }
  }

  const persist = async (data: T, unknownValues: Readonly<Record<string, unknown>>): Promise<T> => {
    const validated = schema.parse(data)
    if (isPlainObject(validated)) {
      const onDisk = {
        [JSON_STORE_VERSION_KEY]: currentVersion,
        ...unknownValues,
        ...validated,
      }
      await fsSeam.writeText(filePath, `${JSON.stringify(onDisk, null, 2)}\n`)
    } else {
      await fsSeam.writeText(filePath, `${JSON.stringify(validated, null, 2)}\n`)
    }
    return validated
  }

  const read = async (): Promise<T> => (await resolveState()).envelope.data

  const write = async (data: T): Promise<T> => {
    const state = await resolveState()
    if (state.envelope.readOnly) {
      throw new FolioError(
        'json_store_read_only',
        `本地文件由更新的版本写入（v${state.envelope.schemaVersion} > v${currentVersion}），已降级为只读: ${fileName}`,
        409,
        { fileVersion: state.envelope.schemaVersion, schemaVersion: currentVersion },
      )
    }
    return persist(data, state.unknownValues)
  }

  const update = (updater: (current: T) => T): Promise<T> => {
    const task = queue.then(async () => {
      const state = await resolveState()
      if (state.envelope.readOnly) {
        throw new FolioError(
          'json_store_read_only',
          `本地文件由更新的版本写入（v${state.envelope.schemaVersion} > v${currentVersion}），已降级为只读: ${fileName}`,
          409,
          { fileVersion: state.envelope.schemaVersion, schemaVersion: currentVersion },
        )
      }
      return persist(updater(state.envelope.data), state.unknownValues)
    })
    queue = task.catch(() => {})
    return task
  }

  return {
    filePath,
    schemaVersion: currentVersion,
    read,
    readEnvelope: async () => (await resolveState()).envelope,
    write,
    update,
  }
}
