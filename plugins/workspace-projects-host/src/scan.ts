import fs from 'node:fs'
import path from 'node:path'
import {
  FolioError,
  type FolioLlmService,
  type FolioRuntimeService,
  type FolioTasksService,
  type FolioThumbsService,
  type JsonStore,
  type LibraryIndex,
  type LibraryRoot,
  type ProjectArchiveMetaInfo,
  type ProjectChangeSummary,
  type ProjectCheckResult,
  type ProjectDetailResult,
  type ProjectFileEntry,
  type ProjectHostRecord,
  type ProjectManifest,
  type ProjectSummary,
  type TaskRunHelpers,
  type TaskSnapshot,
  type TaskStatus,
} from '@folio/base-contract'
import { extractProjectMetadataWithLlm, type DshDefaultModelLike, type DshLlmLike } from './ai-extractor.js'
import type { AiPromptStore } from './ai-prompt-store.js'
import { computeProjectId } from './classify.js'
import { applyAiContent } from './layers.js'
import type { ProjectMetaStore } from './meta-store.js'
import {
  checkProjectChanges,
  discoverLibraryProjects,
  scanProjectDirectory,
  type ScanProjectResult,
} from './scanner-core.js'
import type { ProjectThumbService } from './thumb-service.js'

/** 扫描 / 索引层需要的服务（全部由组合根创建并持有释放权）。 */
export interface ScanServices {
  readonly runtime: FolioRuntimeService
  readonly tasks: FolioTasksService
  readonly thumbs: FolioThumbsService
  readonly indexStore: JsonStore<LibraryIndex>
  readonly metaStore: ProjectMetaStore
  readonly thumbService: ProjectThumbService
  readonly workerPath: string | null
}

export interface ScanDeps extends ScanServices {
  readonly readLlm: () => DshLlmLike | undefined
  readonly readDefaultModel: () => DshDefaultModelLike | undefined
  readonly readFolioLlm?: () => FolioLlmService | undefined
  readonly aiPromptStore: AiPromptStore
}
/** 扫描 / 索引层给上层的闭包助手。 */
export interface ScanHelpers {
  readonly resolveProjectById: (projectId: string) => Promise<ProjectSummary | null>
  readonly runScanInWorker: (
    projectPath: string,
    existingManifest: ProjectManifest | null,
    signal?: AbortSignal,
    onProgress?: (payload: unknown) => void,
  ) => Promise<ScanProjectResult>
  readonly runCheckInWorker: (
    projectPath: string,
    manifest: ProjectManifest,
    signal?: AbortSignal,
  ) => Promise<ProjectCheckResult>
  readonly ensureCoverThumbnail: (
    projectPath: string,
    manifest: ProjectManifest,
    signal?: AbortSignal,
    hideMetaDir?: boolean,
  ) => Promise<string | null>
  readonly upsertProjectsInIndex: (
    libraryId: string,
    libraryLastScannedAt: number | null,
    summaries: readonly ProjectSummary[],
    replaceLibraryProjects: boolean,
  ) => Promise<void>
  readonly enqueueLibraryScanTask: (library: LibraryRoot, mode: 'add' | 'rescan') => TaskSnapshot
  readonly syncSingleProject: (
    summary: ProjectSummary,
    signal?: AbortSignal,
  ) => Promise<ProjectDetailResult>
  readonly extractSingleProjectWithAi: (
    summary: ProjectSummary,
    opts: {
      readonly applyCover?: boolean
      readonly provider?: string
      readonly model?: string
      readonly signal?: AbortSignal
    },
  ) => Promise<{
    readonly detail: ProjectDetailResult
    readonly extracted: Awaited<ReturnType<typeof extractProjectMetadataWithLlm>>['extracted']
  }>
  readonly enqueueProjectThumbRetry: (input: {
    readonly projectId: string
    readonly relPaths?: readonly string[]
    readonly retryOf?: string
  }) => ReturnType<FolioTasksService['enqueue']>
}

export const EMPTY_CHANGE_SUMMARY: ProjectChangeSummary = { added: 0, modified: 0, removed: 0 }

export function resolveScannerWorkerPath(): string | null {
  const candidate = path.resolve(__dirname, 'scanner.worker.js')
  return fs.existsSync(candidate) ? candidate : null
}

function findCoverEntry(manifest: ProjectManifest): ProjectFileEntry | null {
  if (!manifest.coverRelPath) return null
  for (const group of manifest.groups) {
    const match = group.files.find(f => f.relPath === manifest.coverRelPath)
    if (match) return match
  }
  return null
}

