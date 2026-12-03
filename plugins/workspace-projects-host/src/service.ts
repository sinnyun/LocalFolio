import fs from 'node:fs/promises'
import path from 'node:path'
import {
  FolioError,
  type FolioFsService,
  type FolioProjectsHostService,
  type ProjectArchiveMetaInfo,
  type ProjectChangeSummary,
  type ProjectFileResolveContext,
  type ProjectFileResolver,
  type ProjectHostManifestSnapshot,
  type ProjectHostRecord,
  type ProjectArchivedLiveFileItem,
  type ProjectManifest,
  type ProjectCanvasSnapshot,
  type ProjectSummary,
} from '@folio/base-contract'
import {
  buildEntriesForRelPaths,
  classifyArchivedLiveFiles,
  mergeDeltaFilesIntoManifest,
} from './scanner-core.js'
import {
  EMPTY_CHANGE_SUMMARY,
  buildProjectSummary,
  toHostRecord,
  type ScanDeps,
  type ScanHelpers,
} from './scan.js'
import {
  buildProjectDirectoryListing,
  resolveProjectFileForPurpose,
  toProjectRelativePath,
} from './project-browse.js'
import { computeProjectId, normalizeProjectPath } from './classify.js'
import {
  createCanvasThumbRouteHandler,
  createProjectMediaRouteHandler,
  createProjectThumbRouteHandler,
} from './thumb-service.js'

/** 路由与 `folioProjectsHost` 实现层需要的服务与扫描 / 同步助手。 */
export interface ProjectsServiceDeps extends ScanDeps, ScanHelpers {
  readonly fs?: FolioFsService
  readonly fileResolvers: Map<string, ProjectFileResolver>
  readonly getSortedResolvers: () => ProjectFileResolver[]
  readonly canvasRoots: Map<string, string>
  readonly canvasLiveFiles: Map<string, ReadonlyMap<string, ProjectArchivedLiveFileItem>>
}

export function normalizeArchiveMeta(
  archive: ProjectArchiveMetaInfo | null | undefined,
): ProjectManifest['archive'] {
  if (!archive) return null
  return {
    mode: archive.mode,
    engine: archive.engine,
    archiveFileName: archive.archiveFileName,
    ...(archive.archiveLayout ? { archiveLayout: archive.archiveLayout } : {}),
    ...(archive.chunkSizeGb !== undefined ? { chunkSizeGb: archive.chunkSizeGb } : {}),
    ...(archive.volumeCount !== undefined ? { volumeCount: archive.volumeCount } : {}),
    ...(archive.compressionMethod ? { compressionMethod: archive.compressionMethod } : {}),
    archiveBytes: archive.archiveBytes,
    originalBytes: archive.originalBytes,
    archivedFileCount: archive.archivedFileCount,
    archivedAt: archive.archivedAt,
    // 服务接口接受「可省字段」的传入形状，落盘形状要求齐全，因此在这里显式补默认值。
    verifiedAt: archive.verifiedAt ?? null,
    sourceDisposal: archive.sourceDisposal,
    versions: archive.versions ?? 1,
    extractedFiles: (archive.extractedFiles ?? []).map(item => ({
      relPath: item.relPath,
      fingerprint: item.fingerprint,
      originalFingerprint: item.originalFingerprint,
      extractedAt: item.extractedAt,
    })),
  }
}

async function resolveCanvasProjectSummary(
  deps: Pick<ProjectsServiceDeps, 'canvasRoots' | 'metaStore'>,
  projectId: string,
): Promise<ProjectSummary | null> {
  const canvasRoot = deps.canvasRoots.get(projectId)
  if (!canvasRoot) return null
  const manifest = await deps.metaStore.readManifest(canvasRoot, projectId)
  if (!manifest) return null
  return buildProjectSummary({
    libraryId: '',
    projectPath: canvasRoot,
    manifest,
    hasChanges: false,
    changeSummary: EMPTY_CHANGE_SUMMARY,
    missing: false,
    metaWritable: true,
  })
}

