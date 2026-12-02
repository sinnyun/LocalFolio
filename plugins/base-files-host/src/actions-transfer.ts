import path from 'node:path'
import { z } from 'zod'
import {
  defineAction,
  FolioError,
  type FolioRuntimeService,
  type FolioTasksService,
  type TaskSnapshot,
} from '@folio/base-contract'
import { normalizeBrowsePath } from './classify.js'
import { executeTransfer, planTransfer, type ConflictPolicy, type TransferMode } from './transfer.js'

export interface TransferActionOptions {
  readonly runtime: FolioRuntimeService
  readonly tasks?: FolioTasksService
}

interface EnqueueTransferInput {
  readonly sources: readonly string[]
  readonly destDir: string
  readonly mode: TransferMode
  readonly conflict: ConflictPolicy
  readonly retryOf?: string
}

const QUEUE_NAME = 'files-ops'
const RETRY_KIND = 'files-transfer'

function describeTitle(input: EnqueueTransferInput): string {
  const action = input.mode === 'copy' ? '复制' : '移动'
  const target = path.basename(input.destDir) || input.destDir
  return `${action} ${input.sources.length} 项到「${target}」`
}

export function enqueueTransferTask(
  options: TransferActionOptions,
  input: EnqueueTransferInput,
): TaskSnapshot {
  const { runtime } = options
  const tasks = options.tasks
  if (!tasks) {
    throw new FolioError('tasks_unavailable', '后台任务服务未就绪，无法执行复制或移动', 503)
  }
  const sources = input.sources.map(raw => normalizeBrowsePath(raw))
  const destDir = normalizeBrowsePath(input.destDir)
  const actionLabel = input.mode === 'copy' ? '复制' : '移动'

  const handle = tasks.enqueue({
    scope: 'files',
    queue: QUEUE_NAME,
    concurrency: 1,
    pausable: true,
    cancellable: true,
    title: describeTitle({ ...input, sources, destDir }),
    meta: {
      workspaceId: 'files',
      mode: 'file-transfer',
      transferMode: input.mode,
      destDir,
      sources,
    },
    retry: {
      kind: RETRY_KIND,
      params: { destDir, mode: input.mode, conflict: input.conflict, sources },
    },
    ...(input.retryOf ? { retryOf: input.retryOf } : {}),
    run: async helpers => {
      helpers.throwIfAborted()
      helpers.reportProgress({ current: 0, total: null, message: '准备中 · 检查文件与统计大小' })
      const plan = await planTransfer({
        sources,
        destDir,
        mode: input.mode,
        fastSameDeviceMove: true,
        checkpoint: () => helpers.items.checkpoint(),
        onMeasured: (done, total) => helpers.reportProgress({
          current: done,
          total,
          message: '准备中 · 已检查 ' + done + ' / ' + total + ' 项',
        }),
      })
      const valid = plan.items.map(item => item.path)
      const blocked = [...plan.blocked]

      if (valid.length === 0) {
        helpers.reportProgress({
          current: 0,
          total: 0,
          message: blocked.length > 0 ? '没有可处理的项' : '没有需要处理的项',
          detail: { blocked: blocked.length },
        })
        return { items: [], blocked, bytes: 0, files: 0, folders: 0, warnings: 0 }
      }

      helpers.items.define(
        valid.map(sourcePath => ({ key: sourcePath, label: path.basename(sourcePath) })),
      )

      const totalBytes = plan.complete ? plan.totalBytes : null
      let lastReportAt = 0
      const result = await executeTransfer({
        sources: valid,
        destDir,
        mode: input.mode,
        conflict: input.conflict,
        signal: helpers.signal,
        checkpoint: () => helpers.items.checkpoint(),
        totalBytesHint: totalBytes,
        onItemStart: sourcePath => {
          helpers.items.begin(sourcePath)
        },
        onProgress: progress => {
          const now = Date.now()
          if (now - lastReportAt < 120) return
          lastReportAt = now
          const currentFile = progress.currentFile ? path.basename(progress.currentFile) : ''
          helpers.reportProgress({
            current: progress.bytes,
            total: progress.totalBytes,
            message: currentFile
              ? `${actionLabel}中 (${progress.itemsDone}/${progress.itemsTotal})：${currentFile}`
              : `${actionLabel}中 (${progress.itemsDone}/${progress.itemsTotal})`,
            detail: { bytes: progress.bytes, totalBytes: progress.totalBytes },
          })
        },
        onItemFinished: item => {
          const key = item.sourcePath
          if (item.status === 'succeeded') {
            helpers.items.succeed(key, {
              targetPath: item.targetPath,
              bytes: item.bytes,
              files: item.files,
            })
          } else if (item.status === 'skipped') {
            helpers.items.skip(key, item.error ?? '已跳过')
          } else {
            helpers.items.fail(key, item.error ?? '处理失败', { targetPath: item.targetPath })
          }
          const targetDir = path.dirname(item.targetPath)
          runtime.events.emitInvalidate('files', targetDir)
          if (input.mode === 'move' && item.status !== 'failed') {
            runtime.events.emitInvalidate('files', path.dirname(item.sourcePath))
          }
        },
        onInvalidate: dirPath => runtime.events.emitInvalidate('files', dirPath),
      })

      runtime.events.emitInvalidate('files', destDir)
      const failed = result.items.filter(item => item.status === 'failed').length
      const skipped = result.items.filter(item => item.status === 'skipped').length
      helpers.reportProgress({
        current: result.items.length,
        total: result.items.length,
        message:
          failed > 0
            ? `${actionLabel}结束：成功 ${result.items.length - failed - skipped}，失败 ${failed}，跳过 ${skipped}`
            : `${actionLabel}完成：${result.items.length - skipped} 项，跳过 ${skipped}${blocked.length > 0 ? `，忽略 ${blocked.length}` : ''}`,
        detail: {
          bytes: result.bytes,
          files: result.files,
          folders: result.folders,
          warnings: result.warnings,
          failed,
          skipped,
          blocked: blocked.length,
        },
      })

      return { ...result, blocked }
    },
  })

  return handle.snapshot()
}