export function collectValidThumbKeys(manifest: ProjectManifest): Set<string> {
  const keys = new Set<string>()
  for (const group of manifest.groups) {
    for (const file of group.files) {
      keys.add(file.thumbKey)
    }
  }
  return keys
}

export function buildProjectSummary(options: {
  readonly libraryId: string
  readonly projectPath: string
  readonly manifest: ProjectManifest
  readonly hasChanges: boolean
  readonly changeSummary: ProjectChangeSummary
  readonly missing: boolean
  readonly metaWritable: boolean
  readonly extractedUnmodified?: number
}): ProjectSummary {
  const {
    libraryId,
    projectPath,
    manifest,
    hasChanges,
    changeSummary,
    missing,
    metaWritable,
    extractedUnmodified = 0,
  } = options
  const coverEntry = findCoverEntry(manifest)
  return {
    id: manifest.projectId,
    libraryId,
    name: manifest.name,
    path: projectPath,
    coverRelPath: manifest.coverRelPath,
    coverFingerprint: coverEntry?.fingerprint ?? null,
    coverThumbKey: coverEntry?.thumbKey ?? null,
    tags: manifest.tags,
    summary: manifest.summary,
    projectType: manifest.projectType,
    fileCount: manifest.stats.fileCount,
    folderCount: manifest.stats.folderCount,
    totalBytes: manifest.stats.totalBytes,
    lastScannedAt: manifest.lastScannedAt,
    aiExtractedAt: manifest.aiExtractedAt,
    hasChanges,
    changeSummary,
    missing,
    metaWritable,
    archived: manifest.archive?.mode === 'archived',
    archiveBytes: manifest.archive?.mode === 'archived' ? manifest.archive.archiveBytes : null,
    archiveFileName: manifest.archive?.mode === 'archived' ? manifest.archive.archiveFileName : null,
    extractedUnmodified,
  }
}

export function toHostRecord(summary: ProjectSummary): ProjectHostRecord {
  return {
    id: summary.id,
    libraryId: summary.libraryId,
    name: summary.name,
    path: summary.path,
    fileCount: summary.fileCount,
    totalBytes: summary.totalBytes,
    archived: summary.archived,
    archiveBytes: summary.archiveBytes,
    archiveFileName: summary.archiveFileName,
  }
}

export function createProjectTaskProgress(
  helpers: TaskRunHelpers,
  targets: readonly { id: string; name: string }[],
) {
  const projects = targets.map(target => ({
    projectId: target.id,
    projectName: target.name,
    status: 'queued' as TaskStatus,
    error: undefined as string | undefined,
  }))
  let succeeded = 0
  let failed = 0
  const report = (message: string): void => {
    helpers.reportProgress({
      current: succeeded + failed,
      total: projects.length,
      message,
      detail: { succeeded, failed, projects: [...projects] },
    })
  }
  const setStatus = (index: number, status: TaskStatus, error?: unknown): void => {
    const project = projects[index]!
    projects[index] = {
      ...project,
      status,
      error: error === undefined ? undefined : error instanceof Error ? error.message : String(error),
    }
    if (status === 'completed') succeeded += 1
    if (status === 'failed') failed += 1
  }
  return { report, setStatus }
}

/**
 * 扫描 / 索引与项目同步层的闭包助手：worker 扫描、变更检测、封面缩略图、索引落库、
 * 库扫描任务，以及项目级同步 / AI 提取 / 缩略图重试任务。
 * 索引存储、任务队列、缩略图服务与 worker 路径由组合根创建，这里只借用不持有。
 */
