import * as fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import { defineAction, FolioError, type FolioRuntimeService, type FolioTasksService, type PluginStorageNamespace } from '@folio/base-contract'
import { z } from 'zod'
import { assertBatchRevision, batchInputSchema, batchLayoutSchema, buildBatchDocument, loadBatchTemplate, type BatchSnapshot } from './batch-document.js'
import { planBatchLayout } from './batch-layout.js'

const retryKind = 'tracedraw-batch'
const itemKey = 'document'

export function registerBatchActions(options: {
  runtime: FolioRuntimeService
  tasks?: FolioTasksService
  namespace: PluginStorageNamespace
  resolveStyleLibraryPath(): Promise<{ libraryPath: string }>
  open(buffer: Buffer, signal?: AbortSignal): Promise<void>
}): Array<() => void> {
  const { runtime, tasks, namespace } = options
  const snapshotPath = (id: string) => namespace.cachePath('batch-input', `${id}.json`)
  async function load(styleId: string) {
    const { libraryPath } = await options.resolveStyleLibraryPath()
    return loadBatchTemplate(libraryPath, styleId)
  }

  function enqueue(snapshot: BatchSnapshot, snapshotId: string, retryOf?: string) {
    if (!tasks) throw new FolioError('tasks_unavailable', '任务监控尚未加载。', 503)
    const handle = tasks.enqueue({
      scope: 'tracedraw',
      title: `TraceDraw 批量拼版（${snapshot.input.records.length} 组）`,
      queue: 'tracedraw-batch',
      concurrency: 1,
      pausable: true,
      cancellable: true,
      retry: { kind: retryKind, params: { snapshotId } },
      retryOf,
      run: async helpers => {
        helpers.items.define([{ key: itemKey, label: '单页图稿' }])
        await helpers.items.checkpoint()
        helpers.items.begin(itemKey)
        try {
          const { buffer } = await buildBatchDocument(snapshot, helpers)
          await helpers.items.checkpoint()
          await options.open(buffer, helpers.signal)
          helpers.items.succeed(itemKey)
          await fs.unlink(snapshotPath(snapshotId)).catch(() => {})
          return { count: snapshot.input.records.length }
        } catch (error) {
          if (!helpers.signal.aborted) helpers.items.fail(itemKey, error)
          throw error
        }
      },
    })
    void handle.done.catch(() => {})
    return handle.snapshot()
  }

  const disposers = [
    runtime.registerAction(defineAction({
      id: 'tracedraw.batch.preview',
      title: '预览 TraceDraw 单页拼版',
      tier: 'read',
      input: z.object({ styleId: z.string().min(1), layout: batchLayoutSchema, count: z.number().int().min(1).max(5000) }),
      run: async input => {
        const { frame, revision } = await load(input.styleId)
        return { ...planBatchLayout(frame, input.layout, input.count), revision }
      },
    })),
    runtime.registerAction(defineAction({
      id: 'tracedraw.batch.generate',
      title: '生成 TraceDraw 单页批量图稿',
      tier: 'modify',
      input: batchInputSchema,
      run: async (input, context) => {
        if (!tasks) throw new FolioError('tasks_unavailable', '任务监控尚未加载。', 503)
        const { template, revision } = await load(input.styleId)
        assertBatchRevision(input.revision, revision)
        const snapshotId = randomUUID()
        const directory = namespace.cachePath('batch-input')
        await fs.mkdir(directory, { recursive: true })
        const path = snapshotPath(snapshotId)
        const snapshot = { template, input }
        try {
          await setImmediate()
          context.signal?.throwIfAborted()
          await fs.writeFile(path, JSON.stringify(snapshot), { flag: 'wx', signal: context.signal })
          return enqueue(snapshot, snapshotId)
        } catch (error) {
          await fs.unlink(path).catch(() => {})
          throw error
        }
      },
    })),
  ]
  if (tasks) disposers.push(tasks.registerRetryHandler({
    kind: retryKind,
    async retry({ task }) {
      const id = z.uuid().parse(task.retry?.params?.snapshotId)
      const snapshot = JSON.parse(await fs.readFile(snapshotPath(id), 'utf8')) as BatchSnapshot
      return enqueue(snapshot, id, task.id)
    },
  }))
  return disposers
}

