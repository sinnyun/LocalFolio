import fsp from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
  FolioError,
  defineAction,
  observeTask,
  type ProjectArchiveMetaInfo,
} from '@folio/base-contract'
import { buildDefaultArchiveFileName } from './archive-service.js'
import { ArchiveSourceDisposalSchema, type ArchiveMountSessionInfo } from './types.js'
import type { ArchiveHostContext } from './archive-tasks.js'

async function listRemainingFiles(projectPath: string, relPaths: readonly string[]): Promise<string[]> {
  const remaining: string[] = []
  for (const relPath of relPaths) {
    const target = path.join(projectPath, ...relPath.split('/'))
    try {
      if ((await fsp.stat(target)).isFile()) remaining.push(relPath)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') remaining.push(relPath)
    }
  }
  return remaining
}

/**
 * 项目 / 文件级动作：解包还原、增量追加、单文件提取、导出与虚拟盘挂载。
 * 只依赖 `ArchiveHostContext` 的签名，不 import 组合根；`projectsHost` 经 context 惰性读取。
 */
export function createArchiveRestoreActionDisposers(host: ArchiveHostContext): Array<() => void> {
  return [
    host.runtime.registerAction(
      defineAction({
        id: 'archive.project.restore',
        title: '将 .zpaq 归档包解包还原回项目目录',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          mode: z
            .enum([
              'restore_and_remove_archive',
              'extract_all_keep_archive',
              'recover_keep_archive',
            ])
            .optional(),
          removeArchive: z.boolean().optional(),
          recover: z.boolean().optional(),
        }),
        run: async input => {
          const projectsHost = host.requireProjectsHost()
          const binaryPath = await host.toolManager.requireActiveBinary()
          const project = await projectsHost.resolveProject(input.projectId)
          if (!project) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          const snapshot = await projectsHost.readProjectSnapshot(project.id)
          if (!snapshot?.archive || snapshot.archive.mode !== 'archived') {
            throw new FolioError('not_archived', '当前项目尚未归档', 400)
          }
          const archiveMeta = snapshot.archive
          const settings = await host.toolManager.getSettings()
          const resolvedMode = input.recover
            ? 'recover_keep_archive'
            : (input.mode ??
              (input.removeArchive === false
                ? 'extract_all_keep_archive'
                : 'restore_and_remove_archive'))
          const isRecover = resolvedMode === 'recover_keep_archive'

          const handle = host.tasks.enqueue({
            scope: 'projects',
            queue: 'archive-ops',
            concurrency: 1,
            pausable: false,
            cancellable: true,
            title: isRecover
              ? `坏包抢救还原：${project.name}`
              : resolvedMode === 'extract_all_keep_archive'
                ? `全部提取（保留包）：${project.name}`
                : `解包还原并移除包：${project.name}`,
            meta: { projectId: project.id, projectName: project.name, mode: 'archive-restore', resolvedMode },
            run: async helpers => {
              helpers.reportProgress({
                current: 10,
                total: 100,
                message: isRecover
                  ? `正在逐块校验并抢救还原 ${archiveMeta.archiveFileName}…`
                  : `正在${settings.useSequentialExtract ? '顺序' : ''}解包 ${archiveMeta.archiveFileName}…`,
              })
              await host.archiveService.runner.extractAll({
                binaryPath,
                projectPath: project.path,
                archiveFileName: archiveMeta.archiveFileName,
                sequential: settings.useSequentialExtract,
                recover: isRecover,
                signal: helpers.signal,
                onProgress: (pct, line) => {
                  helpers.reportProgress({
                    current: pct !== null ? Math.min(82, Math.round(pct * 0.82)) : 45,
                    total: 100,
                    message: `${isRecover ? '抢救中' : '解包中'}：${line}`,
                  })
                },
              })

              if (resolvedMode === 'extract_all_keep_archive' || isRecover) {
                helpers.reportProgress({
                  current: 88,
                  total: 100,
                  message: '正在登记已提取文件指纹（保持归档态，可直接清理）…',
                })
                const now = Date.now()
                const extractedFiles: Array<{
                  readonly relPath: string
                  readonly fingerprint: string
                  readonly originalFingerprint: string
                  readonly extractedAt: number
                }> = []
                for (const file of snapshot.files) {
                  const abs = path.join(project.path, ...file.relPath.split('/'))
                  const st = await fsp.stat(abs).catch(() => null)
                  if (!st?.isFile()) continue
                  extractedFiles.push({
                    relPath: file.relPath,
                    fingerprint: `${st.size}:${Math.trunc(st.mtimeMs)}`,
                    originalFingerprint: file.fingerprint,
                    extractedAt: now,
                  })
                }
                await projectsHost.updateProjectArchiveMeta(
                  project.id,
                  {
                    ...archiveMeta,
                    extractedFiles,
                  },
                  { hideMetaDir: settings.hideMetaDir },
                )
                host.runtime.events.emitInvalidate('archive', project.id)
                helpers.reportProgress({
                  current: 100,
                  total: 100,
                  message: isRecover
                    ? `坏包抢救完成：已还原 ${extractedFiles.length}/${snapshot.files.length} 个完好文件（原归档包已保留）`
                    : `已全部提取 ${extractedFiles.length} 个文件到原位置（保留 ${archiveMeta.archiveFileName}）`,
                })
                return {
                  restored: true,
                  mode: resolvedMode,
                  recovered: isRecover,
                  extractedCount: extractedFiles.length,
                  totalExpected: snapshot.files.length,
                }
              }

              await host.unmountProjectIfMounted(project.id)

              helpers.reportProgress({
                current: 86,
                total: 100,
                message: `正在将 ${archiveMeta.archiveFileName} 分卷归档移入回收站…`,
              })
              const artifacts = await host.archiveService.listArchiveArtifacts(
                project.path,
                archiveMeta.archiveFileName,
              )
              const toRemove = [...artifacts.allFiles, ...artifacts.transientFiles].map(f => f.name)
              await host.archiveService.disposeSourceEntries(
                project.path,
                toRemove.length > 0 ? toRemove : [archiveMeta.archiveFileName],
                'recycle',
              )

              helpers.reportProgress({
                current: 92,
                total: 100,
                message: '正在重新同步项目索引…',
              })
              await projectsHost.updateProjectArchiveMeta(project.id, null, {
                rescanIfLive: true,
                hideMetaDir: settings.hideMetaDir,
              })
              host.runtime.events.emitInvalidate('archive', project.id)
              helpers.reportProgress({
                current: 100,
                total: 100,
                message: `已完整解包还原「${project.name}」并清理归档包`,
              })
              return { restored: true, mode: resolvedMode }
            },
          })

          return { task: handle.snapshot() }
        },
      }),
    ),
  ]
}

