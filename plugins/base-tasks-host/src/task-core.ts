import crypto from 'node:crypto'
import {
  emptyTaskItemSummary,
  FolioError,
  type BoundedQueue,
  type FolioRuntimeService,
  type TaskEnqueueOptions,
  type TaskItem,
  type TaskItemInput,
  type TaskItemStatus,
  type TaskItemSummary,
  type TaskProgress,
  type TaskRetryDescriptor,
  type TaskRetryHandler,
  type TaskSnapshot,
  type TaskStatus,
} from '@folio/base-contract'
import { createBoundedQueue } from './queue.js'
import type { PersistedTaskRecord, TaskLedger } from './task-ledger.js'

const TERMINAL_STATUSES = new Set<TaskStatus>([
  'completed',
  'failed',
  'cancelled',
  'stopped',
  'interrupted',
])
const ACTIVE_STATUSES = new Set<TaskStatus>(['queued', 'running', 'paused'])
export const RETRYABLE_ITEM_STATUSES = new Set<TaskItemStatus>([
  'pending',
  'failed',
  'cancelled',
])
export const ACTIVITY_IDLE_MS = 300
export const DEFAULT_MAX_ITEMS = 5000
export const DEFAULT_HISTORY = 300

export function makeAbortError(message = '任务已取消'): Error {
  const err = new Error(message)
  err.name = 'AbortError'
  return err
}

export function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

export function isTerminal(status: TaskStatus): boolean {
  return TERMINAL_STATUSES.has(status)
}

const ITEM_STATUSES = new Set<TaskItemStatus>([
  'pending',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'skipped',
])

function readItemStatus(value: unknown): TaskItemStatus {
  return typeof value === 'string' && ITEM_STATUSES.has(value as TaskItemStatus)
    ? (value as TaskItemStatus)
    : 'pending'
}

function readItemSummary(value: unknown): TaskItemSummary | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Record<string, unknown>
  const fields = ['total', 'pending', 'running', 'succeeded', 'failed', 'cancelled', 'skipped'] as const
  if (fields.some(field => typeof candidate[field] !== 'number')) return null
  return {
    total: candidate.total as number,
    pending: candidate.pending as number,
    running: candidate.running as number,
    succeeded: candidate.succeeded as number,
    failed: candidate.failed as number,
    cancelled: candidate.cancelled as number,
    skipped: candidate.skipped as number,
  }
}

export interface InternalItem {
  key: string
  label: string
  status: TaskItemStatus
  error: string | null
  attempts: number
  updatedAt: number
  retriedBy?: string
  data?: Record<string, unknown>
}

export type ItemPatch = Partial<Omit<InternalItem, 'key'>>

export interface InternalTaskRecord {
  readonly id: string
  readonly scope: string
  readonly queue: string
  readonly title: string
  readonly pausable: boolean
  readonly cancellable: boolean
  readonly createdAt: number
  readonly controller: AbortController
  readonly meta?: Record<string, unknown>
  readonly retry?: TaskRetryDescriptor
  readonly retryOf?: string
  status: TaskStatus
  progress: TaskProgress
  startedAt: number | null
  updatedAt: number
  finishedAt: number | null
  error: string | null
  pauseWaiters: Array<() => void>
  throttleTimer: ReturnType<typeof setTimeout> | null
  lastEmitAt: number
  readonly items: Map<string, InternalItem>
  readonly itemOrder: string[]
  itemSummary: TaskItemSummary | null
  itemsTruncated: boolean
  stopRequested: boolean
}

export interface ActivityGroup {
  readonly record: InternalTaskRecord
  total: number
  succeeded: number
  failed: number
  cancelled: number
  lastError: string | null
  timer: ReturnType<typeof setTimeout> | null
}

/** Fields copied from the enqueue options when minting a record. */
export type TaskRecordInit = Pick<
  TaskEnqueueOptions,
  'scope' | 'title' | 'meta' | 'pausable' | 'cancellable' | 'retry' | 'retryOf'
>

/** Task state container. Records enter and leave only via `createRecord` / `deleteRecord`. */
export interface TaskStore {
  readonly tasks: ReadonlyMap<string, InternalTaskRecord>
  readonly queues: Map<string, BoundedQueue>
  readonly activities: Map<string, ActivityGroup>
  readonly retryHandlers: Map<string, TaskRetryHandler>
  isDisposed(): boolean
  markDisposed(): void
  createRecord(init: TaskRecordInit, queue: string): InternalTaskRecord
  requireRecord(id: string): InternalTaskRecord
  deleteRecord(id: string): void
  clearRecords(): void
  getQueue(name: string, concurrency?: number): BoundedQueue
  trimHistory(): void
}

