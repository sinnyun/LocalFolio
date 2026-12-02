import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  FolioError,
  type FolioNativeService,
  type FolioProjectsHostService,
  type FolioRuntimeService,
  type FolioTasksService,
  type ProjectArchiveMetaInfo,
  type ProjectHostRecord,
  type TaskSnapshot,
} from '@folio/base-contract'
import { buildDefaultArchiveFileName, type ProjectArchiveService } from './archive-service.js'
import type { ArchiveToolManager } from './archive-tool.js'
import type {
  ArchiveMountSessionInfo,
  ArchiveSourceDisposal,
  ArchiveToolStatus,
} from './types.js'
import type { MountedArchiveHandle } from './zpaq-runner.js'

export interface ActiveMountEntry {
  readonly info: ArchiveMountSessionInfo
  readonly handle: MountedArchiveHandle
}

async function pruneEmptySourceDirectories(
  projectPath: string,
  relPaths: readonly string[],
): Promise<void> {
  const root = path.resolve(projectPath)
  const metaDir = path.resolve(root, '.folio-meta')
  const candidates = new Map<string, number>()
  for (const relPath of relPaths) {
    const parts = relPath.split('/').filter(Boolean)
    parts.pop()
    for (let depth = parts.length; depth > 0; depth -= 1) {
      if (parts[0]?.toLowerCase() === '.folio-meta') break
      const relDir = parts.slice(0, depth).join(path.sep)
      const absolute = path.resolve(root, relDir)
      const relative = path.relative(root, absolute)
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue
      if (absolute.toLowerCase() === metaDir.toLowerCase()) continue
      candidates.set(absolute, depth)
    }
  }
  const ordered = [...candidates].sort((a, b) => b[1] - a[1])
  for (const [directory] of ordered) {
    try {
      if ((await fsp.readdir(directory)).length === 0) await fsp.rmdir(directory)
    } catch {
      // Non-empty, inaccessible, or long-path directories are safely retained.
    }
  }
}

/**
 * `registerFeatureArchiveHost` 装配出的运行期句柄。各动作 / 任务模块只依赖本签名，
 * 不 import 组合根；`projectsHost` 必须是惰性读取（`ctx.inject` 会二次 attach）。
 */
export interface ArchiveHostContext {
  readonly runtime: FolioRuntimeService
  readonly tasks: FolioTasksService
  readonly native: FolioNativeService
  readonly toolManager: ArchiveToolManager
  readonly archiveService: ProjectArchiveService
  readonly mounts: Map<string, ActiveMountEntry>
  readonly projectsHost: FolioProjectsHostService | null
  requireProjectsHost(): FolioProjectsHostService
  attachProjectsHost(projectsHost: FolioProjectsHostService): () => void
  listActiveMountInfos(): ArchiveMountSessionInfo[]
  unmountProjectIfMounted(projectId: string): Promise<boolean>
  getStatusWithMounts(): Promise<ArchiveToolStatus>
}

export const requirePackTool = async (host: ArchiveHostContext) => {
  const binaryPath = await host.toolManager.requireActiveBinary()
  const toolStatus = await host.toolManager.getStatus()
  if (!toolStatus.supportsChunkBackup) {
    throw new FolioError(
      'archive_tool_outdated',
      `当前 zpaqfranz (${toolStatus.version ?? 'unknown'}) 版本过旧，不支持 -chunk 固定大小分卷（需 ≥ 65.11），请在「本地依赖检测」面板中一键更新`,
      400,
    )
  }
  return { binaryPath, settings: toolStatus.settings }
}

