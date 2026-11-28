import {
  type BoundedQueue,
  type FolioRuntimeService,
  type FolioTasksService,
  type WorkerRunOptions,
} from '@folio/base-contract'
import { createBoundedQueue } from './queue.js'
import { runNodeWorker } from './worker-runner.js'
import {
  createTaskCore,
  DEFAULT_HISTORY,
  DEFAULT_MAX_ITEMS,
  isTerminal,
} from './task-core.js'
import { createTaskRun } from './task-run.js'
import type { TaskLedger } from './task-ledger.js'

export interface CreateFolioTasksServiceOptions {
  readonly runtime: FolioRuntimeService
  readonly throttleMs?: number
  readonly maxHistory?: number
  readonly maxItemsPerTask?: number
  readonly ledger?: TaskLedger
  readonly persistDebounceMs?: number
}

export interface ManagedFolioTasksService extends FolioTasksService {
  /** Restores the persisted ledger. Resolves immediately when no ledger exists. */
  hydrate(): Promise<void>
  /** Writes the current ledger synchronously; used before plugin teardown. */
  flush(): Promise<void>
  dispose(): void
}

export function createFolioTasksService(
  options: CreateFolioTasksServiceOptions,
): ManagedFolioTasksService {
  const { runtime } = options
  const throttleMs = Math.max(20, options.throttleMs ?? 200)
  const maxHistory = Math.max(10, options.maxHistory ?? DEFAULT_HISTORY)
  const maxItemsPerTask = Math.max(50, options.maxItemsPerTask ?? DEFAULT_MAX_ITEMS)
  const persistDebounceMs = Math.max(100, options.persistDebounceMs ?? 600)
  const ledger = options.ledger

  const core = createTaskCore({
    runtime,
    ...(ledger ? { ledger } : {}),
    limits: { throttleMs, maxHistory, maxItemsPerTask, persistDebounceMs },
  })
  const run = createTaskRun({ store: core.store, items: core.items, ports: core.ports })

  return {
    hydrate: () => core.hydrate(),
    flush: () => core.flush(),

    createQueue(opts): BoundedQueue {
      return createBoundedQueue(opts)
    },
    runWorker<TOutput = unknown, TInput = unknown>(
      workerOpts: WorkerRunOptions<TInput>,
    ): Promise<TOutput> {
      return runNodeWorker<TOutput, TInput>(workerOpts)
    },
    ...run,
    dispose(): void {
      const { store, ports } = core
      if (store.isDisposed()) return
      store.markDisposed()
      core.cancelPersistTimer()
      core.saveOnDispose()
      for (const activity of store.activities.values()) {
        if (activity.timer) clearTimeout(activity.timer)
      }
      store.activities.clear()
      for (const record of store.tasks.values()) {
        if (record.throttleTimer !== null) {
          clearTimeout(record.throttleTimer)
          record.throttleTimer = null
        }
        if (!isTerminal(record.status)) {
          record.status = 'cancelled'
          record.controller.abort()
          ports.wakePauseWaiters(record)
        }
      }
      for (const queue of store.queues.values()) {
        queue.dispose()
      }
      store.queues.clear()
      store.retryHandlers.clear()
      store.clearRecords()
    },
  }
}
