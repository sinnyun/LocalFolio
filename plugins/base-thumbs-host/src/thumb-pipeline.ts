import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  type BoundedQueue,
  type GeneratedThumbResult,
  type TaskActivityOptions,
  type ThumbGenerateRequest,
  type ThumbGeneratorProvider,
  type ThumbQueueType,
} from '@folio/base-contract'
import { isIgnoredThumbExt } from './blacklist.js'
import {
  buildThumbFingerprint,
  canonicalThumbPathKey,
  type ThumbIndexRecord,
  type ThumbIndexStore,
} from './index-store.js'

export const MISSING_RETRY_MS = 5 * 60_000

export interface ThumbPipelineDeps {
  readonly indexStore: ThumbIndexStore
  readonly queueFor: (queueType?: ThumbQueueType) => BoundedQueue
  readonly matchingAutoProvidersFor: (req: ThumbGenerateRequest) => ThumbGeneratorProvider[]
  readonly observe?: <T>(
    options: TaskActivityOptions<T>,
    operation: () => Promise<T>,
  ) => Promise<T>
}

export interface ThumbGenerateWithRecordOptions {
  readonly filePath: string
  readonly maxDim?: number
  readonly preferPng?: boolean
  readonly force?: boolean
  readonly transient?: boolean
  readonly signal?: AbortSignal
  readonly activity?: Omit<TaskActivityOptions<unknown>, 'isSuccessful' | 'signal'>
}

export interface ThumbGenerateWithRecordResult {
  readonly result: GeneratedThumbResult | null
  readonly record: ThumbIndexRecord
}

export interface ThumbPipeline {
  readonly resolveAbsCachePath: (rel: string) => string
  readonly statSourceFile: (
    filePath: string,
  ) => Promise<{ readonly size: number; readonly mtimeMs: number; readonly fingerprint: string } | null>
  readonly runProviderInLane: (
    provider: ThumbGeneratorProvider,
    req: ThumbGenerateRequest,
  ) => Promise<Omit<GeneratedThumbResult, 'providerId'> | null>
  readonly generateWithRecord: (
    reqOptions: ThumbGenerateWithRecordOptions,
  ) => Promise<ThumbGenerateWithRecordResult>
  readonly generate: (
    reqOptions: ThumbGenerateWithRecordOptions,
  ) => Promise<GeneratedThumbResult | null>
}

/**
 * 单文件缩略图生成流水线（L0 黑名单/幂等 → L1 内置 provider → L2 外部工具），
 * 只负责生成与落库，队列与索引存储的创建、释放仍归 `createFolioThumbsService` 所有。
 */