export const enqueueProjectPack = (
  host: ArchiveHostContext,
  projectsHost: FolioProjectsHostService,
  project: ProjectHostRecord,
  { binaryPath, settings }: Awaited<ReturnType<typeof requirePackTool>>,
  sourceDisposal: ArchiveSourceDisposal = settings.defaultSourceDisposal,
): TaskSnapshot => {
  const handle = host.tasks.enqueue({
    scope: 'projects',
    queue: 'archive-ops',
    concurrency: 1,
    pausable: false,
    cancellable: true,
    title: `分卷归档打包：${project.name}`,
    meta: { projectId: project.id, projectName: project.name, mode: 'archive-pack' },
    run: async helpers => {
      helpers.throwIfAborted()
      const currentSnapshot = await projectsHost.readProjectSnapshot(project.id)
      if (!currentSnapshot) {
        throw new FolioError('project_not_found', `项目清单不可用: ${project.name}`, 404)
      }
      if (currentSnapshot.archive?.mode === 'archived') {
        helpers.reportProgress({ current: 1, total: 1, message: '项目已归档，已跳过' })
        return { skipped: true }
      }
      await projectsHost.syncProject(project.id, helpers.signal)
      helpers.throwIfAborted()
      helpers.reportProgress({
        current: 5,
        total: 100,
        message: '步骤 1/4：预热项目全部 360px 缩略图与封面…',
      })

      const warmRes = await projectsHost.warmProjectThumbs(project.id, {
        signal: helpers.signal,
        hideMetaDir: settings.hideMetaDir,
        onProgress: (done, total, rel, failed) => {
          const pct = total > 0 ? 5 + Math.round((done / total) * 30) : 35
          helpers.reportProgress({
            current: pct,
            total: 100,
            message: `步骤 1/4：生成缩略图 (${done}/${total}) ${path.basename(rel)}`,
            detail: { succeeded: done - failed, failed },
          })
        },
      })
      const thumbProgress = {
        thumbsWarmed: warmRes.total - warmRes.failed,
        thumbsFailed: warmRes.failed,
      }

      helpers.throwIfAborted()
      const snapshot = await projectsHost.readProjectSnapshot(project.id)
      if (!snapshot) {
        throw new FolioError('project_not_found', `项目清单不可用: ${project.name}`, 404)
      }

      const archiveFileName =
        snapshot.archive?.archiveFileName || buildDefaultArchiveFileName(snapshot.name)
      const entries = await host.archiveService.collectTopLevelPackEntries(
        project.path,
        archiveFileName,
      )
      if (entries.length === 0) {
        throw new FolioError('archive_empty_source', '项目目录中没有可归档的原始文件', 400)
      }

      helpers.reportProgress({
        current: 35,
        total: 100,
        message: `步骤 2/4：正在按 ${settings.chunkSizeGb}GB/卷 去重打包为 ${archiveFileName}…`,
        detail: thumbProgress,
      })

      await host.archiveService.runner.add({
        binaryPath,
        projectPath: project.path,
        archiveFileName,
        entries,
        layout: 'backup-chunk',
        chunkSizeGb: settings.chunkSizeGb,
        compressionMethod: settings.compressionMethod,
        signal: helpers.signal,
        onProgress: (pct, line) => {
          const mapped = pct !== null ? 35 + Math.round(pct * 0.4) : 50
          helpers.reportProgress({
            current: Math.min(75, mapped),
            total: 100,
            message: `步骤 2/4：打包中 ${line}`,
            detail: thumbProgress,
          })
        },
      })

      helpers.throwIfAborted()
      helpers.reportProgress({
        current: 75,
        total: 100,
        message: '步骤 3/4：正在校验 .zpaq 分卷归档完整性…',
        detail: thumbProgress,
      })

      await host.archiveService.runner.test({
        binaryPath,
        projectPath: project.path,
        archiveFileName,
        signal: helpers.signal,
        onProgress: (pct, line) => {
          const mapped = pct !== null ? 75 + Math.round(pct * 0.15) : 82
          helpers.reportProgress({
            current: Math.min(90, mapped),
            total: 100,
            message: `步骤 3/4：校验中 ${line}`,
            detail: thumbProgress,
          })
        },
      })

      helpers.throwIfAborted()
      helpers.reportProgress({
        current: 92,
        total: 100,
        detail: thumbProgress,
        message:
          sourceDisposal === 'keep'
            ? '步骤 4/4：保存归档状态（保留源文件）…'
            : sourceDisposal === 'recycle'
              ? '步骤 4/4：正在将已归档源文件移入系统回收站…'
              : '步骤 4/4：正在清理已归档源文件…',
      })

      const artifacts = await host.archiveService.listArchiveArtifacts(
        project.path,
        archiveFileName,
      )
      if (artifacts.volumeFiles.length === 0) {
        throw new FolioError(
          'archive_missing',
          `未检测到已生成的归档分卷文件: ${archiveFileName}`,
          500,
        )
      }
      helpers.throwIfAborted()
      const now = Date.now()
      // Register the verified archive before any source cleanup. If Windows cannot
      // recycle a long-path file, the project must remain archived and retryable.
      const archiveMeta: ProjectArchiveMetaInfo = {
        mode: 'archived',
        engine: 'zpaqfranz',
        archiveFileName,
        archiveLayout: 'backup-chunk',
        chunkSizeGb: settings.chunkSizeGb,
        volumeCount: artifacts.volumeFiles.length,
        compressionMethod: settings.compressionMethod,
        archiveBytes: artifacts.totalBytes,
        originalBytes: snapshot.stats.totalBytes,
        archivedFileCount: snapshot.stats.fileCount,
        archivedAt: now,
        verifiedAt: now,
        sourceDisposal,
        versions: (snapshot.archive?.versions ?? 0) + 1,
        extractedFiles: snapshot.files.map(file => ({
          relPath: file.relPath,
          fingerprint: file.fingerprint,
          originalFingerprint: file.fingerprint,
          extractedAt: now,
        })),
      }
      await projectsHost.updateProjectArchiveMeta(project.id, archiveMeta, {
        hideMetaDir: settings.hideMetaDir,
      })

      let disposed = 0
      if (sourceDisposal !== 'keep') {
        // Recycle/delete leaf files independently. A single deep path must not abort
        // disposal of every other source entry in its top-level directory.
        disposed = await host.archiveService.disposeSourceEntries(
          project.path,
          snapshot.files.map(file => file.relPath),
          sourceDisposal,
        )
        await pruneEmptySourceDirectories(project.path, snapshot.files.map(file => file.relPath))
      }

      const retainedFiles: typeof archiveMeta.extractedFiles = []
      for (const file of snapshot.files) {
        const absolutePath = path.join(project.path, ...file.relPath.split('/'))
        try {
          const stat = await fsp.stat(absolutePath)
          if (stat.isFile()) {
            retainedFiles.push({
              relPath: file.relPath,
              fingerprint: file.fingerprint,
              originalFingerprint: file.fingerprint,
              extractedAt: now,
            })
          }
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          if (code !== 'ENOENT' && code !== 'ENOTDIR') {
            // If long-path stat itself fails, keep the entry tracked conservatively.
            retainedFiles.push({
              relPath: file.relPath,
              fingerprint: file.fingerprint,
              originalFingerprint: file.fingerprint,
              extractedAt: now,
            })
          }
        }
      }

      let metadataWarning = false
      let finalArchiveMeta = archiveMeta
      if (sourceDisposal !== 'keep' && retainedFiles.length !== archiveMeta.extractedFiles!.length) {
        try {
          const updatedArchiveMeta = {
            ...archiveMeta,
            extractedFiles: retainedFiles,
          }
          await projectsHost.updateProjectArchiveMeta(project.id, updatedArchiveMeta, {
            hideMetaDir: settings.hideMetaDir,
          })
          finalArchiveMeta = updatedArchiveMeta
        } catch {
          // The initial verified archive metadata is already durable and safe; it
          // conservatively tracks all original source fingerprints if this refresh fails.
          metadataWarning = true
        }
      }

      const retainedPaths = retainedFiles.map(file => file.relPath)
      const disposalWarning = sourceDisposal !== 'keep' && retainedPaths.length > 0
      const retainedDetails = retainedPaths.length > 0
        ? `\n仍留在项目中的 ${retainedPaths.length} 个源文件：\n${retainedPaths.slice(0, 200).map(file => `- ${file}`).join('\n')}${retainedPaths.length > 200 ? `\n…另有 ${retainedPaths.length - 200} 个路径未展开` : ''}`
        : ''

      helpers.reportProgress({
        current: 1,
        total: 1,
        message: disposalWarning
          ? `归档已校验并登记：${archiveFileName}；${retainedPaths.length} 个源文件未能清理，已保留并可手动处理后增量追加。缩略图预热 ${warmRes.warmed} 张，失败 ${warmRes.failed} 张。${retainedDetails}${metadataWarning ? '\n提示：清理状态未能写回清单，刷新后可能仍显示全部原文件。' : ''}`
          : `分卷归档完成：${archiveFileName}（共 ${artifacts.volumeFiles.length} 卷，缩略图预热 ${warmRes.warmed} 张，失败 ${warmRes.failed} 张）`,
        detail: {
          succeeded: 1,
          thumbsWarmed: thumbProgress.thumbsWarmed,
          thumbsFailed: thumbProgress.thumbsFailed,
        },
      })
      return { archive: finalArchiveMeta, disposed, retainedPaths, metadataWarning }
    },
  })

  return handle.snapshot()
}

