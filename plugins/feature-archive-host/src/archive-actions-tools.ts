import fsp from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
  FolioError,
  defineAction,
  type ProjectArchiveMetaInfo,
  type ProjectHostRecord,
} from '@folio/base-contract'
import {
  ArchiveCompressionMethodSchema,
  ArchiveSourceDisposalSchema,
} from './types.js'
import {
  enqueueArchiveThumbs,
  enqueueProjectPack,
  isPackPending,
  requirePackTool,
  type ArchiveHostContext,
} from './archive-tasks.js'

/**
 * 工具链、打包与维护类动作：zpaqfranz 安装 / 配置 / 缓存，打包、批量打包、补缩略图、完整性校验，
 * 以及归档态下的文件盘点与清理。只依赖 `ArchiveHostContext` 的签名，不 import 组合根。
 */
export function createArchiveToolActionDisposers(host: ArchiveHostContext): Array<() => void> {
  return [
    host.runtime.registerAction(
      defineAction({
        id: 'archive.tool.status',
        title: '查询 zpaqfranz 归档引擎安装状态与缓存统计',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => host.getStatusWithMounts(),
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.tool.download',
        title: '一键下载安装 zpaqfranz 到插件固定目录',
        tier: 'modify',
        input: z
          .object({
            mirrorPrefix: z.string().optional(),
            directUrl: z.string().optional(),
          })
          .default({}),
        run: async input => {
          const handle = host.tasks.enqueue({
            scope: 'projects',
            queue: 'archive-ops',
            concurrency: 1,
            pausable: false,
            cancellable: true,
            title: '下载安装 zpaqfranz 归档引擎',
            meta: { mode: 'tool-download' },
            run: async helpers => {
              const status = await host.toolManager.downloadManagedBinary({
                mirrorPrefix: input.mirrorPrefix,
                directUrl: input.directUrl,
                signal: helpers.signal,
                onProgress: p => {
                  helpers.reportProgress(p)
                },
              })
              host.runtime.events.emitInvalidate('archive')
              return { ...status, activeMounts: host.listActiveMountInfos() }
            },
          })
          return { task: handle.snapshot() }
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.tool.pickLocal',
        title: '手动选择本地 zpaqfranz.exe 导入固定目录',
        tier: 'modify',
        input: z
          .object({
            filePath: z.string().optional(),
          })
          .default({}),
        run: async input => {
          let chosenPath = input.filePath?.trim() ?? ''
          if (!chosenPath) {
            const pick = await host.native.pickFiles({
              title: '选择本地 zpaqfranz.exe 程序',
              filter: '可执行程序 (*.exe)|*.exe|所有文件 (*.*)|*.*',
              multi: false,
            })
            if (pick.cancelled || pick.paths.length === 0) {
              return { cancelled: true, status: await host.getStatusWithMounts() }
            }
            chosenPath = pick.paths[0]!
          }
          await host.toolManager.importLocalBinary(chosenPath)
          host.runtime.events.emitInvalidate('archive')
          return { cancelled: false, status: await host.getStatusWithMounts() }
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.tool.revealDir',
        title: '在资源管理器中打开 zpaqfranz 托管工具目录',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => {
          await fsp.mkdir(host.toolManager.managedDir, { recursive: true })
          const existsExe = await fsp.stat(host.toolManager.managedBinaryPath).catch(() => null)
          return host.native.revealPath(
            existsExe ? host.toolManager.managedBinaryPath : host.toolManager.managedDir,
          )
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.settings.update',
        title: '更新归档备份插件配置',
        tier: 'modify',
        input: z.object({
          mirrorPrefix: z.string().optional(),
          customBinaryPath: z.string().nullable().optional(),
          defaultSourceDisposal: ArchiveSourceDisposalSchema.optional(),
          extractCacheMaxMb: z.number().int().min(64).max(16384).optional(),
          hideMetaDir: z.boolean().optional(),
          chunkSizeGb: z.number().min(0.25).max(1024).optional(),
          compressionMethod: ArchiveCompressionMethodSchema.optional(),
          useSequentialExtract: z.boolean().optional(),
        }),
        run: async input => {
          const updated = await host.toolManager.updateSettings(input)
          if (input.hideMetaDir !== undefined && host.projectsHost) {
            const projects = await host.projectsHost.listProjects()
            await Promise.all(
              projects.map(p =>
                host.projectsHost!.setProjectMetaDirHidden(p.path, updated.hideMetaDir),
              ),
            )
          }
          host.runtime.events.emitInvalidate('archive')
          return host.getStatusWithMounts()
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.cache.clear',
        title: '清空临时提取文件缓存',
        tier: 'modify',
        input: z.object({}).default({}),
        run: async () => {
          const cacheStats = await host.toolManager.clearExtractCache()
          host.runtime.events.emitInvalidate('archive')
          return { cacheStats }
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.project.pack',
        title: '生成完整缩略图并将项目打包去重归档为 .zpaq',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          sourceDisposal: ArchiveSourceDisposalSchema.optional(),
        }),
        run: async input => {
          const projectsHost = host.requireProjectsHost()
          const project = await projectsHost.resolveProject(input.projectId)
          if (!project) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          const tool = await requirePackTool(host)
          if (isPackPending(project.id, host.tasks.listTasks('projects'))) {
            throw new FolioError('archive_pack_pending', '项目已在归档队列中', 409)
          }
          return { task: enqueueProjectPack(host, projectsHost, project, tool, input.sourceDisposal) }
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.projects.packBatch',
        title: '按顺序将选中的未归档项目加入归档队列',
        tier: 'modify',
        input: z.object({
          projectIds: z.array(z.string().min(1)).min(1),
          sourceDisposal: ArchiveSourceDisposalSchema.optional(),
        }),
        run: async input => {
          const projectsHost = host.requireProjectsHost()
          const projectIds = [...new Set(input.projectIds)]
          const selected = await Promise.all(projectIds.map(id => projectsHost.resolveProject(id)))
          const eligible = selected.filter((project): project is ProjectHostRecord => Boolean(project && !project.archived))
          if (eligible.length === 0) return { tasks: [], skippedCount: projectIds.length }

          const tool = await requirePackTool(host)
          const existingTasks = host.tasks.listTasks('projects')
          const queued = eligible
            .filter(project => !isPackPending(project.id, existingTasks))
            .map(project => enqueueProjectPack(host, projectsHost, project, tool, input.sourceDisposal))
          return { tasks: queued, skippedCount: projectIds.length - queued.length }
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.project.rebuildThumbs',
        title: '从归档包为选中的文件补缩略图',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          relPaths: z.array(z.string().min(1)).min(1),
        }),
        run: async input => {
          const handle = await enqueueArchiveThumbs(host, {
            projectId: input.projectId,
            relPaths: input.relPaths,
          })
          return { task: handle.snapshot() }
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.project.verify',
        title: '校验项目 .zpaq 归档包完整性',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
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

          const handle = host.tasks.enqueue({
            scope: 'projects',
            queue: 'archive-ops',
            concurrency: 1,
            pausable: false,
            cancellable: true,
            title: `校验归档：${project.name}`,
            meta: { projectId: project.id, projectName: project.name, mode: 'archive-verify' },
            run: async helpers => {
              helpers.reportProgress({
                current: 10,
                total: 100,
                message: `正在校验 ${archiveMeta.archiveFileName}…`,
              })
              await host.archiveService.runner.test({
                binaryPath,
                projectPath: project.path,
                archiveFileName: archiveMeta.archiveFileName,
                signal: helpers.signal,
                onProgress: (pct, line) => {
                  helpers.reportProgress({
                    current: pct !== null ? Math.min(95, Math.round(pct)) : 50,
                    total: 100,
                    message: `校验中：${line}`,
                  })
                },
              })
              const nextMeta: ProjectArchiveMetaInfo = {
                ...archiveMeta,
                verifiedAt: Date.now(),
              }
              await projectsHost.updateProjectArchiveMeta(project.id, nextMeta)
              helpers.reportProgress({
                current: 100,
                total: 100,
                message: `校验通过：${archiveMeta.archiveFileName}`,
              })
              return { verified: true, verifiedAt: nextMeta.verifiedAt }
            },
          })

          return { task: handle.snapshot() }
        },
      }),
    ),
  ]
}

/**
 * 归档态维护动作：现存文件盘点、残留归档包清理、未修改提取文件清理。
 * 注册顺序位于 `archive.project.restore` 之后，与拆分前一致。
 */
export function createArchiveMaintenanceActionDisposers(host: ArchiveHostContext): Array<() => void> {
  return [
    host.runtime.registerAction(
      defineAction({
        id: 'archive.project.inspectLive',
        title: '分类检查项目磁盘中现存文件及残留归档包',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
        }),
        run: async input => {
          const projectsHost = host.requireProjectsHost()
          const inspection = await projectsHost.inspectArchivedLiveFiles(input.projectId)
          if (inspection.archived) {
            return { ...inspection, leftoverArchiveFiles: [] }
          }
          const project = await projectsHost.resolveProject(input.projectId)
          if (!project) {
            return { ...inspection, leftoverArchiveFiles: [] }
          }
          const leftoverArchiveFiles: Array<{ name: string; size: number }> = []
          const dirEntries = await fsp.readdir(project.path, { withFileTypes: true }).catch(() => [])
          for (const entry of dirEntries) {
            if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.zpaq')) continue
            const st = await fsp.stat(path.join(project.path, entry.name)).catch(() => null)
            if (st?.isFile()) {
              leftoverArchiveFiles.push({ name: entry.name, size: st.size })
            }
          }
          return { ...inspection, leftoverArchiveFiles }
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.project.removeLeftoverArchive',
        title: '清理已解包项目根目录残留的 .zpaq 归档包',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          archiveFileName: z.string().min(1),
          disposal: z.enum(['recycle', 'delete']).optional().default('recycle'),
        }),
        run: async input => {
          const projectsHost = host.requireProjectsHost()
          const project = await projectsHost.resolveProject(input.projectId)
          if (!project) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          const safeName = path.basename(input.archiveFileName)
          if (
            !safeName ||
            safeName !== input.archiveFileName ||
            !safeName.toLowerCase().endsWith('.zpaq')
          ) {
            throw new FolioError('invalid_archive_name', '非法归档文件名', 400)
          }
          const settings = await host.toolManager.getSettings()
          await host.archiveService.disposeSourceEntries(project.path, [safeName], input.disposal)
          await projectsHost.updateProjectArchiveMeta(project.id, null, {
            rescanIfLive: true,
            hideMetaDir: settings.hideMetaDir,
          })
          host.runtime.events.emitInvalidate('archive', project.id)
          return { removed: safeName }
        },
      }),
    ),

    host.runtime.registerAction(
      defineAction({
        id: 'archive.project.cleanExtracted',
        title: '直接删除已归档项目中未修改的临时提取文件',
        tier: 'modify',
        risk: 'critical',
        input: z.object({
          projectId: z.string().min(1),
          relPaths: z.array(z.string().min(1)).optional(),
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
          const inspection = await projectsHost.inspectArchivedLiveFiles(project.id)
          const filterSet = input.relPaths ? new Set(input.relPaths) : null

          const cleanTargets = inspection.cleanExtracted
            .map(f => f.relPath)
            .filter(rel => !filterSet || filterSet.has(rel))
          const skippedModifiedCount = filterSet
            ? inspection.modifiedExtracted.filter(f => filterSet.has(f.relPath)).length
            : inspection.modifiedExtracted.length

          const settings = await host.toolManager.getSettings()
          const removedCount = await host.archiveService.removeFilesAndPruneDirs(
            project.path,
            cleanTargets,
            'delete',
          )
          const removedSet = new Set(cleanTargets)
          const nextExtracted = (snapshot.archive.extractedFiles ?? []).filter(
            item => !removedSet.has(item.relPath),
          )
          await projectsHost.updateProjectArchiveMeta(
            project.id,
            {
              ...snapshot.archive,
              extractedFiles: nextExtracted,
            },
            { hideMetaDir: settings.hideMetaDir },
          )
          host.runtime.events.emitInvalidate('archive', project.id)
          return {
            removedCount,
            removedRelPaths: cleanTargets,
            skippedModifiedCount,
          }
        },
      }),
    ),
  ]
}
