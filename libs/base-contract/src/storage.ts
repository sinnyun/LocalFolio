import type { z } from 'zod'

export interface DirEntryInfo {
  readonly name: string
  readonly path: string
  readonly isDirectory: boolean
}

/**
 * Filesystem Seam Definition.
 * Resolved via DSH `ctx.fs` when available, with a local atomic Node fs fallback.
 */
export interface FsSeam {
  readonly provider: 'dsh-ctx-fs' | 'local-node-fs'
  readText(filePath: string): Promise<string | null>
  writeText(filePath: string, content: string): Promise<void>
  exists(filePath: string): Promise<boolean>
  listDir(dirPath: string): Promise<readonly DirEntryInfo[]>
  remove(filePath: string): Promise<void>
}

/**
 * 本地 JSON 文件的版本标记键。选这个名字是为了避开业务字段：
 * 既有 `library-index.json`、`.folio-meta/manifest.json` 等都用 `version` 表达业务版本。
 */
export const JSON_STORE_VERSION_KEY = '__schemaVersion'

/**
 * 宽容读取的诊断信封。`read()` 只返回 `data`；需要判断降级状态时读这个。
 */
export interface JsonStoreEnvelope<T> {
  readonly data: T
  readonly schemaVersion: number
  /** 磁盘上的版本高于当前代码 → 只读降级，写入会被拒绝而不是覆盖未知结构。 */
  readonly readOnly: boolean
  /** 本次读取发生迁移时的来源版本；未迁移为 null。 */
  readonly migratedFrom: number | null
  /** 文件里存在、但当前 schema 不认识的顶层字段（下次写入会原样保留）。 */
  readonly unknownKeys: readonly string[]
}

export interface JsonStoreOptions<T> {
  /** 当前代码写出的 schema 版本，默认 1（无标记的历史文件按 1 处理）。 */
  readonly version?: number
  /**
   * 旧版本结构迁移。返回值只需是可被默认值补齐的候选结构，
   * 最终仍要通过 `schema` 校验；抛错会中止读取并报 `json_store_migration_failed`。
   */
  readonly migrate?: (raw: unknown, fromVersion: number) => unknown
}

export interface JsonStore<T> {
  readonly filePath: string
  readonly schemaVersion: number
  read(): Promise<T>
  readEnvelope(): Promise<JsonStoreEnvelope<T>>
  write(data: T): Promise<T>
  update(updater: (current: T) => T): Promise<T>
}

/**
 * Per-plugin isolated storage slice allocated by `@folio/base-storage-host`:
 *   %LOCALAPPDATA%/LocalFolio/plugins/<pluginId>/{data,cache}/
 */
export interface PluginStorageNamespace {
  readonly pluginId: string
  readonly rootDir: string
  readonly dataDir: string
  readonly cacheDir: string
  readonly fs: FsSeam
  dataPath(...segments: string[]): string
  cachePath(...segments: string[]): string
  jsonStore<T>(
    relativeFile: string,
    schema: z.ZodType<T>,
    defaultValue: () => T,
    options?: JsonStoreOptions<T>,
  ): JsonStore<T>
}

/**
 * Host Cordis service (`ctx.folioStorage`) provided by `@folio/base-storage-host`.
 */
export interface FolioStorageService {
  readonly rootDir: string
  readonly sharedDir: string
  readonly pluginsDir: string
  readonly fs: FsSeam
  sharedPath(...segments: string[]): string
  sharedJsonStore<T>(
    relativeFile: string,
    schema: z.ZodType<T>,
    defaultValue: () => T,
    options?: JsonStoreOptions<T>,
  ): JsonStore<T>
  /** Allocate an isolated storage namespace belonging strictly to `pluginId`. */
  forPlugin(pluginId: string): PluginStorageNamespace
  listRegisteredPlugins(): readonly string[]
}