export const isPackPending = (projectId: string, snapshots: readonly TaskSnapshot[]): boolean =>
  snapshots.some(task =>
    task.meta?.mode === 'archive-pack' &&
    task.meta.projectId === projectId &&
    (task.status === 'queued' || task.status === 'running' || task.status === 'paused'),
  )

export const enqueueArchiveThumbs = async (host: ArchiveHostContext, input: {
  readonly projectId: string
  readonly relPaths?: readonly string[]
  readonly retryOf?: string
}) => {
  const projectsHost = host.requireProjectsHost()
  const project = await projectsHost.resolveProject(input.projectId)
  const snapshot = await projectsHost.readProjectSnapshot(input.projectId)
  if (!project || !snapshot) throw new FolioError('project_not_found', '项目不存在', 404)
  if (snapshot.archive?.mode !== 'archived') {
    throw new FolioError('not_archived', '当前项目尚未归档', 400)
  }
  const filesByPath = new Map(snapshot.files.map(file => [file.relPath, file]))
  const requested = input.relPaths
    ? [...new Set(input.relPaths)]
    : snapshot.files.filter(file => file.thumbSupported).map(file => file.relPath)
  const selected = requested.map(relPath => {
    const file = filesByPath.get(relPath)
    if (!file?.thumbSupported) {
      throw new FolioError('invalid_thumb_target', `文件不在归档清单中或不支持缩略图: ${relPath}`, 400)
    }
    return file
  })
  const handle = host.tasks.enqueue({
    scope: 'projects',
    queue: 'archive-ops',
    concurrency: 1,
    pausable: true,
    cancellable: true,
    title: `归档内补缩略图：${project.name}`,
    retry: { kind: 'archive-thumbs', params: { projectId: project.id } },
    ...(input.retryOf ? { retryOf: input.retryOf } : {}),
    meta: { projectId: project.id, projectName: project.name, mode: 'archive-thumbs' },
    run: async helpers => {
      const current = await projectsHost.readProjectSnapshot(project.id)
      if (
        current?.archive?.mode !== 'archived' ||
        current.archive.versions !== snapshot.archive?.versions ||
        current.archive.archiveFileName !== snapshot.archive?.archiveFileName
      ) {
        throw new FolioError('archive_changed', '归档已变更，请刷新项目后重试', 409)
      }
      const archiveFileName = current.archive.archiveFileName
      const currentByPath = new Map(current.files.map(file => [file.relPath, file.thumbKey]))
      const { hideMetaDir } = await host.toolManager.getSettings()
      helpers.items.define(
        selected.map(file => ({ key: file.relPath, label: file.name })),
      )
      let succeeded = 0
      let failed = 0
      let lastError: string | null = null
      const succeededRelPaths: string[] = []
      const report = (message: string): void => {
        helpers.reportProgress({
          current: succeeded + failed,
          total: selected.length,
          message,
          detail: { succeeded, failed, lastError },
        })
      }

      for (const file of selected) {
        await helpers.items.checkpoint()
        report(`正在补图：${file.relPath}`)
        helpers.items.begin(file.relPath)
        try {
          if (currentByPath.get(file.relPath) !== file.thumbKey) {
            throw new Error('归档文件记录已变更')
          }
          const ready = await projectsHost.cacheProjectFileThumb(project.id, file, () =>
            host.archiveService.extractTemporaryThumbSource({
              projectPath: project.path,
              archiveFileName,
              relPath: file.relPath,
              signal: helpers.signal,
            }), { signal: helpers.signal, hideMetaDir })
          if (!ready) throw new Error('本机取图链路未生成缩略图')
          helpers.items.succeed(file.relPath)
          succeeded += 1
          succeededRelPaths.push(file.relPath)
        } catch (err) {
          helpers.throwIfAborted()
          const message = err instanceof Error ? err.message : String(err)
          helpers.items.fail(file.relPath, message)
          failed += 1
          lastError = `${file.relPath}：${message}`
        }
        report(`已处理 ${succeeded + failed}/${selected.length} 个文件`)
      }
      if (succeededRelPaths.length > 0) {
        host.runtime.events.emitEvent('thumbs:updated', {
          projectId: project.id,
          relPaths: succeededRelPaths,
        })
      }
      if (succeeded === 0 && lastError) {
        throw new FolioError('archive_thumbs_failed', lastError, 422)
      }
      return { succeeded, failed }
    },
  })
  return handle
}

export function createArchiveTasksDisposers(host: ArchiveHostContext): Array<() => void> {
  return [
    host.tasks.registerRetryHandler({
      kind: 'archive-thumbs',
      retry: ({ task, items, wholeTask }) => {
        const projectId =
          typeof task.retry?.params?.projectId === 'string'
            ? task.retry.params.projectId
            : typeof task.meta?.projectId === 'string'
              ? task.meta.projectId
              : ''
        if (!projectId) {
          throw new FolioError('task_retry_invalid', '归档补图任务缺少项目标识', 400)
        }
        return enqueueArchiveThumbs(host, {
          projectId,
          ...(!wholeTask && items.length > 0
            ? { relPaths: items.map(item => item.key) }
            : {}),
          retryOf: task.id,
        }).then(handle => handle.snapshot())
      },
    }),
  ]
}
