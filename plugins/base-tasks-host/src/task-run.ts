import {
  FolioError,
  type TaskActivityOptions,
  type TaskEnqueueOptions,
  type TaskHandle,
  type TaskItem,
  type TaskItemPage,
  type TaskItemQuery,
  type TaskItemReporter,
  type TaskRunHelpers,
  type TaskRetryHandler,
  type TaskRetryResult,
  type TaskSnapshot,
} from '@folio/base-contract'
import {
  ACTIVITY_IDLE_MS,
  isTerminal,
  makeAbortError,
  RETRYABLE_ITEM_STATUSES,
  toErrorMessage,
  type InternalItem,
  type InternalTaskRecord,
  type ItemLedger,
  type TaskPorts,
  type TaskStore,
} from './task-core.js'

export interface TaskRunDeps {
  readonly store: TaskStore
  readonly items: ItemLedger
  readonly ports: TaskPorts
}

export interface TaskRunApi {
  enqueue<T = unknown>(opts: TaskEnqueueOptions<T>): TaskHandle<T>
  observe<T>(opts: TaskActivityOptions<T>, operation: () => Promise<T>): Promise<T>
  listTasks(scope?: string): readonly TaskSnapshot[]
  getTask(id: string): TaskSnapshot | undefined
  listTaskItems(taskId: string, query?: TaskItemQuery): TaskItemPage
  pauseTask(id: string): TaskSnapshot
  resumeTask(id: string): Promise<TaskSnapshot>
  stopTask(id: string): TaskSnapshot
  cancelTask(id: string): TaskSnapshot
  retryTaskItems(taskId: string, itemKeys?: readonly string[]): Promise<TaskRetryResult>
  registerRetryHandler(handler: TaskRetryHandler): () => void
  clearFinished(scope?: string): number
}