function createBrowseProjectResolver(
  deps: Pick<ProjectsServiceDeps, 'resolveProjectById' | 'canvasRoots' | 'metaStore'>,
): (projectId: string) => Promise<ProjectSummary | null> {
  return async projectId => {
    const indexed = await deps.resolveProjectById(projectId)
    const canvasRoot = deps.canvasRoots.get(projectId)
    if (
      indexed &&
      (!canvasRoot ||
        normalizeProjectPath(canvasRoot).toLowerCase() ===
          normalizeProjectPath(indexed.path).toLowerCase())
    ) {
      return indexed
    }
    return (await resolveCanvasProjectSummary(deps, projectId)) ?? indexed
  }
}

/** 两个只读路由：项目缩略图与归档 / 文件媒体流。 */
export function registerProjectsRoutes(deps: ProjectsServiceDeps): (() => void)[] {
  const {
    runtime,
    fs: fsService,
    metaStore,
    thumbService,
    getSortedResolvers,
    canvasRoots,
    canvasLiveFiles,
  } = deps
  const resolveBrowseProject = createBrowseProjectResolver(deps)

  return [
    runtime.registerRoute(
      'GET',
      '/projects/canvas-thumb',
      createCanvasThumbRouteHandler({
        resolveProjectPath: projectId => canvasRoots.get(projectId) ?? null,
        resolveProjectManifest: (projectPath, projectId) => metaStore.readManifest(projectPath, projectId),
        resolveAdditionalFile: (projectId, relPath, thumbKey) =>
          canvasLiveFiles.get(projectId)?.get(relPath)?.thumbKey === thumbKey,
        thumbService,
      }),
    ),
    runtime.registerRoute(
      'GET',
      '/projects/thumb',
      createProjectThumbRouteHandler({
        fs: fsService,
        resolveProjectSummary: resolveBrowseProject,
        resolveProjectManifest: (p, id) => metaStore.readManifest(p, id),
        thumbService,
        metaStore,
      }),
    ),

    runtime.registerRoute(
      'GET',
      '/projects/media',
      createProjectMediaRouteHandler({
        fs: fsService,
        resolveProjectPath: async id => (await resolveBrowseProject(id))?.path ?? null,
        resolveMediaFilePath: async (projectId, relPath, signal) => {
          const summary = await resolveBrowseProject(projectId)
          if (!summary) return null
          const manifest = await metaStore.readManifest(summary.path, summary.id)
          const entry = manifest?.groups.flatMap(g => g.files).find(f => f.relPath === relPath)
          const ctx: ProjectFileResolveContext = {
            project: toHostRecord(summary),
            relPath,
            thumbKey: entry?.thumbKey,
            archive: manifest?.archive ?? null,
            signal,
          }
          for (const resolver of getSortedResolvers()) {
            if (!resolver.resolveForMedia) continue
            const resolved = await resolver.resolveForMedia(ctx)
            if (resolved?.localPath) return resolved.localPath
          }
          return null
        },
      }),
    ),
  ]
}