export function createScanHelpers(deps: ScanDeps): ScanHelpers {
  const {
    runtime,
    tasks,
    thumbs,
    indexStore,
    metaStore,
    thumbService,
    workerPath,
    readLlm,
    readDefaultModel,
    readFolioLlm,
    aiPromptStore,
  } = deps
  const resolveProjectById = async (projectId: string): Promise<ProjectSummary | null> => {
    const idx = await indexStore.read()
    return idx.projects.find(p => p.id === projectId) ?? null
  }

  const runScanInWorker = async (
    projectPath: string,
    existingManifest: ProjectManifest | null,
    signal?: AbortSignal,
    onProgress?: (payload: unknown) => void,
  ): Promise<ScanProjectResult> => {
    const supportedThumbExts = thumbs.listSupportedExtensions()
    if (workerPath) {
      return tasks.runWorker<ScanProjectResult>({
        workerPath,
        input: { op: 'scan-project', projectPath, existingManifest, supportedThumbExts },
        signal,
        onProgress,
      })
    }
    return scanProjectDirectory(projectPath, existingManifest, onProgress, {
      supportedThumbExts,
    })
  }

  const runCheckInWorker = async (
    projectPath: string,
    manifest: ProjectManifest,
    signal?: AbortSignal,
  ): Promise<ProjectCheckResult> => {
    if (workerPath) {
      return tasks.runWorker<ProjectCheckResult>({
        workerPath,
        input: { op: 'check-changes', projectPath, manifest },
        signal,
      })
    }
    return checkProjectChanges(projectPath, manifest)
  }

  const ensureCoverThumbnail = async (
    projectPath: string,
    manifest: ProjectManifest,
    signal?: AbortSignal,
    hideMetaDir = true,
  ): Promise<string | null> => {
    const coverEntry = findCoverEntry(manifest)
    if (!coverEntry || !coverEntry.thumbSupported) return null
    const rendered = await thumbService.ensureProjectCover(
      projectPath,
      manifest.projectId,
      manifest.name,
      coverEntry,
      manifest.coverThumbFile,
      { signal, hideMetaDir },
    )
    return rendered?.fileName ?? null
  }

  const upsertProjectsInIndex = async (
    libraryId: string,
    libraryLastScannedAt: number | null,
    summaries: readonly ProjectSummary[],
    replaceLibraryProjects: boolean,
  ): Promise<void> => {
    await indexStore.update(curr => {
      const incomingIds = new Set(summaries.map(s => s.id))
      const keptProjects = curr.projects.filter(p => {
        if (replaceLibraryProjects && p.libraryId === libraryId) return false
        if (incomingIds.has(p.id)) return false
        return true
      })
      const nextProjects = [...keptProjects, ...summaries].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
      )
      const libraryCount = nextProjects.filter(p => p.libraryId === libraryId).length
      const nextLibraries = curr.libraries.map(lib =>
        lib.id === libraryId
          ? {
              ...lib,
              lastScannedAt: libraryLastScannedAt ?? lib.lastScannedAt,
              projectCount: libraryCount,
            }
          : lib,
      )
      return {
        version: 1,
        libraries: nextLibraries,
        projects: nextProjects,
      }
    })
  }

  const enqueueLibraryScanTask = (library: LibraryRoot, mode: 'add' | 'rescan'): TaskSnapshot => {
    const handle = tasks.enqueue({
      scope: 'projects',
      queue: 'projects-scan',
      concurrency: 2,
      pausable: true,
      cancellable: true,
      title: `${mode === 'add' ? '导入项目库' : '扫描变更'}：${library.name}`,
      meta: { libraryId: library.id, rootPath: library.rootPath, mode },
      run: async helpers => {
        helpers.throwIfAborted()
        helpers.reportProgress({ current: 0, total: null, message: '正在发现项目文件夹…' })
        const discovered = await discoverLibraryProjects(library.rootPath)
        const targets = discovered.map(item => ({ id: computeProjectId(item.path), name: item.name }))
        const total = targets.length
        const progress = createProjectTaskProgress(helpers, targets)
        const results: ProjectSummary[] = []
        let pendingFlush: ProjectSummary[] = []
        let lastInvalidateAt = 0

        for (let i = 0; i < discovered.length; i += 1) {
          helpers.throwIfAborted()
          await helpers.waitIfPaused()
          const item = discovered[i]!
          const projectId = targets[i]!.id

          progress.setStatus(i, 'running')
          progress.report(`扫描 (${i + 1}/${total})：${item.name}`)

          try {
            const existingManifest = await metaStore.readManifest(item.path, projectId)
            if (existingManifest) {
              const check = await runCheckInWorker(item.path, existingManifest, helpers.signal)
              const coverThumbFile = await ensureCoverThumbnail(
                item.path,
                existingManifest,
                helpers.signal,
              )
              const manifestWithThumb =
                coverThumbFile && coverThumbFile !== existingManifest.coverThumbFile
                  ? { ...existingManifest, coverThumbFile }
                  : existingManifest
              const summary = buildProjectSummary({
                libraryId: library.id,
                projectPath: item.path,
                manifest: manifestWithThumb,
                hasChanges: check.hasChanges,
                changeSummary: check.changeSummary,
                missing: check.missing,
                metaWritable: true,
              })
              results.push(summary)
              pendingFlush.push(summary)
            } else {
              const scanRes = await runScanInWorker(item.path, null, helpers.signal)
              const coverThumbFile = await ensureCoverThumbnail(
                item.path,
                scanRes.manifest,
                helpers.signal,
              )
              const finalManifest: ProjectManifest = {
                ...scanRes.manifest,
                projectId,
                name: item.name,
                coverThumbFile,
              }
              const writeRes = await metaStore.writeManifest(item.path, finalManifest)
              const summary = buildProjectSummary({
                libraryId: library.id,
                projectPath: item.path,
                manifest: finalManifest,
                hasChanges: false,
                changeSummary: EMPTY_CHANGE_SUMMARY,
                missing: false,
                metaWritable: writeRes.metaWritable,
              })
              results.push(summary)
              pendingFlush.push(summary)
            }
          } catch (err) {
            progress.setStatus(i, helpers.signal.aborted ? 'cancelled' : 'failed', err)
            progress.report(`扫描中止：${item.name}`)
            throw err
          }
          progress.setStatus(i, 'completed')

          const now = Date.now()
          if (now - lastInvalidateAt > 800 && pendingFlush.length > 0) {
            lastInvalidateAt = now
            await upsertProjectsInIndex(library.id, null, pendingFlush, false)
            pendingFlush = []
            runtime.events.emitInvalidate('projects', library.id)
          }
        }

        const completedAt = Date.now()
        await upsertProjectsInIndex(library.id, completedAt, results, true)
        runtime.events.emitInvalidate('projects', library.id)
        progress.report(`已完成 ${total} 个项目的扫描`)
        return { projectCount: results.length }
      },
    })
    return handle.snapshot()
  }

  const syncSingleProject = async (
    summary: ProjectSummary,
    signal?: AbortSignal,
  ): Promise<ProjectDetailResult> => {
    const existing = await metaStore.readManifest(summary.path, summary.id)
    const scanRes = await runScanInWorker(summary.path, existing, signal)
    const coverThumbFile = await ensureCoverThumbnail(summary.path, scanRes.manifest, signal)
    const finalManifest: ProjectManifest = {
      ...scanRes.manifest,
      projectId: summary.id,
      name: existing?.name ?? summary.name,
      coverThumbFile,
    }
    const writeRes = await metaStore.writeManifest(summary.path, finalManifest)
    if (finalManifest.archive?.mode !== 'archived') {
      await metaStore.pruneOrphanThumbs(
        summary.path,
        summary.id,
        collectValidThumbKeys(finalManifest),
      )
    }
    const nextSummary = buildProjectSummary({
      libraryId: summary.libraryId,
      projectPath: summary.path,
      manifest: finalManifest,
      hasChanges: false,
      changeSummary: EMPTY_CHANGE_SUMMARY,
      missing: false,
      metaWritable: writeRes.metaWritable,
    })
    await upsertProjectsInIndex(summary.libraryId, null, [nextSummary], false)
    runtime.events.emitInvalidate('projects', summary.id)
    return { summary: nextSummary, manifest: finalManifest }
  }

  const extractSingleProjectWithAi = async (
    summary: ProjectSummary,
    opts: {
      readonly applyCover?: boolean
      readonly provider?: string
      readonly model?: string
      readonly signal?: AbortSignal
    },
  ): Promise<{
    readonly detail: ProjectDetailResult
    readonly extracted: Awaited<ReturnType<typeof extractProjectMetadataWithLlm>>['extracted']
  }> => {
    let manifest = await metaStore.readManifest(summary.path, summary.id)
    if (!manifest) {
      const scanRes = await runScanInWorker(summary.path, null, opts.signal)
      manifest = { ...scanRes.manifest, projectId: summary.id, name: summary.name }
    }

    const promptOverrides = await aiPromptStore.readOverrides()
    const { extracted, trace } = await extractProjectMetadataWithLlm({
      llm: readLlm(),
      defaultModel: readDefaultModel(),
      folioLlm: readFolioLlm?.(),
      projectPath: summary.path,
      manifest,
      provider: opts.provider,
      model: opts.model,
      signal: opts.signal,
      promptOverrides,
      onTrace: async errOrSuccessTrace => {
        if (errOrSuccessTrace.status === 'error') {
          await metaStore.writeManifest(summary.path, {
            ...manifest,
            updatedAt: Date.now(),
            aiLastTrace: errOrSuccessTrace,
          })
          runtime.events.emitInvalidate('projects', summary.id)
        }
      },
    })

    const nextCoverRelPath =
      opts.applyCover !== false && extracted.recommendedCoverRelPath
        ? extracted.recommendedCoverRelPath
        : manifest.coverRelPath

    const now = Date.now()
    // AI 结果整层原子替换：人工标签/摘要/类型保持不动，扁平字段重新投影。
    const withAi = applyAiContent(
      manifest,
      extracted,
      { provider: trace.provider, model: trace.model },
      now,
    )
    const mergedManifest: ProjectManifest = {
      ...withAi,
      aiLastTrace: trace,
      coverRelPath: nextCoverRelPath,
    }
    const coverThumbFile = await ensureCoverThumbnail(
      summary.path,
      mergedManifest,
      opts.signal,
    )
    const finalManifest: ProjectManifest = {
      ...mergedManifest,
      coverThumbFile,
    }
    const writeRes = await metaStore.writeManifest(summary.path, finalManifest)
    const nextSummary = buildProjectSummary({
      libraryId: summary.libraryId,
      projectPath: summary.path,
      manifest: finalManifest,
      hasChanges: summary.hasChanges,
      changeSummary: summary.changeSummary,
      missing: summary.missing,
      metaWritable: writeRes.metaWritable,
    })
    await upsertProjectsInIndex(summary.libraryId, null, [nextSummary], false)
    runtime.events.emitInvalidate('projects', summary.id)
    return {
      detail: { summary: nextSummary, manifest: finalManifest },
      extracted,
    }
  }

  const enqueueProjectThumbRetry = (input: {
    readonly projectId: string
    readonly relPaths?: readonly string[]
    readonly retryOf?: string
  }) => {
    const requested = input.relPaths ? [...input.relPaths] : null
    return tasks.enqueue({
      scope: 'projects',
      queue: 'projects-thumbs',
      concurrency: 2,
      pausable: true,
      retry: {
        kind: 'projects-thumbs',
        params: { projectId: input.projectId },
      },
      ...(input.retryOf ? { retryOf: input.retryOf } : {}),
      title: requested
        ? `重试项目缩略图（${requested.length} 个文件）`
        : '重试项目全部缩略图',
      meta: {
        projectId: input.projectId,
        mode: 'projects-thumbs-retry',
        ...(requested ? {} : { wholeProject: true }),
      },
      run: async helpers => {
        const summary = await resolveProjectById(input.projectId)
        if (!summary) {
          throw new FolioError('project_not_found', '项目不存在', 404)
        }
        let manifest = await metaStore.readManifest(summary.path, summary.id)
        if (!manifest) {
          const scanRes = await runScanInWorker(summary.path, null, helpers.signal)
          manifest = { ...scanRes.manifest, projectId: summary.id, name: summary.name }
          await metaStore.writeManifest(summary.path, manifest)
        }
        const files = new Map(
          manifest.groups.flatMap(group => group.files).map(file => [file.relPath, file]),
        )
        const relPaths =
          requested ??
          manifest.groups
            .flatMap(group => group.files)
            .filter(file => file.thumbSupported)
            .map(file => file.relPath)
        helpers.items.define(
          relPaths.map(relPath => ({
            key: relPath,
            label: files.get(relPath)?.name ?? path.basename(relPath),
          })),
        )
        let succeeded = 0
        let failed = 0
        let lastError: string | null = null
        const succeededRelPaths: string[] = []
        for (const relPath of relPaths) {
          await helpers.items.checkpoint()
          const file = files.get(relPath)
          if (!file) {
            helpers.items.fail(relPath, '文件已不在项目清单中')
            failed += 1
            lastError = `${relPath}：文件已不在项目清单中`
            continue
          }
          helpers.items.begin(relPath)
          try {
            const rendered = await thumbService.ensureThumb(
              summary.path,
              summary.id,
              relPath,
              file.thumbKey,
              {
                signal: helpers.signal,
                hideMetaDir: true,
              },
            )
            if (!rendered || rendered.buffer.length === 0) {
              throw new Error('未生成缩略图')
            }
            helpers.items.succeed(relPath)
            succeeded += 1
            succeededRelPaths.push(relPath)
          } catch (err) {
            helpers.throwIfAborted()
            const message = err instanceof Error ? err.message : String(err)
            helpers.items.fail(relPath, message)
            failed += 1
            lastError = `${relPath}：${message}`
          }
        }
        if (succeededRelPaths.length > 0) {
          runtime.events.emitEvent('thumbs:updated', {
            projectId: input.projectId,
            relPaths: succeededRelPaths,
          })
        }
        if (succeeded === 0 && lastError) {
          throw new FolioError('projects_thumbs_failed', lastError, 422)
        }
        return { succeeded, failed }
      },
    })
  }

  return {
    resolveProjectById,
    runScanInWorker,
    runCheckInWorker,
    ensureCoverThumbnail,
    upsertProjectsInIndex,
    enqueueLibraryScanTask,
    syncSingleProject,
    extractSingleProjectWithAi,
    enqueueProjectThumbRetry,
  }
}