export function createArchiveProjectActionDisposers(host: ArchiveHostContext): Array<() => void> {
  return [
    host.runtime.registerAction(
      defineAction({
        id: 'archive.project.append',
        title: '将新增或已修改的文件增量追加打包到项目 .zpaq 归档',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          sourceDisposal: ArchiveSourceDisposalSchema.optional(),
          cleanUnmodifiedExtracted: z.boolean().optional().default(true),
        }),
        run: async input => {
          const projectsHost = host.requireProjectsHost()
          const binaryPath = await host.toolManager.requireActiveBinary()
          const project = await projectsHost.resolveProject(input.projectId)
          if (!project) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          const snapshot = await projectsHost.readProjectSnapshot(project.id)
          if (!snapshot?.archive || snapshot.archive.mode !== 'archived') {
            throw new FolioError('not_archived', '当前项目尚未归档，请先执行首次归档打包', 400)
          }
          const archiveMeta = snapshot.archive
          const toolStatus = await host.toolManager.getStatus()
          const settings = toolStatus.settings
          const layout = archiveMeta.archiveLayout ?? 'single'
          if (layout === 'backup-chunk' && !toolStatus.supportsChunkBackup) {
            throw new FolioError(
              'archive_tool_outdated',
              `当前 zpaqfranz (${toolStatus.version ?? 'unknown'}) 版本过旧，不支持 -chunk 分卷追加（需 ≥ 65.11），请在「本地依赖检测」面板中一键更新`,
              400,
            )
          }
          const sourceDisposal = input.sourceDisposal ?? settings.defaultSourceDisposal

          const handle = host.tasks.enqueue({
            scope: 'projects',
            queue: 'archive-ops',
            concurrency: 1,
            pausable: false,
            cancellable: true,
            title: `增量追加归档：${project.name}`,
            meta: { projectId: project.id, projectName: project.name, mode: 'archive-append' },
            run: async helpers => {
              helpers.throwIfAborted()
              const inspection = await projectsHost.inspectArchivedLiveFiles(project.id)
              const deltaItems = [...inspection.addedFiles, ...inspection.modifiedExtracted]
              const deltaRelPaths = deltaItems.map(f => f.relPath)
              if (deltaRelPaths.length === 0) {
                throw new FolioError(
                  'archive_no_delta',
                  '没有检测到新增或已修改的文件，无需追加归档',
                  400,
                )
              }

              helpers.reportProgress({
                current: 5,
                total: 100,
                message: `步骤 1/4：为 ${deltaRelPaths.length} 个增量文件生成 360px 缩略图…`,
              })

              const warmRes = await projectsHost.warmProjectFileThumbs(
                project.id,
                deltaRelPaths,
                {
                  signal: helpers.signal,
                  hideMetaDir: settings.hideMetaDir,
                  onProgress: (done, total, rel) => {
                    const pct = total > 0 ? 5 + Math.round((done / total) * 30) : 35
                    helpers.reportProgress({
                      current: pct,
                      total: 100,
                      message: `步骤 1/4：生成缩略图 (${done}/${total}) ${path.basename(rel)}`,
                    })
                  },
                },
              )

              helpers.throwIfAborted()
              helpers.reportProgress({
                current: 35,
                total: 100,
                message: `步骤 2/4：正在增量追加打包到 ${archiveMeta.archiveFileName}…`,
              })

              const addEntries = deltaRelPaths.map(rel => rel.split('/').join(path.sep))
              await host.archiveService.runner.add({
                binaryPath,
                projectPath: project.path,
                archiveFileName: archiveMeta.archiveFileName,
                entries: addEntries,
                layout,
                chunkSizeGb: archiveMeta.chunkSizeGb ?? settings.chunkSizeGb,
                compressionMethod: settings.compressionMethod,
                signal: helpers.signal,
                onProgress: (pct, line) => {
                  const mapped = pct !== null ? 35 + Math.round(pct * 0.4) : 55
                  helpers.reportProgress({
                    current: Math.min(75, mapped),
                    total: 100,
                    message: `步骤 2/4：追加打包中 ${line}`,
                  })
                },
              })

              helpers.throwIfAborted()
              helpers.reportProgress({
                current: 75,
                total: 100,
                message: '步骤 3/4：正在校验增量后的 .zpaq 完整性…',
              })

              await host.archiveService.runner.test({
                binaryPath,
                projectPath: project.path,
                archiveFileName: archiveMeta.archiveFileName,
                signal: helpers.signal,
                onProgress: (pct, line) => {
                  const mapped = pct !== null ? 75 + Math.round(pct * 0.15) : 82
                  helpers.reportProgress({
                    current: Math.min(90, mapped),
                    total: 100,
                    message: `步骤 3/4：校验中 ${line}`,
                  })
                },
              })

              helpers.throwIfAborted()
              helpers.reportProgress({
                current: 92,
                total: 100,
                message: '步骤 4/4：正在合并清单并清理已追加文件…',
              })

              const cleanRelPaths =
                input.cleanUnmodifiedExtracted && sourceDisposal !== 'keep'
                  ? inspection.cleanExtracted.map(f => f.relPath)
                  : []
              const deltaSet = new Set(deltaRelPaths)
              const cleanedSet = new Set(cleanRelPaths)
              const remainingExtracted = (archiveMeta.extractedFiles ?? []).filter(
                item => !deltaSet.has(item.relPath) && !cleanedSet.has(item.relPath),
              )

              // Recompute exact totals across existing snapshot + delta
              const mergedSizes = new Map(snapshot.files.map(f => [f.relPath, f.size]))
              for (const item of deltaItems) {
                mergedSizes.set(item.relPath, item.size)
              }
              let nextOriginalBytes = 0
              for (const sz of mergedSizes.values()) nextOriginalBytes += sz

              const artifacts = await host.archiveService.listArchiveArtifacts(
                project.path,
                archiveMeta.archiveFileName,
              )
              const now = Date.now()
              const nextArchiveMeta: ProjectArchiveMetaInfo = {
                ...archiveMeta,
                volumeCount: Math.max(1, artifacts.volumeFiles.length),
                archiveBytes: artifacts.totalBytes,
                originalBytes: nextOriginalBytes,
                archivedFileCount: mergedSizes.size,
                archivedAt: now,
                verifiedAt: now,
                versions: (archiveMeta.versions ?? 1) + 1,
                extractedFiles: remainingExtracted,
              }

              await projectsHost.commitArchivedDeltaFiles(project.id, {
                deltaRelPaths,
                archive: nextArchiveMeta,
                hideMetaDir: settings.hideMetaDir,
              })

              const disposedDelta = await host.archiveService.removeFilesAndPruneDirs(
                project.path,
                deltaRelPaths,
                sourceDisposal,
              )
              const cleanedUnmodified =
                cleanRelPaths.length > 0
                  ? await host.archiveService.removeFilesAndPruneDirs(
                      project.path,
                      cleanRelPaths,
                      'delete',
                    )
                  : 0

              const retainedSourcePaths = sourceDisposal === 'keep'
                ? []
                : await listRemainingFiles(project.path, [...deltaRelPaths, ...cleanRelPaths])

              host.runtime.events.emitInvalidate('archive', project.id)
              helpers.reportProgress({
                current: 1,
                total: 1,
                message: retainedSourcePaths.length > 0
                  ? `增量追加已完成（v${nextArchiveMeta.versions}）；${retainedSourcePaths.length} 个源文件未能清理，已保留，可继续手动处理：\n${retainedSourcePaths.slice(0, 200).map(file => `- ${file}`).join('\n')}${retainedSourcePaths.length > 200 ? `\n…另有 ${retainedSourcePaths.length - 200} 个路径未展开` : ''}`
                  : `增量追加完成（v${nextArchiveMeta.versions}，新增/更新 ${deltaRelPaths.length} 个文件，缩略图预热 ${warmRes.warmed} 张）`,
                detail: { succeeded: 1, appendedFiles: deltaRelPaths.length },
              })
              return {
                archive: nextArchiveMeta,
                appendedCount: deltaRelPaths.length,
                disposedDelta,
                cleanedUnmodified,
                retainedSourcePaths,
              }
            },
          })

          return { task: handle.snapshot() }
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.file.extractInPlace',
        title: '将归档内单个文件直接提取回项目原位置',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          relPath: z.string().min(1),
          reveal: z.boolean().optional().default(true),
        }),
        run: async input => {
          const projectsHost = host.requireProjectsHost()
          const project = await projectsHost.resolveProject(input.projectId)
          if (!project) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          const snapshot = await projectsHost.readProjectSnapshot(project.id)
          if (!snapshot?.archive || snapshot.archive.mode !== 'archived') {
            throw new FolioError('not_archived', '当前项目尚未归档', 400)
          }
          const manifestFile = snapshot.files.find(f => f.relPath === input.relPath)
          if (!manifestFile) {
            throw new FolioError('not_found', `文件不在归档清单中: ${input.relPath}`, 404)
          }

          const archiveFileName = snapshot.archive.archiveFileName
          const extracted = await observeTask(host.tasks, {
            scope: 'projects', key: `extract:${project.id}`, title: `归档文件提取：${project.name}`,
            item: input.relPath, meta: { projectId: project.id, projectName: project.name },
          }, () => host.archiveService.extractFileInPlace({
            projectPath: project.path,
            archiveFileName,
            relPath: input.relPath,
          }))

          const settings = await host.toolManager.getSettings()
          const prevList = snapshot.archive.extractedFiles ?? []
          const nextExtracted = [
            ...prevList.filter(item => item.relPath !== input.relPath),
            {
              relPath: input.relPath,
              fingerprint: extracted.fingerprint,
              originalFingerprint: manifestFile.fingerprint,
              extractedAt: Date.now(),
            },
          ]

          await projectsHost.updateProjectArchiveMeta(
            project.id,
            {
              ...snapshot.archive,
              extractedFiles: nextExtracted,
            },
            { hideMetaDir: settings.hideMetaDir },
          )

          if (input.reveal) {
            await host.native.revealPath(extracted.extractedPath).catch(() => {})
          }
          host.runtime.events.emitInvalidate('archive', project.id)
          return extracted
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.file.extractTo',
        title: '从归档中提取或复制单个文件到指定目录',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          relPath: z.string().min(1),
          destDir: z.string().optional(),
          reveal: z.boolean().optional().default(true),
        }),
        run: async input => {
          const projectsHost = host.requireProjectsHost()
          const project = await projectsHost.resolveProject(input.projectId)
          if (!project) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          const snapshot = await projectsHost.readProjectSnapshot(project.id)
          const archiveFileName =
            snapshot?.archive?.archiveFileName || buildDefaultArchiveFileName(project.name)

          let destDir = input.destDir?.trim() ?? ''
          if (!destDir) {
            const pick = await host.native.pickFolder({
              title: `选择「${path.basename(input.relPath)}」的提取目标文件夹`,
              initialDir: project.path,
            })
            if (pick.cancelled || !pick.folderPath) {
              return { cancelled: true, extractedPath: null }
            }
            destDir = pick.folderPath
          }

          const extractedPath = await observeTask(host.tasks, {
            scope: 'projects', key: `extract:${project.id}`, title: `归档文件提取：${project.name}`,
            item: input.relPath, meta: { projectId: project.id, projectName: project.name },
          }, () => host.archiveService.extractFileToDestination({
            projectPath: project.path,
            archiveFileName,
            relPath: input.relPath,
            destDir,
          }))

          if (input.reveal) {
            await host.native.revealPath(extractedPath).catch(() => {})
          }
          return { cancelled: false, extractedPath }
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.project.exportArchive',
        title: '导出项目的 .zpaq 归档包到指定目录',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
          destDir: z.string().optional(),
          reveal: z.boolean().optional().default(true),
        }),
        run: async input => {
          const projectsHost = host.requireProjectsHost()
          const project = await projectsHost.resolveProject(input.projectId)
          if (!project) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          const snapshot = await projectsHost.readProjectSnapshot(project.id)
          if (!snapshot?.archive || snapshot.archive.mode !== 'archived') {
            throw new FolioError('not_archived', '当前项目尚未生成归档包', 400)
          }

          let destDir = input.destDir?.trim() ?? ''
          if (!destDir) {
            const pick = await host.native.pickFolder({
              title: `选择归档包「${snapshot.archive.archiveFileName}」导出目录`,
              initialDir: project.path,
            })
            if (pick.cancelled || !pick.folderPath) {
              return { cancelled: true, exportedPath: null }
            }
            destDir = pick.folderPath
          }

          const archiveFileName = snapshot.archive.archiveFileName
          const metaDirectory = await projectsHost.projectCanvasMetaDirectory(project.id)
          const exported = await observeTask(host.tasks, {
            scope: 'projects', key: `archive-export:${project.id}`, title: `导出归档包：${project.name}`,
            item: archiveFileName, meta: { projectId: project.id, projectName: project.name },
          }, () => host.archiveService.exportArchiveToDestination({
            projectPath: project.path,
            archiveFileName,
            destDir,
            metaDirectory,
          }))

          if (input.reveal) {
            await host.native.revealPath(exported.exportedPath).catch(() => {})
          }
          return {
            cancelled: false,
            exportedPath: exported.exportedPath,
            exportedFiles: exported.exportedFiles,
            ...(exported.exportedMetaDirectory ? { exportedMetaDirectory: exported.exportedMetaDirectory } : {}),
          }
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.project.mount',
        title: '将项目 .zpaq 归档挂载为只读虚拟盘符（免解压浏览）',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          allVersions: z.boolean().optional().default(false),
          driveLetter: z.string().optional(),
          openInExplorer: z.boolean().optional().default(true),
        }),
        run: async input => {
          const projectsHost = host.requireProjectsHost()
          const binaryPath = await host.toolManager.requireActiveBinary()
          if (!host.archiveService.runner.mount) {
            throw new FolioError(
              'archive_mount_unsupported',
              '当前归档运行器不支持虚拟盘挂载',
              501,
            )
          }
          const project = await projectsHost.resolveProject(input.projectId)
          if (!project) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          const snapshot = await projectsHost.readProjectSnapshot(project.id)
          if (!snapshot?.archive || snapshot.archive.mode !== 'archived') {
            throw new FolioError('not_archived', '当前项目尚未归档', 400)
          }

          const existing = host.mounts.get(project.id)
          if (existing) {
            if (input.openInExplorer && existing.info.mountPoint) {
              await host.native.openPath(existing.info.mountPoint).catch(() => {})
            }
            return { mount: existing.info, alreadyMounted: true }
          }

          const artifacts = await host.archiveService.listArchiveArtifacts(
            project.path,
            snapshot.archive.archiveFileName,
          )
          if (artifacts.volumeFiles.length === 0) {
            throw new FolioError(
              'archive_missing',
              `归档包不存在: ${snapshot.archive.archiveFileName}`,
              404,
            )
          }

          const archiveAbsPath = path.join(project.path, snapshot.archive.archiveFileName)
          const handle = await host.archiveService.runner.mount({
            binaryPath,
            projectPath: project.path,
            archiveAbsPath,
            allVersions: input.allVersions,
            driveLetter: input.driveLetter,
          })

          const info: ArchiveMountSessionInfo = {
            projectId: project.id,
            projectName: project.name,
            archiveFileName: snapshot.archive.archiveFileName,
            mountPoint: handle.mountPoint,
            allVersions: Boolean(input.allVersions),
            startedAt: Date.now(),
            pid: handle.pid,
          }
          host.mounts.set(project.id, { info, handle })

          void handle.onExit.then(() => {
            const current = host.mounts.get(project.id)
            if (current?.handle === handle) {
              host.mounts.delete(project.id)
              host.runtime.events.emitInvalidate('archive', project.id)
            }
          })

          if (input.openInExplorer && info.mountPoint) {
            await host.native.openPath(info.mountPoint).catch(() => {})
          }
          host.runtime.events.emitInvalidate('archive', project.id)
          return { mount: info, alreadyMounted: false }
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.project.unmount',
        title: '卸载已挂载的项目 .zpaq 只读虚拟盘',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
        }),
        run: async input => {
          const unmounted = await host.unmountProjectIfMounted(input.projectId)
          return { unmounted }
        },
      }),
    ),
  ]
}