export function createTaskRun(deps: TaskRunDeps): TaskRunApi {
  const { store, items, ports } = deps

  // ------------------------------------------------------------------ observe

  const observe = async <T>(
    opts: TaskActivityOptions<T>,
    operation: () => Promise<T>,
  ): Promise<T> => {
    if (store.isDisposed()) return operation()
    const key = JSON.stringify([opts.scope, opts.key])
    let group = store.activities.get(key)
    const isNew = !group
    if (!group) {
      const record = store.createRecord(
        { ...opts, pausable: false, cancellable: false },
        `activity:${opts.key}`,
      )
      record.status = 'running'
      record.startedAt = record.createdAt
      group = { record, total: 0, succeeded: 0, failed: 0, cancelled: 0, lastError: null, timer: null }
      store.activities.set(key, group)
    }
    const activity = group
    const { record } = activity
    if (activity.timer) clearTimeout(activity.timer)
    activity.timer = null
    activity.total += 1

    const itemKey = opts.item?.trim()
    if (itemKey) items.markRunningItem(record, itemKey, itemKey)

    const updateProgress = (message?: string): void => {
      const { total, succeeded, failed, cancelled } = activity
      record.updatedAt = Date.now()
      record.progress = {
        current: succeeded + failed + cancelled,
        total,
        message,
        detail: { succeeded, failed, cancelled, lastError: activity.lastError },
      }
    }
    updateProgress(opts.item)
    if (isNew) ports.emitNow(record)
    else ports.emitThrottled(record)

    try {
      const result = await operation()
      if (opts.signal?.aborted) activity.cancelled += 1
      else if (!opts.isSuccessful || opts.isSuccessful(result)) activity.succeeded += 1
      else {
        activity.failed += 1
        activity.lastError = opts.item ? `${opts.item}：未生成结果` : '未生成结果'
      }
      if (itemKey) {
        if (opts.signal?.aborted) items.markFinishedItem(record, itemKey, 'cancelled', '已取消')
        else if (!opts.isSuccessful || opts.isSuccessful(result)) {
          items.markFinishedItem(record, itemKey, 'succeeded', null)
        } else {
          items.markFinishedItem(record, itemKey, 'failed', '未生成结果')
        }
      }
      return result
    } catch (err) {
      if (opts.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        activity.cancelled += 1
        if (itemKey) items.markFinishedItem(record, itemKey, 'cancelled', '已取消')
      } else {
        activity.failed += 1
        activity.lastError = toErrorMessage(err)
        if (itemKey) items.markFinishedItem(record, itemKey, 'failed', activity.lastError)
      }
      throw err
    } finally {
      if (!store.isDisposed()) {
        updateProgress(opts.item)
        ports.emitThrottled(record)
        if (record.progress.current === activity.total) {
          activity.timer = setTimeout(() => {
            store.activities.delete(key)
            record.status =
              activity.succeeded > 0 ? 'completed' : activity.failed > 0 ? 'failed' : 'cancelled'
            record.error = record.status === 'failed' ? activity.lastError : null
            record.updatedAt = Date.now()
            record.finishedAt = record.updatedAt
            ports.emitNow(record)
            store.trimHistory()
          }, ACTIVITY_IDLE_MS)
          activity.timer.unref?.()
        }
      }
    }
  }

  // ------------------------------------------------------------------- items

  const createItemReporter = (record: InternalTaskRecord): TaskItemReporter => ({
    define: inputs => items.defineItems(record, inputs),
    begin: key => {
      items.markRunningItem(record, key)
      ports.emitThrottled(record)
    },
    succeed: (key, data) => {
      items.markFinishedItem(record, key, 'succeeded', null, data)
      ports.emitThrottled(record)
    },
    fail: (key, error, data) => {
      items.markFinishedItem(record, key, 'failed', toErrorMessage(error), data)
      ports.emitThrottled(record)
    },
    cancel: (key, reason) => {
      items.markFinishedItem(record, key, 'cancelled', reason ?? '已取消')
      ports.emitThrottled(record)
    },
    skip: (key, reason) => {
      items.markFinishedItem(record, key, 'skipped', reason ?? '已跳过')
      ports.emitThrottled(record)
    },
    update: (key, patch) => {
      const existing = record.items.get(key)
      if (!existing) return
      items.touchItem(record, key, {
        ...(patch.label !== undefined ? { label: patch.label } : {}),
        ...(patch.error !== undefined ? { error: patch.error } : {}),
        ...(patch.data !== undefined ? { data: patch.data } : {}),
      })
      ports.emitThrottled(record)
    },
    summary: () => items.summarize(record),
    checkpoint: async () => {
      ports.throwIfAborted(record)
      await ports.waitIfPaused(record)
      ports.throwIfAborted(record)
    },
  })

  // ------------------------------------------------------------------ enqueue

  const enqueue = <T = unknown>(opts: TaskEnqueueOptions<T>): TaskHandle<T> => {
    if (store.isDisposed()) {
      throw new FolioError('tasks_disposed', '任务调度器已停止', 503)
    }
    const queueName = opts.queue?.trim() || `${opts.scope}:default`
    const queue = store.getQueue(queueName, opts.concurrency ?? 4)
    const record = store.createRecord(opts, queueName)
    ports.emitNow(record)

    const done = queue
      .enqueue<T>(async queueSignal => {
        const onQueueAbort = (): void => {
          record.controller.abort()
          ports.wakePauseWaiters(record)
        }
        queueSignal.addEventListener('abort', onQueueAbort, { once: true })

        try {
          if (record.controller.signal.aborted) {
            throw makeAbortError()
          }
          if (record.status === 'paused') {
            await ports.waitIfPaused(record)
          }

          record.startedAt = Date.now()
          record.updatedAt = record.startedAt
          record.status = 'running'
          ports.emitNow(record)

          const helpers: TaskRunHelpers = {
            taskId: record.id,
            signal: record.controller.signal,
            isPaused: () => record.status === 'paused',
            throwIfAborted: () => ports.throwIfAborted(record),
            waitIfPaused: () => ports.waitIfPaused(record),
            items: createItemReporter(record),
            reportProgress: progress => {
              if (isTerminal(record.status)) return
              record.progress = progress
              record.updatedAt = Date.now()
              if (record.items.size > 0 && progress.total !== null) {
                const summary = items.summarize(record)
                record.itemSummary = summary
                record.progress = {
                  ...progress,
                  detail: {
                    ...progress.detail,
                    succeeded: summary.succeeded,
                    failed: summary.failed,
                    cancelled: summary.cancelled,
                    skipped: summary.skipped,
                    pending: summary.pending,
                    running: summary.running,
                  },
                }
              }
              ports.emitThrottled(record)
            },
          }

          const result = await opts.run(helpers)
          if (record.stopRequested || record.controller.signal.aborted) {
            throw makeAbortError('任务已停止')
          }

          items.finalizeUnreportedItems(record)
          record.status = 'completed'
          record.updatedAt = Date.now()
          record.finishedAt = record.updatedAt
          if (record.progress.total !== null) {
            record.progress = {
              ...record.progress,
              current: record.progress.total,
            }
          }
          ports.emitNow(record)
          store.trimHistory()
          return result
        } catch (err) {
          if (isTerminal(record.status)) {
            throw err
          }
          const isAbort =
            record.controller.signal.aborted ||
            (err instanceof Error && err.name === 'AbortError')
          record.updatedAt = Date.now()
          record.finishedAt = record.updatedAt
          if (record.stopRequested) {
            items.stopUnfinishedItems(record)
            record.status = 'stopped'
            record.error = null
          } else if (isAbort) {
            record.status = 'cancelled'
            record.error = null
          } else {
            const message = toErrorMessage(err)
            // The run body is gone; anything still marked running failed with it.
            for (const key of record.itemOrder) {
              const item = record.items.get(key)
              if (item?.status === 'running') {
                items.markFinishedItem(record, key, 'failed', `任务失败：${message}`)
              }
            }
            record.status = 'failed'
            record.error = message
          }
          ports.emitNow(record)
          store.trimHistory()
          throw err
        } finally {
          queueSignal.removeEventListener('abort', onQueueAbort)
        }
      }, record.controller.signal)

    // Ensure unhandled rejection doesn't crash Node when callers fire-and-forget enqueue()
    done.catch(() => {})

    return {
      id: record.id,
      done,
      snapshot: () => ports.snapshot(record),
    }
  }

  // ------------------------------------------------------------------- retry

  const selectRetryItems = (
    record: InternalTaskRecord,
    itemKeys?: readonly string[],
    includePending = false,
  ): InternalItem[] => {
    const wanted = itemKeys ? new Set(itemKeys) : null
    const selected: InternalItem[] = []
    for (const key of record.itemOrder) {
      const item = record.items.get(key)
      if (!item) continue
      if (!RETRYABLE_ITEM_STATUSES.has(item.status)) continue
      if (!wanted && !includePending && item.status === 'pending') continue
      if (wanted && !wanted.has(key)) continue
      selected.push(item)
    }
    return selected
  }

  const retryItems = async (
    taskId: string,
    itemKeys: readonly string[] | undefined,
    includePending: boolean,
  ): Promise<TaskRetryResult> => {
    const record = store.requireRecord(taskId)
    if (!record.retry) {
      throw new FolioError('task_not_retryable', '该任务未登记可重试项', 400)
    }
    const handler = store.retryHandlers.get(record.retry.kind)
    if (!handler) {
      throw new FolioError(
        'task_retry_unavailable',
        `重试处理器未注册: ${record.retry.kind}`,
        503,
      )
    }
    const selected = selectRetryItems(
      record,
      itemKeys,
      includePending || isTerminal(record.status),
    )
    if (selected.length === 0) {
      const failedCount = items.aggregateFailureCount(record)
      // Older activities persisted only aggregate counters. When the producer
      // registered a retry handler, let it retry its whole scope instead of
      // pretending there is nothing to do.
      if (!itemKeys && failedCount > 0) {
        const retried = await handler.retry({
          task: ports.snapshot(record),
          items: [],
          wholeTask: true,
        })
        const wholeTask =
          retried && typeof retried === 'object' && typeof (retried as TaskSnapshot).id === 'string'
            ? (retried as TaskSnapshot)
            : null
        return {
          task: wholeTask,
          source: ports.snapshot(record),
          retried: wholeTask ? failedCount : 0,
        }
      }
      return { task: null, retried: 0 }
    }
    const result = await handler.retry({
      task: ports.snapshot(record),
      items: selected.map(item => ({
        key: item.key,
        label: item.label,
        status: item.status,
        error: item.error,
        attempts: item.attempts,
        updatedAt: item.updatedAt,
        ...(item.retriedBy ? { retriedBy: item.retriedBy } : {}),
        ...(item.data ? { data: item.data } : {}),
      })),
    })
    const nextTask =
      result && typeof result === 'object' && typeof (result as TaskSnapshot).id === 'string'
        ? (result as TaskSnapshot)
        : null
    if (nextTask) {
      for (const item of selected) {
        item.retriedBy = nextTask.id
        item.updatedAt = Date.now()
      }
      record.updatedAt = Date.now()
      ports.emitNow(record)
    }
    return { task: nextTask, source: ports.snapshot(record), retried: selected.length }
  }

  return {
    enqueue,
    observe,
    listTasks(scope?: string): readonly TaskSnapshot[] {
      const list = Array.from(store.tasks.values())
        .filter(t => !scope || t.scope === scope)
        .sort((a, b) => b.createdAt - a.createdAt)
      return list.map(record => ports.snapshot(record))
    },
    getTask(id: string): TaskSnapshot | undefined {
      const record = store.tasks.get(id)
      return record ? ports.snapshot(record) : undefined
    },
    listTaskItems(taskId: string, query: TaskItemQuery = {}): TaskItemPage {
      const record = store.requireRecord(taskId)
      const status = query.status ?? 'all'
      const filtered: TaskItem[] = []
      for (const key of record.itemOrder) {
        const item = record.items.get(key)
        if (!item) continue
        if (status === 'unfinished') {
          if (!RETRYABLE_ITEM_STATUSES.has(item.status)) continue
        } else if (status !== 'all' && item.status !== status) {
          continue
        }
        filtered.push({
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
      const offset = Math.max(0, Math.round(query.offset ?? 0))
      const limit = Math.max(1, Math.min(1000, Math.round(query.limit ?? 200)))
      return {
        taskId,
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
        summary: items.summarize(record),
        truncated: record.itemsTruncated,
      }
    },
    pauseTask(id: string): TaskSnapshot {
      const record = store.requireRecord(id)
      if (!record.pausable) {
        throw new FolioError('task_not_pausable', '该任务不支持暂停', 400)
      }
      if (isTerminal(record.status)) {
        return ports.snapshot(record)
      }
      record.status = 'paused'
      record.updatedAt = Date.now()
      ports.emitNow(record)
      return ports.snapshot(record)
    },
    async resumeTask(id: string): Promise<TaskSnapshot> {
      const record = store.requireRecord(id)
      if (record.status === 'paused') {
        record.status = record.startedAt === null ? 'queued' : 'running'
        record.updatedAt = Date.now()
        ports.wakePauseWaiters(record)
        ports.emitNow(record)
        return ports.snapshot(record)
      }
      if (record.status === 'stopped' || record.status === 'interrupted') {
        const result = await retryItems(id, undefined, true)
        if (result.retried === 0) {
          throw new FolioError(
            'task_not_resumable',
            '该任务没有可继续的未完成项，或重试处理器未注册',
            400,
          )
        }
        return ports.snapshot(record)
      }
      return ports.snapshot(record)
    },
    stopTask(id: string): TaskSnapshot {
      const record = store.requireRecord(id)
      if (!record.cancellable) {
        throw new FolioError('task_not_stoppable', '该任务不支持停止', 400)
      }
      if (isTerminal(record.status)) {
        return ports.snapshot(record)
      }
      record.stopRequested = true
      record.controller.abort()
      ports.wakePauseWaiters(record)
      items.stopUnfinishedItems(record)
      record.status = 'stopped'
      record.updatedAt = Date.now()
      record.finishedAt = record.updatedAt
      record.error = null
      ports.emitNow(record)
      store.trimHistory()
      return ports.snapshot(record)
    },
    cancelTask(id: string): TaskSnapshot {
      const record = store.requireRecord(id)
      if (!record.cancellable) {
        throw new FolioError('task_not_cancellable', '该任务不支持取消', 400)
      }
      if (isTerminal(record.status)) {
        return ports.snapshot(record)
      }
      record.stopRequested = false
      record.controller.abort()
      ports.wakePauseWaiters(record)
      items.cancelUnfinishedItems(record)
      record.status = 'cancelled'
      record.updatedAt = Date.now()
      record.finishedAt = record.updatedAt
      ports.emitNow(record)
      store.trimHistory()
      return ports.snapshot(record)
    },
    retryTaskItems(taskId: string, itemKeys?: readonly string[]): Promise<TaskRetryResult> {
      return retryItems(taskId, itemKeys, false)
    },
    registerRetryHandler(handler: TaskRetryHandler): () => void {
      store.retryHandlers.set(handler.kind, handler)
      return () => {
        if (store.retryHandlers.get(handler.kind) === handler) {
          store.retryHandlers.delete(handler.kind)
        }
      }
    },
    clearFinished(scope?: string): number {
      let cleared = 0
      for (const [id, record] of store.tasks.entries()) {
        if (scope && record.scope !== scope) continue
        if (!isTerminal(record.status)) continue
        // Stopped / interrupted tasks still carry unfinished items that the
        // monitor can continue; never let a history cleanup discard that work.
        if (
          (record.status === 'stopped' || record.status === 'interrupted') &&
          items.hasRetryableItems(record) &&
          Boolean(record.retry) &&
          store.retryHandlers.has(record.retry?.kind ?? '')
        ) {
          continue
        }
        store.deleteRecord(id)
        cleared += 1
      }
      if (cleared > 0) {
        ports.emitCleared(scope)
        ports.schedulePersist()
      }
      return cleared
    },
  }
}