export function createThumbPipeline(deps: ThumbPipelineDeps): ThumbPipeline {
  const { indexStore, queueFor, matchingAutoProvidersFor } = deps
  const observe: <T>(options: TaskActivityOptions<T>, operation: () => Promise<T>) => Promise<T> =
    deps.observe ?? ((_options, operation) => operation())
  const isIgnored = (filePathOrName: string): boolean => isIgnoredThumbExt(filePathOrName)

  const resolveAbsCachePath = (rel: string): string =>
    indexStore.cacheDir ? path.join(indexStore.cacheDir, rel) : rel

  const statSourceFile = async (
    filePath: string,
  ): Promise<{ readonly size: number; readonly mtimeMs: number; readonly fingerprint: string } | null> => {
    try {
      const st = await fsp.stat(filePath)
      if (!st.isFile()) return null
      return {
        size: st.size,
        mtimeMs: st.mtimeMs,
        fingerprint: buildThumbFingerprint(st.size, st.mtimeMs),
      }
    } catch {
      return null
    }
  }

  const runProviderInLane = async (
    provider: ThumbGeneratorProvider,
    req: ThumbGenerateRequest,
  ): Promise<Omit<GeneratedThumbResult, 'providerId'> | null> => {
    const lane = queueFor(provider.queueType)
    return lane
      .enqueue<Omit<GeneratedThumbResult, 'providerId'> | null>(async qSignal => {
        if (qSignal.aborted) return null
        try {
          const res = await provider.generate({ ...req, signal: qSignal })
          if (res && res.buffer.length > 0) return res
          return null
        } catch {
          return null
        }
      }, req.signal)
      .catch(() => null)
  }

  const generateWithRecord = async (
    reqOptions: ThumbGenerateWithRecordOptions,
  ): Promise<ThumbGenerateWithRecordResult> => {
    const filePath = path.resolve(reqOptions.filePath)
    const canonicalKey = canonicalThumbPathKey(filePath)
    const ext = path.extname(filePath).toLowerCase()
    const maxDim =
      typeof reqOptions.maxDim === 'number' && Number.isFinite(reqOptions.maxDim) && reqOptions.maxDim > 0
        ? Math.round(reqOptions.maxDim)
        : 360

    const stat = await statSourceFile(filePath)
    const fileSize = stat?.size ?? 0
    const mtimeMs = stat?.mtimeMs ?? 0
    const fingerprint = stat?.fingerprint ?? '0_0'
    const now = Date.now()

    // L0-1: Misc blacklist -> IGNORED
    if (isIgnored(filePath)) {
      const ignoredRec: ThumbIndexRecord = {
        filePath,
        canonicalKey,
        fingerprint,
        status: 'IGNORED',
        providerId: null,
        thumbPath: null,
        mime: null,
        ext,
        fileSize,
        updatedAt: now,
      }
      if (!reqOptions.transient) await indexStore.upsert(ignoredRec)
      return { result: null, record: ignoredRec }
    }

    if (!stat) {
      const missingRec: ThumbIndexRecord = {
        filePath,
        canonicalKey,
        fingerprint,
        status: 'MISSING',
        providerId: null,
        thumbPath: null,
        mime: null,
        ext,
        fileSize: 0,
        updatedAt: now,
      }
      return { result: null, record: missingRec }
    }

    // L0-2: Idempotency check against persisted index
    const existing = reqOptions.transient ? null : await indexStore.get(filePath)
    if (existing && existing.fingerprint === fingerprint && !reqOptions.force) {
      if (existing.status === 'IGNORED') {
        return { result: null, record: existing }
      }
      if (
        existing.status === 'FAILED_EAGLE' ||
        (existing.status === 'MISSING' && now - existing.updatedAt < MISSING_RETRY_MS)
      ) {
        return { result: null, record: existing }
      }
      if (existing.status === 'READY') {
        if (existing.thumbPath) {
          const cachedBuf = await indexStore.readCacheFile(existing.thumbPath)
          if (cachedBuf && cachedBuf.length > 0 && existing.mime && existing.providerId) {
            return {
              result: {
                buffer: cachedBuf,
                mime: existing.mime,
                providerId: existing.providerId,
                cachePath: resolveAbsCachePath(existing.thumbPath),
              },
              record: existing,
            }
          }
          // Cache image was deleted on disk!
          // If it came from Eagle, reset to MISSING and NEVER auto-trigger Eagle.
          if (existing.providerId === 'eagle') {
            const resetRec: ThumbIndexRecord = {
              ...existing,
              status: 'MISSING',
              providerId: null,
              thumbPath: null,
              mime: null,
              updatedAt: now,
            }
            await indexStore.upsert(resetRec)
            return { result: null, record: resetRec }
          }
        }
        // Non-eagle READY with missing cache (or in-memory mode): fall through to re-run L1~L2
      }
    }

    // L1a -> L1b -> L2 automatic pipeline (strictly excluding manualOnly providers)
    const req: ThumbGenerateRequest = {
      filePath,
      ext,
      fileSize,
      mtimeMs,
      maxDim,
      preferPng: reqOptions.preferPng,
      signal: reqOptions.signal,
    }
    const candidates = matchingAutoProvidersFor(req)

    const run = async () => {
      for (const provider of candidates) {
        if (reqOptions.signal?.aborted) break
        const res = await runProviderInLane(provider, req)
        if (res && res.buffer.length > 0) {
          const cacheRel = reqOptions.transient ? null : await indexStore.writeCacheFile({
            filePath,
            fingerprint,
            maxDim,
            mime: res.mime,
            buffer: res.buffer,
          })
          const readyRec: ThumbIndexRecord = {
            filePath,
            canonicalKey,
            fingerprint,
            status: 'READY',
            providerId: provider.id,
            thumbPath: cacheRel,
            mime: res.mime,
            ext,
            fileSize,
            updatedAt: Date.now(),
          }
          if (!reqOptions.transient) await indexStore.upsert(readyRec)
          return {
            result: {
              buffer: res.buffer,
              mime: res.mime,
              providerId: provider.id,
              cachePath: cacheRel ? resolveAbsCachePath(cacheRel) : null,
            },
            record: readyRec,
          }
        }
      }

      // Auto pipeline exhausted -> MISSING
      const missingRec: ThumbIndexRecord = {
        filePath,
        canonicalKey,
        fingerprint,
        status: 'MISSING',
        providerId: null,
        thumbPath: null,
        mime: null,
        ext,
        fileSize,
        updatedAt: Date.now(),
      }
      if (!reqOptions.transient && !reqOptions.signal?.aborted) await indexStore.upsert(missingRec)
      return { result: null, record: missingRec }
    }
    if (reqOptions.activity && !reqOptions.signal?.aborted) {
      return observe({
        ...reqOptions.activity,
        signal: reqOptions.signal,
        isSuccessful: outcome => Boolean(outcome.result),
      }, run)
    }
    return run()
  }

  const generate = async (
    reqOptions: ThumbGenerateWithRecordOptions,
  ): Promise<GeneratedThumbResult | null> => {
    const { result } = await generateWithRecord(reqOptions)
    return result
  }

  return { resolveAbsCachePath, statSourceFile, runProviderInLane, generateWithRecord, generate }
}