/** `folioProjectsHost` 契约实现：项目读取、索引同步和画布元数据入口。 */
export function createProjectsHostService(deps: ProjectsServiceDeps): FolioProjectsHostService {
  const {
    runtime,
    tasks,
    indexStore,
    metaStore,
    thumbService,
    thumbs,
    fileResolvers,
    resolveProjectById,
    runScanInWorker,
    runCheckInWorker,
    syncSingleProject,
    ensureCoverThumbnail,
    upsertProjectsInIndex,
    canvasRoots,
    canvasLiveFiles,
  } = deps
  const resolveBrowseProject = createBrowseProjectResolver(deps)
  const canvasScans = new Map<string, Promise<ProjectManifest>>()
  const runCanvasManifestSync = (
    projectPath: string,
    projectId: string,
    existingManifest: ProjectManifest | null,
    refresh: boolean,
  ): Promise<ProjectManifest> => {
    const pending = canvasScans.get(projectId)
    if (pending) return pending

    const handle = tasks.enqueue<ProjectManifest>({
      scope: 'projects',
      queue: 'projects-scan',
      concurrency: 2,
      pausable: false,
      cancellable: true,
      title: `${refresh ? '刷新' : '初始化'}项目画布：${path.basename(projectPath)}`,
      meta: { projectId, projectPath, mode: refresh ? 'canvas-refresh' : 'canvas-initialize' },
      run: async helpers => {
        const currentManifest = existingManifest
        if (currentManifest?.archive?.mode === 'archived') return currentManifest
        if (currentManifest && refresh) {
          helpers.reportProgress({ current: 0, total: null, message: '正在检查项目文件变化…' })
          const check = await runCheckInWorker(projectPath, currentManifest, helpers.signal)
          if (!check.hasChanges || check.missing) return currentManifest
        } else if (currentManifest) {
          return currentManifest
        }

        helpers.reportProgress({ current: 0, total: null, message: '正在扫描项目文件…' })
        const scan = await runScanInWorker(projectPath, currentManifest, helpers.signal, payload => {
          const progress = payload as { scannedFiles?: number; scannedDirs?: number; currentDir?: string }
          helpers.reportProgress({
            current: progress.scannedDirs ?? 0,
            total: null,
            message: `已检查 ${progress.scannedFiles ?? 0} 个文件 · ${progress.currentDir ?? ''}`,
          })
        })
        const manifest: ProjectManifest = {
          ...scan.manifest,
          projectId,
          ...(currentManifest?.projectCanvas ? { projectCanvas: currentManifest.projectCanvas } : {}),
        }
        await metaStore.writeManifest(projectPath, manifest)
        return manifest
      },
    })
    const promise = handle.done.finally(() => {
      if (canvasScans.get(projectId) === promise) canvasScans.delete(projectId)
    })
    canvasScans.set(projectId, promise)
    return promise
  }
  const service: FolioProjectsHostService = {
    async resolveProject(projectId: string): Promise<ProjectHostRecord | null> {
      const summary = await resolveProjectById(projectId)
      return summary ? toHostRecord(summary) : null
    },

    async readProjectCanvas(rawProjectPath, options = {}): Promise<ProjectCanvasSnapshot> {
      const projectPath = normalizeProjectPath(rawProjectPath)
      if (!projectPath) throw new FolioError('invalid_path', '项目目录路径无效', 400)
      let stat: Awaited<ReturnType<typeof fs.stat>>
      try {
        stat = await fs.stat(projectPath)
      } catch {
        throw new FolioError('project_not_found', `项目目录不存在: ${projectPath}`, 404)
      }
      if (!stat.isDirectory()) {
        throw new FolioError('not_a_directory', `目标不是文件夹: ${projectPath}`, 400)
      }

      const computedProjectId = computeProjectId(projectPath)
      let manifest = await metaStore.readManifest(projectPath, computedProjectId)
      const projectId = manifest?.projectId ?? computedProjectId
      if (!manifest || options.refresh) {
        manifest = await runCanvasManifestSync(projectPath, projectId, manifest, Boolean(options.refresh))
      }
      if (!manifest) throw new FolioError('project_manifest_missing', '项目清单初始化失败', 500)
      canvasRoots.set(projectId, projectPath)
      const document = await metaStore.readProjectCanvas(projectPath, projectId)
      let liveFiles = canvasLiveFiles.get(projectId)
      if (options.refresh && manifest.archive?.mode === 'archived') {
        const inspection = await classifyArchivedLiveFiles(projectPath, manifest, thumbs.listSupportedExtensions())
        liveFiles = new Map(
          [...inspection.modifiedExtracted, ...inspection.addedFiles]
            .map(file => [file.relPath, file] as const),
        )
        canvasLiveFiles.set(projectId, liveFiles)
      }
      const fileByPath = new Map<string, ProjectArchivedLiveFileItem>(
        manifest.groups.flatMap(group => group.files).map(file => [file.relPath, {
          relPath: file.relPath,
          name: file.name,
          size: file.size,
          mtimeMs: file.mtimeMs,
          fingerprint: file.fingerprint,
          thumbKey: file.thumbKey,
          thumbSupported: file.thumbSupported,
        }]),
      )
      for (const [relPath, file] of liveFiles ?? []) fileByPath.set(relPath, file)
      const files = Array.from(fileByPath.values()).map(file => ({
        relPath: file.relPath,
        size: file.size,
        mtimeMs: file.mtimeMs,
        fingerprint: file.fingerprint,
        thumbKey: file.thumbKey,
        ...(file.thumbSupported
          ? {
              thumbnailUrl: `/lf/projects/canvas-thumb?${new URLSearchParams({
                projectId,
                relPath: file.relPath,
                tk: file.thumbKey,
                v: String(Math.trunc(file.mtimeMs ?? 0)),
              })}`,
            }
          : {}),
      }))
      return { projectId, document, files, archived: manifest.archive?.mode === 'archived' }
    },

    async writeProjectCanvas(rawProjectPath, document): Promise<void> {
      const projectPath = normalizeProjectPath(rawProjectPath)
      if (!projectPath) throw new FolioError('invalid_path', '项目目录路径无效', 400)
      const computedProjectId = computeProjectId(projectPath)
      let manifest = await metaStore.readManifest(projectPath, computedProjectId)
      const projectId = manifest?.projectId ?? computedProjectId
      if (!manifest) {
        manifest = await runCanvasManifestSync(projectPath, projectId, null, false)
      }
      await metaStore.writeProjectCanvas(projectPath, projectId, document, manifest)
      canvasRoots.set(projectId, projectPath)
      runtime.events.emitInvalidate('projectCanvas', projectId)
    },

    async registerCanvasProject(rawProjectPath, libraryId): Promise<string> {
      const projectPath = normalizeProjectPath(rawProjectPath)
      if (!projectPath) throw new FolioError('invalid_path', '项目目录路径无效', 400)
      const index = await indexStore.read()
      const existingProject = index.projects.find(project =>
        normalizeProjectPath(project.path).toLowerCase() === projectPath.toLowerCase(),
      )
      if (existingProject) return existingProject.id

      const library = index.libraries.find(item => item.id === libraryId)
      if (!library) throw new FolioError('library_not_found', `项目库不存在: ${libraryId}`, 404)
      if (path.dirname(projectPath).toLowerCase() !== normalizeProjectPath(library.rootPath).toLowerCase()) {
        throw new FolioError('project_outside_library', '项目必须是所选项目库的直接子文件夹', 400)
      }
      let stat: Awaited<ReturnType<typeof fs.stat>>
      try {
        stat = await fs.stat(projectPath)
      } catch {
        throw new FolioError('project_not_found', `项目目录不存在: ${projectPath}`, 404)
      }
      if (!stat.isDirectory()) throw new FolioError('not_a_directory', '目标不是文件夹', 400)

      const computedProjectId = computeProjectId(projectPath)
      const manifestBefore = await metaStore.readManifest(projectPath, computedProjectId)
      const projectId = manifestBefore?.projectId ?? computedProjectId
      let manifest = await runCanvasManifestSync(projectPath, projectId, manifestBefore, true)
      manifest = { ...manifest, name: manifestBefore?.name ?? path.basename(projectPath) }
      const writeResult = await metaStore.writeManifest(projectPath, manifest)
      const coverThumbFile = await ensureCoverThumbnail(projectPath, manifest)
      const finalManifest = coverThumbFile ? { ...manifest, coverThumbFile } : manifest
      if (finalManifest !== manifest) await metaStore.writeManifest(projectPath, finalManifest)
      const summary = buildProjectSummary({
        libraryId,
        projectPath,
        manifest: finalManifest,
        hasChanges: false,
        changeSummary: EMPTY_CHANGE_SUMMARY,
        missing: false,
        metaWritable: writeResult.metaWritable,
      })
      await upsertProjectsInIndex(libraryId, null, [summary], false)
      canvasRoots.set(projectId, projectPath)
      runtime.events.emitInvalidate('projects', libraryId)
      return projectId
    },

    async projectCanvasMetaDirectory(projectId): Promise<string | null> {
      const summary = await resolveProjectById(projectId)
      if (!summary) return null
      return metaStore.getProjectCanvasMetaDirectory(summary.path, projectId)
    },

    async syncProject(projectId, signal): Promise<void> {
      const summary = await resolveProjectById(projectId)
      if (!summary) {
        throw new FolioError('project_not_found', `项目不存在: ${projectId}`, 404)
      }
      await syncSingleProject(summary, signal)
    },

    async listProjects(): Promise<readonly ProjectHostRecord[]> {
      const idx = await indexStore.read()
      return idx.projects.map(toHostRecord)
    },

    async findProjectForPath(targetPath) {
      if (!targetPath?.trim()) return null
      const idx = await indexStore.read()
      let best: { project: ProjectHostRecord; relPath: string } | null = null
      for (const summary of idx.projects) {
        const relPath = toProjectRelativePath(summary.path, targetPath)
        if (relPath === null) continue
        if (!best || summary.path.length > best.project.path.length) {
          best = { project: toHostRecord(summary), relPath }
        }
      }
      if (!best) {
        let bestCanvas: { projectId: string; rootPath: string; relPath: string } | null = null
        for (const [projectId, canvasRoot] of canvasRoots) {
          const relPath = toProjectRelativePath(canvasRoot, targetPath)
          if (relPath === null) continue
          if (!bestCanvas || canvasRoot.length > bestCanvas.rootPath.length) {
            bestCanvas = { projectId, rootPath: canvasRoot, relPath }
          }
        }
        if (bestCanvas) {
          const summary = await resolveCanvasProjectSummary(deps, bestCanvas.projectId)
          if (summary) best = { project: toHostRecord(summary), relPath: bestCanvas.relPath }
        }
      }
      return best
    },

    async listProjectDirectory(projectId, relDir) {
      const summary = await resolveBrowseProject(projectId)
      if (!summary) return null
      const manifest = await metaStore.readManifest(summary.path, summary.id)
      if (!manifest) return null
      return buildProjectDirectoryListing(summary, manifest, relDir)
    },

    async resolveProjectFile(projectId, relPath, purpose, options) {
      return resolveProjectFileForPurpose(
        {
          ...deps,
          resolveProjectById: resolveBrowseProject,
        },
        {
          projectId,
          relPath,
          purpose,
          signal: options?.signal,
        },
      )
    },

    async readProjectSnapshot(projectId, snapshotOpts = {}): Promise<ProjectHostManifestSnapshot | null> {
      const summary = await resolveProjectById(projectId)
      if (!summary) return null
      let manifest = await metaStore.readManifest(summary.path, summary.id)
      if (!manifest) {
        const scanRes = await runScanInWorker(summary.path, null)
        manifest = { ...scanRes.manifest, projectId: summary.id, name: summary.name }
        await metaStore.writeManifest(summary.path, manifest)
      }
      const files: ProjectHostManifestSnapshot['files'] = manifest.groups.flatMap(g =>
        g.files.map(f => ({
          relPath: f.relPath,
          name: f.name,
          size: f.size,
          fingerprint: f.fingerprint,
          thumbKey: f.thumbKey,
          thumbSupported: f.thumbSupported,
        })),
      )
      return {
        projectId: manifest.projectId,
        name: manifest.name,
        archive: manifest.archive ?? null,
        stats: {
          fileCount: manifest.stats.fileCount,
          folderCount: manifest.stats.folderCount,
          totalBytes: manifest.stats.totalBytes,
        },
        files: snapshotOpts.includeCachedThumbs
          ? await Promise.all(files.map(async file => ({
              ...file,
              hasCachedThumb: Boolean(
                await thumbService.readCachedThumb(summary.path, summary.id, file.relPath, file.thumbKey),
              ),
            })))
          : files,
      }
    },

    async warmProjectThumbs(projectId, warmOpts = {}) {
      const summary = await resolveProjectById(projectId)
      if (!summary) {
        throw new FolioError('project_not_found', `项目不存在: ${projectId}`, 404)
      }
      let manifest = await metaStore.readManifest(summary.path, summary.id)
      if (!manifest) {
        const scanRes = await runScanInWorker(summary.path, null, warmOpts.signal)
        manifest = { ...scanRes.manifest, projectId: summary.id, name: summary.name }
      }
      const allFiles = manifest.groups.flatMap(g => g.files)
      const warmRes = await thumbService.warmAllProjectThumbs(summary.path, summary.id, allFiles, {
        signal: warmOpts.signal,
        hideMetaDir: warmOpts.hideMetaDir,
        projectName: summary.name,
        onProgress: warmOpts.onProgress,
      })
      const coverThumbFile = await ensureCoverThumbnail(
        summary.path,
        manifest,
        warmOpts.signal,
        warmOpts.hideMetaDir ?? true,
      )
      const updatedManifest: ProjectManifest = {
        ...manifest,
        updatedAt: Date.now(),
        coverThumbFile,
      }
      await metaStore.writeManifest(summary.path, updatedManifest, {
        hideMetaDir: warmOpts.hideMetaDir,
      })
      return warmRes
    },

    async warmProjectFileThumbs(projectId, relPaths, warmOpts = {}) {
      const summary = await resolveProjectById(projectId)
      if (!summary) {
        throw new FolioError('project_not_found', `项目不存在: ${projectId}`, 404)
      }
      if (relPaths.length === 0) return { total: 0, warmed: 0 }
      const entries = await buildEntriesForRelPaths(
        summary.path,
        relPaths,
        thumbs.listSupportedExtensions(),
      )
      return thumbService.warmAllProjectThumbs(summary.path, summary.id, entries, {
        signal: warmOpts.signal,
        hideMetaDir: warmOpts.hideMetaDir,
        projectName: summary.name,
        onProgress: warmOpts.onProgress,
      })
    },

    async cacheProjectFileThumb(projectId, file, acquireSource, opts = {}) {
      const summary = await resolveProjectById(projectId)
      if (!summary) {
        throw new FolioError('project_not_found', `项目不存在: ${projectId}`, 404)
      }
      return Boolean(await thumbService.ensureThumb(
        summary.path, projectId, file.relPath, file.thumbKey, { ...opts, acquireSource },
      ))
    },

    async inspectArchivedLiveFiles(projectId: string) {
      const summary = await resolveProjectById(projectId)
      if (!summary) {
        throw new FolioError('project_not_found', `项目不存在: ${projectId}`, 404)
      }
      const manifest = await metaStore.readManifest(summary.path, summary.id)
      if (!manifest || manifest.archive?.mode !== 'archived') {
        return {
          projectId: summary.id,
          archived: false,
          cleanExtracted: [],
          modifiedExtracted: [],
          addedFiles: [],
        }
      }
      return classifyArchivedLiveFiles(
        summary.path,
        manifest,
        thumbs.listSupportedExtensions(),
      )
    },

    async commitArchivedDeltaFiles(projectId, commitOpts) {
      const summary = await resolveProjectById(projectId)
      if (!summary) {
        throw new FolioError('project_not_found', `项目不存在: ${projectId}`, 404)
      }
      const hideMetaDir = commitOpts.hideMetaDir ?? true
      let manifest = await metaStore.readManifest(summary.path, summary.id)
      if (!manifest) {
        const scanRes = await runScanInWorker(summary.path, null)
        manifest = { ...scanRes.manifest, projectId: summary.id, name: summary.name }
      }
      const mergedManifest = await mergeDeltaFilesIntoManifest(
        summary.path,
        manifest,
        commitOpts.deltaRelPaths,
        thumbs.listSupportedExtensions(),
      )
      const withArchive: ProjectManifest = {
        ...mergedManifest,
        archive: normalizeArchiveMeta(commitOpts.archive),
      }
      const coverWasUpdated =
        withArchive.coverRelPath !== null &&
        (!withArchive.coverThumbFile || commitOpts.deltaRelPaths.includes(withArchive.coverRelPath))
      const coverThumbFile = coverWasUpdated
        ? await ensureCoverThumbnail(summary.path, withArchive, undefined, hideMetaDir)
        : withArchive.coverThumbFile
      const finalManifest: ProjectManifest = {
        ...withArchive,
        coverThumbFile,
      }
      const writeRes = await metaStore.writeManifest(summary.path, finalManifest, { hideMetaDir })
      const nextSummary = buildProjectSummary({
        libraryId: summary.libraryId,
        projectPath: summary.path,
        manifest: finalManifest,
        hasChanges: false,
        changeSummary: EMPTY_CHANGE_SUMMARY,
        missing: false,
        metaWritable: writeRes.metaWritable,
        extractedUnmodified: commitOpts.archive.extractedFiles?.length ?? 0,
      })
      await upsertProjectsInIndex(summary.libraryId, null, [nextSummary], false)
      runtime.events.emitInvalidate('projects', summary.id)
    },

    async updateProjectArchiveMeta(projectId, archive: ProjectArchiveMetaInfo | null, metaOpts = {}) {
      const summary = await resolveProjectById(projectId)
      if (!summary) {
        throw new FolioError('project_not_found', `项目不存在: ${projectId}`, 404)
      }
      const hideMetaDir = metaOpts.hideMetaDir ?? true
      let manifest = await metaStore.readManifest(summary.path, summary.id)

      if (archive === null && metaOpts.rescanIfLive) {
        const baseManifest: ProjectManifest | null = manifest
          ? { ...manifest, archive: null }
          : null
        const scanRes = await runScanInWorker(summary.path, baseManifest)
        const nextManifest: ProjectManifest = {
          ...scanRes.manifest,
          projectId: summary.id,
          name: manifest?.name ?? summary.name,
          archive: null,
        }
        const coverThumbFile = await ensureCoverThumbnail(
          summary.path,
          nextManifest,
          undefined,
          hideMetaDir,
        )
        const finalManifest: ProjectManifest = { ...nextManifest, coverThumbFile }
        const writeRes = await metaStore.writeManifest(summary.path, finalManifest, { hideMetaDir })
        const nextSummary = buildProjectSummary({
          libraryId: summary.libraryId,
          projectPath: summary.path,
          manifest: finalManifest,
          hasChanges: false,
          changeSummary: EMPTY_CHANGE_SUMMARY,
          missing: false,
          metaWritable: writeRes.metaWritable,
          extractedUnmodified: 0,
        })
        await upsertProjectsInIndex(summary.libraryId, null, [nextSummary], false)
        runtime.events.emitInvalidate('projects', summary.id)
        return
      }

      if (!manifest) {
        const scanRes = await runScanInWorker(summary.path, null)
        manifest = { ...scanRes.manifest, projectId: summary.id, name: summary.name }
      }
      const normalizedArchive = normalizeArchiveMeta(archive)
      const nextManifest: ProjectManifest = {
        ...manifest,
        updatedAt: Date.now(),
        archive: normalizedArchive,
      }
      const checkAfter =
        normalizedArchive?.mode === 'archived'
          ? await classifyArchivedLiveFiles(
              summary.path,
              nextManifest,
              thumbs.listSupportedExtensions(),
            )
          : null
      const hasChanges = checkAfter
        ? checkAfter.addedFiles.length > 0 || checkAfter.modifiedExtracted.length > 0
        : false
      const changeSummary: ProjectChangeSummary = checkAfter
        ? {
            added: checkAfter.addedFiles.length,
            modified: checkAfter.modifiedExtracted.length,
            removed: 0,
          }
        : EMPTY_CHANGE_SUMMARY

      const writeRes = await metaStore.writeManifest(summary.path, nextManifest, { hideMetaDir })
      const nextSummary = buildProjectSummary({
        libraryId: summary.libraryId,
        projectPath: summary.path,
        manifest: nextManifest,
        hasChanges,
        changeSummary,
        missing: false,
        metaWritable: writeRes.metaWritable,
        extractedUnmodified: checkAfter?.cleanExtracted.length ?? 0,
      })
      await upsertProjectsInIndex(summary.libraryId, null, [nextSummary], false)
      runtime.events.emitInvalidate('projects', summary.id)
    },

    async setProjectMetaDirHidden(projectPath: string, hidden: boolean): Promise<boolean> {
      return metaStore.ensureMetaDirHidden(projectPath, hidden)
    },

    registerFileResolver(resolver: ProjectFileResolver): () => void {
      fileResolvers.set(resolver.id, resolver)
      return () => {
        if (fileResolvers.get(resolver.id) === resolver) {
          fileResolvers.delete(resolver.id)
        }
      }
    },
  }

  return service
}