/** Outward effects: event publishing, persistence scheduling and abort gates. */
export interface TaskPorts {
  emitNow(record: InternalTaskRecord): void
  emitThrottled(record: InternalTaskRecord): void
  emitCleared(scope?: string): void
  schedulePersist(): void
  snapshot(record: InternalTaskRecord): TaskSnapshot
  wakePauseWaiters(record: InternalTaskRecord): void
  throwIfAborted(record: InternalTaskRecord): void
  waitIfPaused(record: InternalTaskRecord): Promise<void>
}

/** Per-record item bookkeeping; `task-run.ts` builds the reporter on top of it. */
export interface ItemLedger {
  summarize(record: InternalTaskRecord): TaskItemSummary
  hasRetryableItems(record: InternalTaskRecord): boolean
  aggregateFailureCount(record: InternalTaskRecord): number
  defineItems(record: InternalTaskRecord, inputs: readonly TaskItemInput[]): void
  touchItem(record: InternalTaskRecord, key: string, update: ItemPatch): InternalItem | null
  markRunningItem(record: InternalTaskRecord, key: string, label?: string): void
  markFinishedItem(
    record: InternalTaskRecord,
    key: string,
    status: TaskItemStatus,
    error: string | null,
    data?: Record<string, unknown>,
  ): void
  finalizeUnreportedItems(record: InternalTaskRecord): void
  stopUnfinishedItems(record: InternalTaskRecord): void
  cancelUnfinishedItems(record: InternalTaskRecord): void
}

export interface TaskCoreOptions {
  readonly runtime: FolioRuntimeService
  readonly ledger?: TaskLedger
  /** Already normalised by the composition root. */
  readonly limits: {
    readonly throttleMs: number
    readonly maxHistory: number
    readonly maxItemsPerTask: number
    readonly persistDebounceMs: number
  }
}

export interface TaskCore {
  readonly store: TaskStore
  readonly items: ItemLedger
  readonly ports: TaskPorts
  hydrate(): Promise<void>
  flush(): Promise<void>
  cancelPersistTimer(): void
  /** Ledger write used by `dispose()`, after the persist timer was cleared. */
  saveOnDispose(): void
}

