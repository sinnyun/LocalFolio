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
  type ProjectManifest,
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
import {
  createProjectMediaRouteHandler,
  createProjectThumbRouteHandler,
} from './thumb-service.js'

/** 路由与 `folioProjectsHost` 实现层需要的服务与扫描 / 同步助手。 */
export interface ProjectsServiceDeps extends ScanDeps, ScanHelpers {
  readonly fs?: FolioFsService
  readonly fileResolvers: Map<string, ProjectFileResolver>
  readonly getSortedResolvers: () => ProjectFileResolver[]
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

/** 两个只读路由：项目缩略图与归档 / 文件媒体流。 */
export function registerProjectsRoutes(deps: ProjectsServiceDeps): (() => void)[] {
  const {
    runtime,
    fs: fsService,
    metaStore,
    thumbService,
    resolveProjectById,
    getSortedResolvers,
  } = deps

  return [
    runtime.registerRoute(
      'GET',
      '/projects/thumb',
      createProjectThumbRouteHandler({
        fs: fsService,
        resolveProjectSummary: resolveProjectById,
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
        resolveProjectPath: async id => (await resolveProjectById(id))?.path ?? null,
        resolveMediaFilePath: async (projectId, relPath, signal) => {
          const summary = await resolveProjectById(projectId)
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

/** `folioProjectsHost` 契约实现：12 个方法，全部转调扫描 / 同步助手与索引存储。 */
export function createProjectsHostService(deps: ProjectsServiceDeps): FolioProjectsHostService {
  const {
    runtime,
    indexStore,
    metaStore,
    thumbService,
    thumbs,
    fileResolvers,
    resolveProjectById,
    runScanInWorker,
    syncSingleProject,
    ensureCoverThumbnail,
    upsertProjectsInIndex,
  } = deps
  const service: FolioProjectsHostService = {
    async resolveProject(projectId: string): Promise<ProjectHostRecord | null> {
      const summary = await resolveProjectById(projectId)
      return summary ? toHostRecord(summary) : null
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
      return best
    },

    async listProjectDirectory(projectId, relDir) {
      const summary = await resolveProjectById(projectId)
      if (!summary) return null
      const manifest = await metaStore.readManifest(summary.path, summary.id)
      if (!manifest) return null
      return buildProjectDirectoryListing(summary, manifest, relDir)
    },

    async resolveProjectFile(projectId, relPath, purpose, options) {
      return resolveProjectFileForPurpose(deps, {
        projectId,
        relPath,
        purpose,
        signal: options?.signal,
      })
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