export function createTransferActionDisposers(options: TransferActionOptions): Array<() => void> {
  const { runtime, tasks } = options

  const disposers: Array<() => void> = [
    runtime.registerAction(
      defineAction({
        id: 'files.ops.planTransfer',
        title: '规划复制或移动并检测同名冲突',
        tier: 'read',
        input: z.object({
          sources: z.array(z.string().min(1)).min(1).max(200),
          destDir: z.string().min(1),
          mode: z.enum(['copy', 'move']),
          measureDirectories: z.boolean().optional(),
        }),
        run: async (input, context) =>
          planTransfer({
            checkpoint: async () => context.signal?.throwIfAborted(),
            sources: input.sources,
            destDir: input.destDir,
            mode: input.mode,
            measureDirectories: input.measureDirectories,
          }),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.transfer',
        title: '复制或移动文件（后台任务）',
        tier: 'modify',
        input: z.object({
          sources: z.array(z.string().min(1)).min(1).max(200),
          destDir: z.string().min(1),
          mode: z.enum(['copy', 'move']),
          conflict: z.enum(['overwrite', 'skip', 'rename']).default('rename'),
        }),
        run: async input => ({
          task: enqueueTransferTask(options, {
            sources: input.sources,
            destDir: input.destDir,
            mode: input.mode,
            conflict: input.conflict,
          }),
        }),
      }),
    ),
  ]

  if (tasks) {
    disposers.push(
      tasks.registerRetryHandler({
        kind: RETRY_KIND,
        retry: ({ task, items, wholeTask }) => {
          const params = task.retry?.params
          const destDir = typeof params?.destDir === 'string' ? params.destDir : ''
          const mode = params?.mode === 'move' ? 'move' : 'copy'
          const conflict: ConflictPolicy =
            params?.conflict === 'overwrite' || params?.conflict === 'skip'
              ? params.conflict
              : 'rename'
          const allSources = Array.isArray(params?.sources)
            ? params.sources.filter((item): item is string => typeof item === 'string')
            : []
          if (!destDir || allSources.length === 0) {
            throw new FolioError('task_retry_invalid', '复制任务缺少重试参数', 400)
          }
          const sources =
            wholeTask || items.length === 0 ? allSources : items.map(item => item.key)
          if (sources.length === 0) return null
          return enqueueTransferTask(options, {
            sources,
            destDir,
            mode,
            conflict,
            retryOf: task.id,
          })
        },
      }),
    )
  }

  return disposers
}