export function createTaskCore(options: TaskCoreOptions): TaskCore {
  const { runtime, ledger } = options
  const { throttleMs, maxHistory, maxItemsPerTask, persistDebounceMs } = options.limits

  const tasks = new Map<string, InternalTaskRecord>()
  const queues = new Map<string, BoundedQueue>()
  const activities = new Map<string, ActivityGroup>()
  const retryHandlers = new Map<string, TaskRetryHandler>()
  let disposed = false
  let hydrated = ledger === undefined
  let persistTimer: ReturnType<typeof setTimeout> | null = null
  let persistChain: Promise<void> = Promise.resolve()
  let persistDirty = false

  const getOrCreateQueue = (name: string, concurrency?: number): BoundedQueue => {
    const existing = queues.get(name)
    if (existing) return existing
    const created = createBoundedQueue({ name, concurrency })
    queues.set(name, created)
    return created
  }

  const summarize = (record: InternalTaskRecord): TaskItemSummary => {
    if (record.itemSummary) return record.itemSummary
    let total = 0
    let pending = 0
    let running = 0
    let succeeded = 0
    let failed = 0
    let cancelled = 0
    let skipped = 0
    for (const key of record.itemOrder) {
      const item = record.items.get(key)
      if (!item) continue
      total += 1
      if (item.status === 'pending') pending += 1
      else if (item.status === 'running') running += 1
      else if (item.status === 'succeeded') succeeded += 1
      else if (item.status === 'failed') failed += 1
      else if (item.status === 'cancelled') cancelled += 1
      else skipped += 1
    }
    return { total, pending, running, succeeded, failed, cancelled, skipped }
  }

  const hasRetryableItems = (record: InternalTaskRecord): boolean => {
    const summary = summarize(record)
    return summary.pending + summary.running + summary.failed + summary.cancelled > 0
  }

  const aggregateFailureCount = (record: InternalTaskRecord): number => {
    const failed = record.progress.detail?.failed
    return typeof failed === 'number' && Number.isFinite(failed) ? Math.max(0, failed) : 0
  }

  const hasRepairableWork = (record: InternalTaskRecord): boolean =>
    hasRetryableItems(record) || aggregateFailureCount(record) > 0

  const toSnapshot = (record: InternalTaskRecord): TaskSnapshot => {
    const summary = summarize(record)
    const itemised = record.itemOrder.length > 0 || summary.total > 0
    const canRetry =
      Boolean(record.retry) &&
      hasRepairableWork(record) &&
      retryHandlers.has(record.retry?.kind ?? '')
    const resumable =
      record.status === 'paused' ||
      ((record.status === 'stopped' || record.status === 'interrupted') && canRetry)
    return {
      id: record.id,
      scope: record.scope,
      queue: record.queue,
      title: record.title,
      status: record.status,
      progress: record.progress,
      pausable: record.pausable,
      cancellable: record.cancellable,
      createdAt: record.createdAt,
      startedAt: record.startedAt,
      updatedAt: record.updatedAt,
      finishedAt: record.finishedAt,
      error: record.error,
      ...(record.meta ? { meta: record.meta } : {}),
      ...(record.retry ? { retry: record.retry } : {}),
      ...(itemised ? { items: summary } : {}),
      ...(canRetry ? { retryable: true } : {}),
      ...(resumable ? { resumable: true } : {}),
      ...(record.retryOf ? { retryOf: record.retryOf } : {}),
      ...(record.itemsTruncated ? { itemsTruncated: true } : {}),
    }
  }

  const schedulePersist = (): void => {
    if (!ledger || !hydrated || disposed) return
    persistDirty = true
    if (persistTimer !== null) return
    persistTimer = setTimeout(() => {
      persistTimer = null
      void flushPersist()
    }, persistDebounceMs)
    persistTimer.unref?.()
  }

  const serializeRecord = (record: InternalTaskRecord): PersistedTaskRecord => {
    const summary = summarize(record)
    const active = ACTIVE_STATUSES.has(record.status)
    const items: TaskItem[] = []
    for (const key of record.itemOrder) {
      const item = record.items.get(key)
      if (!item) continue
      // Finished history only keeps items that still matter for a retry or a
      // diagnosis; a long successful batch would otherwise bloat the file.
      if (!active && item.status === 'succeeded' && record.itemOrder.length > 300) continue
      items.push({
        key: item.key,
        label: item.label,
        status: item.status,
        error: item.error,
        attempts: item.attempts,
        updatedAt: item.updatedAt,
        ...(item.retriedBy ? { retriedBy: item.retriedBy } : {}),
        ...(item.data ? { data: item.data } : {}),
      })
    }
    return {
      id: record.id,
      scope: record.scope,
      queue: record.queue,
      title: record.title,
      status: record.status,
      progress: record.progress,
      pausable: record.pausable,
      cancellable: record.cancellable,
      createdAt: record.createdAt,
      startedAt: record.startedAt,
      updatedAt: record.updatedAt,
      finishedAt: record.finishedAt,
      error: record.error,
      ...(record.meta ? { meta: record.meta } : {}),
      ...(record.retry ? { retry: record.retry } : {}),
      ...(record.retryOf ? { retryOf: record.retryOf } : {}),
      ...(items.length > 0 ? { items } : {}),
      ...(summary.total > 0 ? { itemSummary: summary } : {}),
      ...(record.itemsTruncated ? { itemsTruncated: true } : {}),
    }
  }

  const serialize = (): PersistedTaskRecord[] => Array.from(tasks.values()).map(serializeRecord)

  const flushPersist = (): Promise<void> => {
    if (!ledger) return Promise.resolve()
    const snapshot = serialize()
    persistChain = persistChain
      .catch(() => {})
      .then(async () => {
        await ledger.save(snapshot)
        persistDirty = false
      })
      .catch(() => {})
    return persistChain
  }

  const emitNow = (record: InternalTaskRecord): void => {
    if (record.throttleTimer !== null) {
      clearTimeout(record.throttleTimer)
      record.throttleTimer = null
    }
    record.lastEmitAt = Date.now()
    const snap = toSnapshot(record)
    runtime.events.emitEvent('tasks', snap)
    runtime.events.emitEvent(`tasks:${record.scope}`, snap)
    schedulePersist()
  }

  const scheduleThrottledEmit = (record: InternalTaskRecord): void => {
    const now = Date.now()
    const elapsed = now - record.lastEmitAt
    if (elapsed >= throttleMs) {
      emitNow(record)
      return
    }
    if (record.throttleTimer !== null) return
    const waitMs = Math.max(10, throttleMs - elapsed)
    record.throttleTimer = setTimeout(() => {
      record.throttleTimer = null
      if (!disposed && tasks.has(record.id)) {
        emitNow(record)
      }
    }, waitMs)
    record.throttleTimer.unref?.()
  }

  const emitCleared = (scope?: string): void =>
    runtime.events.emitEvent('tasks:cleared', { scope: scope ?? '*' })

  const wakePauseWaiters = (record: InternalTaskRecord): void => {
    const waiters = record.pauseWaiters.splice(0, record.pauseWaiters.length)
    for (const wake of waiters) wake()
  }

  const deleteRecord = (id: string): void => {
    const record = tasks.get(id)
    if (record && record.throttleTimer !== null) clearTimeout(record.throttleTimer)
    tasks.delete(id)
  }

  const trimHistory = (): void => {
    const finished = Array.from(tasks.values())
      .filter(t => {
        if (!isTerminal(t.status)) return false
        // Resumable stopped/interrupted work is not history yet.
        if (
          (t.status === 'stopped' || t.status === 'interrupted') &&
          hasRetryableItems(t) &&
          Boolean(t.retry) &&
          retryHandlers.has(t.retry?.kind ?? '')
        ) {
          return false
        }
        return true
      })
      .sort((a, b) => (a.finishedAt ?? a.updatedAt) - (b.finishedAt ?? b.updatedAt))
    while (finished.length > maxHistory) {
      const oldest = finished.shift()
      if (!oldest) break
      deleteRecord(oldest.id)
    }
  }

  const createRecord = (init: TaskRecordInit, queueName: string): InternalTaskRecord => {
    const now = Date.now()
    const record: InternalTaskRecord = {
      id: `task_${crypto.randomUUID().slice(0, 12)}`,
      scope: init.scope,
      queue: queueName,
      title: init.title,
      pausable: init.pausable ?? true,
      cancellable: init.cancellable ?? true,
      createdAt: now,
      controller: new AbortController(),
      meta: init.meta,
      retry: init.retry,
      retryOf: init.retryOf,
      status: 'queued',
      progress: { current: 0, total: null, message: '排队中…' },
      startedAt: null,
      updatedAt: now,
      finishedAt: null,
      error: null,
      pauseWaiters: [],
      throttleTimer: null,
      lastEmitAt: 0,
      items: new Map(),
      itemOrder: [],
      itemSummary: null,
      itemsTruncated: false,
      stopRequested: false,
    }
    tasks.set(record.id, record)
    return record
  }

  const requireRecord = (id: string): InternalTaskRecord => {
    const record = tasks.get(id)
    if (!record) {
      throw new FolioError('task_not_found', `任务不存在: ${id}`, 404)
    }
    return record
  }

  // ---------------------------------------------------------------- item sync

  const syncProgressFromItems = (record: InternalTaskRecord): void => {
    const summary = summarize(record)
    record.itemSummary = summary
    const previous = record.progress
    record.progress = {
      current: summary.succeeded + summary.failed + summary.cancelled + summary.skipped,
      total: summary.total,
      message: previous.message,
      detail: {
        ...previous.detail,
        succeeded: summary.succeeded,
        failed: summary.failed,
        cancelled: summary.cancelled,
        skipped: summary.skipped,
        pending: summary.pending,
        running: summary.running,
      },
    }
  }

  const touchItem = (record: InternalTaskRecord, key: string, update: ItemPatch): InternalItem | null => {
    if (isTerminal(record.status)) {
      return null
    }
    let item = record.items.get(key)
    if (!item) {
      if (record.itemOrder.length >= maxItemsPerTask) {
        record.itemsTruncated = true
        return null
      }
      item = {
        key,
        label: update.label ?? key,
        status: 'pending',
        error: null,
        attempts: 0,
        updatedAt: Date.now(),
      }
      record.items.set(key, item)
      record.itemOrder.push(key)
    }
    if (update.label !== undefined) item.label = update.label
    if (update.status !== undefined) item.status = update.status
    if (update.error !== undefined) item.error = update.error
    if (update.attempts !== undefined) item.attempts = update.attempts
    if (update.retriedBy !== undefined) item.retriedBy = update.retriedBy
    if (update.data !== undefined) item.data = { ...item.data, ...update.data }
    item.updatedAt = Date.now()
    record.updatedAt = item.updatedAt
    // Item counts just changed; a hydrated summary can no longer be trusted.
    record.itemSummary = null
    syncProgressFromItems(record)
    return item
  }

  const markRunningItem = (record: InternalTaskRecord, key: string, label?: string): void => {
    const item = record.items.get(key) ?? touchItem(record, key, { label })
    if (!item) return
    touchItem(record, key, { status: 'running', error: null, attempts: item.attempts + 1 })
  }

  const markFinishedItem = (
    record: InternalTaskRecord,
    key: string,
    status: TaskItemStatus,
    error: string | null,
    data?: Record<string, unknown>,
  ): void => {
    const existing = record.items.get(key)
    const attempts = existing && existing.attempts > 0 ? existing.attempts : 1
    touchItem(record, key, { status, error, attempts, ...(data ? { data } : {}) })
  }

  const defineItems = (record: InternalTaskRecord, inputs: readonly TaskItemInput[]): void => {
    if (isTerminal(record.status)) return
    const capped = inputs.slice(0, maxItemsPerTask)
    record.items.clear()
    record.itemOrder.length = 0
    record.itemsTruncated = inputs.length > capped.length
    for (const input of capped) {
      const key = input.key
      if (!key || record.items.has(key)) continue
      record.items.set(key, {
        key,
        label: input.label ?? key,
        status: 'pending',
        error: null,
        attempts: 0,
        updatedAt: Date.now(),
        ...(input.data ? { data: input.data } : {}),
      })
      record.itemOrder.push(key)
    }
    record.itemSummary = null
    record.itemSummary = summarize(record)
    record.progress = {
      current: 0,
      total: record.itemOrder.length,
      message: record.progress.message ?? '等待处理…',
      detail: {
        ...record.progress.detail,
        succeeded: 0,
        failed: 0,
        cancelled: 0,
        skipped: 0,
        pending: record.itemOrder.length,
        running: 0,
      },
    }
    record.updatedAt = Date.now()
    emitNow(record)
  }

  const finalizeUnreportedItems = (record: InternalTaskRecord): void => {
    for (const key of record.itemOrder) {
      const item = record.items.get(key)
      if (!item) continue
      if (item.status === 'pending' || item.status === 'running') {
        touchItem(record, key, { status: 'skipped', error: '未执行' })
      }
    }
  }

  const stopUnfinishedItems = (record: InternalTaskRecord): void => {
    for (const key of record.itemOrder) {
      const item = record.items.get(key)
      if (!item) continue
      if (item.status === 'running' || item.status === 'pending') {
        touchItem(record, key, { status: 'pending', error: '任务已停止，等待继续' })
      }
    }
  }

  const cancelUnfinishedItems = (record: InternalTaskRecord): void => {
    for (const key of record.itemOrder) {
      const item = record.items.get(key)
      if (!item) continue
      if (item.status === 'running' || item.status === 'pending') {
        touchItem(record, key, { status: 'cancelled', error: '任务已取消' })
      }
    }
  }

  // ------------------------------------------------------------- pause/abort

  const waitIfPaused = async (record: InternalTaskRecord): Promise<void> => {
    while (
      record.status === 'paused' &&
      !record.controller.signal.aborted &&
      !disposed
    ) {
      await new Promise<void>(resolve => {
        record.pauseWaiters.push(resolve)
      })
    }
    if (record.controller.signal.aborted || disposed) {
      throw makeAbortError(record.stopRequested ? '任务已停止' : '任务已取消')
    }
  }

  const throwIfAborted = (record: InternalTaskRecord): void => {
    if (record.controller.signal.aborted || disposed) {
      throw makeAbortError(record.stopRequested ? '任务已停止' : '任务已取消')
    }
  }

  // ----------------------------------------------------------------- hydrate

  const hydrate = async (): Promise<void> => {
    if (!ledger || hydrated || disposed) return
    const rows = await ledger.load().catch(() => [])
    if (disposed) return
    for (const row of rows) {
      if (tasks.has(row.id)) continue
      const status = row.status as TaskStatus
      const terminal = isTerminal(status)
      const now = Date.now()
      const items = new Map<string, InternalItem>()
      const order: string[] = []
      const persistedItems = Array.isArray(row.items) ? row.items : []
      for (const item of persistedItems) {
        if (!item || typeof item.key !== 'string') continue
        items.set(item.key, {
          key: item.key,
          label: typeof item.label === 'string' ? item.label : item.key,
          status: readItemStatus(item.status),
          error: typeof item.error === 'string' ? item.error : null,
          attempts: Number.isFinite(item.attempts) ? item.attempts : 0,
          updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : now,
          ...(item.retriedBy ? { retriedBy: item.retriedBy } : {}),
          ...(item.data ? { data: item.data } : {}),
        })
        order.push(item.key)
      }
      if (!terminal) {
        for (const item of items.values()) {
          if (item.status === 'running') {
            item.status = 'pending'
            item.error = '应用退出时执行中断'
          }
        }
      }
      const record: InternalTaskRecord = {
        id: row.id,
        scope: row.scope,
        queue: typeof row.queue === 'string' ? row.queue : `${row.scope}:default`,
        title: row.title,
        pausable: Boolean(row.pausable),
        cancellable: Boolean(row.cancellable),
        createdAt: Number.isFinite(row.createdAt) ? row.createdAt : now,
        controller: new AbortController(),
        ...(row.meta ? { meta: row.meta } : {}),
        ...(row.retry ? { retry: row.retry } : {}),
        ...(row.retryOf ? { retryOf: row.retryOf } : {}),
        status: terminal ? status : 'interrupted',
        progress:
          row.progress && typeof row.progress.current === 'number'
            ? row.progress
            : { current: 0, total: null, message: '已恢复' },
        startedAt: row.startedAt ?? null,
        updatedAt: row.updatedAt ?? now,
        finishedAt: terminal ? row.finishedAt ?? row.updatedAt ?? now : now,
        error: terminal ? row.error ?? null : '应用退出时任务未完成，可继续未完成项',
        pauseWaiters: [],
        throttleTimer: null,
        lastEmitAt: 0,
        items,
        itemOrder: order,
        itemSummary: readItemSummary(row.itemSummary),
        itemsTruncated: Boolean(row.itemsTruncated),
        stopRequested: false,
      }
      tasks.set(record.id, record)
      if (!terminal && record.status === 'interrupted') {
        record.progress = { ...record.progress, message: '应用退出时任务中断，可继续未完成项' }
      }
    }
    hydrated = true
    trimHistory()
    // Publish restored rows so an already-open monitor does not wait for its
    // next poll interval to show the previous session's history.
    for (const record of tasks.values()) {
      if (isTerminal(record.status) || record.status === 'interrupted') {
        runtime.events.emitEvent('tasks', toSnapshot(record))
        runtime.events.emitEvent(`tasks:${record.scope}`, toSnapshot(record))
      }
    }
    if (tasks.size > 0) schedulePersist()
  }

  const cancelPersistTimer = (): void => {
    if (persistTimer !== null) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
  }

  const flush = async (): Promise<void> => {
    cancelPersistTimer()
    if (!hydrated || !ledger) return
    await flushPersist()
  }

  const saveOnDispose = (): void => {
    if (ledger && hydrated) {
      const snapshot = serialize()
      persistChain = persistChain
        .catch(() => {})
        .then(() => ledger.save(snapshot))
        .catch(() => {})
    }
  }

  const store: TaskStore = {
    tasks,
    queues,
    activities,
    retryHandlers,
    isDisposed: () => disposed,
    markDisposed: () => {
      disposed = true
    },
    createRecord,
    requireRecord,
    deleteRecord,
    clearRecords: () => tasks.clear(),
    getQueue: getOrCreateQueue,
    trimHistory,
  }

  const items: ItemLedger = {
    summarize,
    hasRetryableItems,
    aggregateFailureCount,
    defineItems,
    touchItem,
    markRunningItem,
    markFinishedItem,
    finalizeUnreportedItems,
    stopUnfinishedItems,
    cancelUnfinishedItems,
  }

  const ports: TaskPorts = {
    emitNow,
    emitThrottled: scheduleThrottledEmit,
    emitCleared,
    schedulePersist,
    snapshot: toSnapshot,
    wakePauseWaiters,
    throwIfAborted,
    waitIfPaused,
  }

  return { store, items, ports, hydrate, flush, cancelPersistTimer, saveOnDispose }
}
