import { z } from 'zod'
import {
  FolioError,
  defineAction,
  type ProjectDetailResult,
  type ProjectManifest,
  type ProjectSummary,
} from '@folio/base-contract'
import { getAiStatus, resolveAiRoute } from './ai-extractor.js'
import { buildAiExtractionPrompts, buildProjectSample } from './ai-sampler.js'
import {
  applyManualContent,
  clearAiContent,
  removeTagsFromAllLayers,
  resolveProjectLayers,
  type ProjectContentPatch,
} from './layers.js'
import {
  EMPTY_CHANGE_SUMMARY,
  buildProjectSummary,
  createProjectTaskProgress,
  type ScanDeps,
  type ScanHelpers,
} from './scan.js'

/** meta / ai / batch 动作只依赖扫描与同步层。 */
export type ProjectActionDeps = ScanDeps & ScanHelpers

/** `projects.meta.update`、`projects.meta.clearAi` 共 2 个动作。 */
export function registerProjectMetaActions(deps: ProjectActionDeps): (() => void)[] {
  const {
    runtime,
    metaStore,
    resolveProjectById,
    runScanInWorker,
    ensureCoverThumbnail,
    upsertProjectsInIndex,
  } = deps

  return [
    runtime.registerAction(
      defineAction({
        id: 'projects.meta.update',
        title: '更新项目摘要、类型、标签或封面',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          summary: z.string().optional(),
          projectType: z.string().optional(),
          tags: z.array(z.string()).optional(),
          removeTags: z.array(z.string()).optional(),
          coverRelPath: z.string().nullable().optional(),
        }),
        run: async (input): Promise<ProjectDetailResult> => {
          const currentSummary = await resolveProjectById(input.projectId)
          if (!currentSummary) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          let manifest = await metaStore.readManifest(currentSummary.path, currentSummary.id)
          if (!manifest) {
            const scanRes = await runScanInWorker(currentSummary.path, null)
            manifest = { ...scanRes.manifest, projectId: currentSummary.id, name: currentSummary.name }
          }

          let nextCoverRelPath = manifest.coverRelPath
          if (input.coverRelPath !== undefined) {
            if (input.coverRelPath === null) {
              nextCoverRelPath = null
            } else {
              const target = input.coverRelPath
              const existsInManifest = manifest.groups.some(g =>
                g.files.some(f => f.relPath === target),
              )
              if (!existsInManifest) {
                throw new FolioError('invalid_cover', `封面文件不在项目清单中: ${target}`, 400)
              }
              nextCoverRelPath = target
            }
          }

          const removeSet = new Set(
            (input.removeTags ?? []).map(t => t.trim()).filter(Boolean),
          )
          const afterRemove =
            removeSet.size > 0 ? removeTagsFromAllLayers(manifest, removeSet) : manifest

          const cleanTags =
            input.tags !== undefined
              ? Array.from(new Set(input.tags.map(t => t.trim()).filter(Boolean)))
              : undefined

          // 人工编辑只写 manual 层；AI 层原样保留，扁平字段由此重新投影。
          const patch: ProjectContentPatch = {
            ...(input.summary === undefined ? {} : { summary: input.summary }),
            ...(input.projectType === undefined ? {} : { projectType: input.projectType }),
            ...(cleanTags === undefined ? {} : { tags: cleanTags }),
          }
          const withContent =
            Object.keys(patch).length > 0 ? applyManualContent(afterRemove, patch) : afterRemove

          const updatedManifest: ProjectManifest = {
            ...withContent,
            updatedAt: Date.now(),
            coverRelPath: nextCoverRelPath,
          }
          const coverThumbFile = await ensureCoverThumbnail(currentSummary.path, updatedManifest)
          const finalManifest: ProjectManifest = {
            ...updatedManifest,
            coverThumbFile,
          }

          const writeRes = await metaStore.writeManifest(currentSummary.path, finalManifest)
          const nextSummary = buildProjectSummary({
            libraryId: currentSummary.libraryId,
            projectPath: currentSummary.path,
            manifest: finalManifest,
            hasChanges: currentSummary.hasChanges,
            changeSummary: currentSummary.changeSummary,
            missing: currentSummary.missing,
            metaWritable: writeRes.metaWritable,
          })
          await upsertProjectsInIndex(currentSummary.libraryId, null, [nextSummary], false)
          runtime.events.emitInvalidate('projects', currentSummary.id)
          return { summary: nextSummary, manifest: finalManifest }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.meta.clearAi',
        title: '清空项目 AI 内容（保留人工内容与技术元信息）',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
        }),
        run: async (
          input,
        ): Promise<ProjectDetailResult & { cleared: boolean; reason?: 'no-ai-content' | 'legacy-manifest' }> => {
          const currentSummary = await resolveProjectById(input.projectId)
          if (!currentSummary) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          const manifest = await metaStore.readManifest(currentSummary.path, currentSummary.id)
          if (!manifest) {
            throw new FolioError('project_not_found', `项目清单缺失: ${input.projectId}`, 404)
          }

          // 旧版清单没有分层：清空只会把旧内容整体留作人工内容，等于静默无效。
          if (manifest.layers === undefined) {
            return {
              summary: currentSummary,
              manifest,
              cleared: false,
              reason: 'legacy-manifest',
            }
          }

          const cleared = clearAiContent(manifest)
          const changed = cleared !== manifest
          const finalManifest = changed ? cleared : manifest
          const coverThumbFile = changed
            ? await ensureCoverThumbnail(currentSummary.path, finalManifest)
            : (finalManifest.coverThumbFile ?? null)
          const nextManifest: ProjectManifest = { ...finalManifest, coverThumbFile }

          if (!changed) {
            return {
              summary: currentSummary,
              manifest: nextManifest,
              cleared: false,
              reason: 'no-ai-content',
            }
          }

          const writeRes = await metaStore.writeManifest(currentSummary.path, nextManifest)
          const nextSummary = buildProjectSummary({
            libraryId: currentSummary.libraryId,
            projectPath: currentSummary.path,
            manifest: nextManifest,
            hasChanges: currentSummary.hasChanges,
            changeSummary: currentSummary.changeSummary,
            missing: currentSummary.missing,
            metaWritable: writeRes.metaWritable,
          })
          await upsertProjectsInIndex(currentSummary.libraryId, null, [nextSummary], false)
          runtime.events.emitInvalidate('projects', currentSummary.id)
          return { summary: nextSummary, manifest: nextManifest, cleared: true }
        },
      }),
    ),
  ]
}

/** `projects.ai.*` 四个 + `projects.batch.*` 两个，共 6 个动作。 */
export function registerProjectAiBatchActions(deps: ProjectActionDeps): (() => void)[] {
  const {
    runtime,
    tasks,
    indexStore,
    metaStore,
    aiPromptStore,
    readLlm,
    readDefaultModel,
    readFolioLlm,
    resolveProjectById,
    runScanInWorker,
    extractSingleProjectWithAi,
    syncSingleProject,
    upsertProjectsInIndex,
  } = deps

  return [
    runtime.registerAction(
      defineAction({
        id: 'projects.ai.status',
        title: '检查 DSH 模型连接与可用 AI 路由',
        tier: 'read',
        input: z.object({}).default({}),
        run: async () => getAiStatus(readLlm(), readDefaultModel(), readFolioLlm?.()),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.ai.previewSample',
        title: '预览将发送给 AI 的项目采样与提示词',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
        }),
        run: async input => {
          const summary = await resolveProjectById(input.projectId)
          if (!summary) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          let manifest = await metaStore.readManifest(summary.path, summary.id)
          if (!manifest) {
            const scanRes = await runScanInWorker(summary.path, null)
            manifest = { ...scanRes.manifest, projectId: summary.id, name: summary.name }
          }
          const sample = await buildProjectSample(summary.path, manifest)
          const { system, user } = buildAiExtractionPrompts(
            sample,
            await aiPromptStore.readOverrides(),
          )
          return {
            sample,
            systemPrompt: system,
            userPrompt: user,
          }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.ai.extract',
        title: 'AI 采样并提取单个项目元数据',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          applyCover: z.boolean().optional().default(true),
          provider: z.string().optional(),
          model: z.string().optional(),
        }),
        run: async input => {
          const summary = await resolveProjectById(input.projectId)
          if (!summary) {
            throw new FolioError('project_not_found', `项目不存在: ${input.projectId}`, 404)
          }
          await resolveAiRoute(
            readLlm(),
            readDefaultModel(),
            {
              provider: input.provider,
              model: input.model,
            },
            readFolioLlm?.(),
          )
          const handle = tasks.enqueue({
            scope: 'projects',
            queue: 'projects-ai',
            concurrency: 1,
            pausable: false,
            cancellable: true,
            title: `AI 提取项目信息：${summary.name}`,
            meta: { projectId: summary.id, projectName: summary.name, mode: 'ai-single' },
            run: async helpers => {
              helpers.reportProgress({
                current: 0,
                total: 1,
                message: `正在分析目录与说明文档：${summary.name}`,
              })
              const res = await extractSingleProjectWithAi(summary, {
                applyCover: input.applyCover,
                provider: input.provider,
                model: input.model,
                signal: helpers.signal,
              })
              helpers.reportProgress({
                current: 1,
                total: 1,
                message: `已完成 AI 提取：${summary.name}`,
              })
              return res
            },
          })
          return handle.done
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.ai.extractBatch',
        title: '后台队列批量 AI 提取项目元数据',
        tier: 'modify',
        input: z.object({
          libraryId: z.string().optional(),
          projectIds: z.array(z.string().min(1)).optional(),
          onlyUnextracted: z.boolean().optional().default(false),
          applyCover: z.boolean().optional().default(true),
          provider: z.string().optional(),
          model: z.string().optional(),
          retryOf: z.string().optional(),
        }),
        run: async input => {
          await resolveAiRoute(
            readLlm(),
            readDefaultModel(),
            {
              provider: input.provider,
              model: input.model,
            },
            readFolioLlm?.(),
          )
          const idx = await indexStore.read()
          const idSet = input.projectIds ? new Set(input.projectIds) : null
          const targets = idx.projects.filter(p => {
            if (p.missing) return false
            if (idSet && !idSet.has(p.id)) return false
            if (input.libraryId && p.libraryId !== input.libraryId) return false
            if (input.onlyUnextracted && p.aiExtractedAt !== null) return false
            return true
          })

          if (targets.length === 0) {
            return { task: null, total: 0 }
          }

          const handle = tasks.enqueue({
            scope: 'projects',
            queue: 'projects-ai',
            concurrency: 1,
            pausable: true,
            cancellable: true,
            title: `AI 批量提取 (${targets.length} 个项目)`,
            retry: {
              kind: 'projects-ai-batch',
              params: {
                applyCover: input.applyCover,
                ...(input.provider ? { provider: input.provider } : {}),
                ...(input.model ? { model: input.model } : {}),
              },
            },
            ...(input.retryOf ? { retryOf: input.retryOf } : {}),
            meta: { total: targets.length, mode: 'ai-batch' },
            run: async helpers => {
              let succeeded = 0
              let failed = 0
              const progress = createProjectTaskProgress(helpers, targets)
              helpers.items.define(
                targets.map(target => ({ key: target.id, label: target.name })),
              )
              for (let i = 0; i < targets.length; i += 1) {
                await helpers.items.checkpoint()
                const target = targets[i]!
                progress.setStatus(i, 'running')
                helpers.items.begin(target.id)
                progress.report(`AI 提取 (${i + 1}/${targets.length})：${target.name}`)
                try {
                  await extractSingleProjectWithAi(target, {
                    applyCover: input.applyCover,
                    provider: input.provider,
                    model: input.model,
                    signal: helpers.signal,
                  })
                  succeeded += 1
                  helpers.items.succeed(target.id)
                  progress.setStatus(i, 'completed')
                } catch (err) {
                  if (helpers.signal.aborted) {
                    helpers.items.cancel(target.id, '已取消')
                    progress.setStatus(i, 'cancelled')
                    progress.report(`已取消 AI 提取：${target.name}`)
                    throw err
                  }
                  failed += 1
                  helpers.items.fail(target.id, err)
                  progress.setStatus(i, 'failed', err)
                }
              }
              progress.report(`AI 批量提取完成（成功 ${succeeded}${failed > 0 ? `，失败 ${failed}` : ''}）`)
              return { succeeded, failed }
            },
          })

          return { task: handle.snapshot(), total: targets.length }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.batch.tag',
        title: '批量添加或移除项目标签',
        tier: 'modify',
        input: z.object({
          projectIds: z.array(z.string().min(1)).min(1),
          addTags: z.array(z.string()).optional().default([]),
          removeTags: z.array(z.string()).optional().default([]),
        }),
        run: async input => {
          const addClean = input.addTags.map(t => t.trim()).filter(Boolean)
          const removeSet = new Set(input.removeTags.map(t => t.trim()).filter(Boolean))
          const idx = await indexStore.read()
          const targetSet = new Set(input.projectIds)
          const targets = idx.projects.filter(p => targetSet.has(p.id))
          const updatedSummaries: ProjectSummary[] = []

          for (const summary of targets) {
            let manifest = await metaStore.readManifest(summary.path, summary.id)
            if (!manifest) {
              const scanRes = await runScanInWorker(summary.path, null)
              manifest = { ...scanRes.manifest, projectId: summary.id, name: summary.name }
            }
            // 移除标签是显式意图，作用于人工层与 AI 层；新增标签只写人工层。
            const afterRemove = removeTagsFromAllLayers(manifest, removeSet)
            const manualTags = resolveProjectLayers(afterRemove).manual.tags
            const nextManifest: ProjectManifest =
              addClean.length > 0
                ? applyManualContent(afterRemove, {
                    tags: Array.from(new Set([...manualTags, ...addClean])),
                  })
                : afterRemove
            const writeRes = await metaStore.writeManifest(summary.path, nextManifest)
            updatedSummaries.push(
              buildProjectSummary({
                libraryId: summary.libraryId,
                projectPath: summary.path,
                manifest: nextManifest,
                hasChanges: summary.hasChanges,
                changeSummary: summary.changeSummary,
                missing: summary.missing,
                metaWritable: writeRes.metaWritable,
              }),
            )
          }

          if (updatedSummaries.length > 0) {
            await indexStore.update(curr => {
              const map = new Map(updatedSummaries.map(s => [s.id, s]))
              return {
                ...curr,
                projects: curr.projects.map(p => map.get(p.id) ?? p),
              }
            })
            runtime.events.emitInvalidate('projects')
          }
          return { updatedCount: updatedSummaries.length }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.batch.sync',
        title: '后台批量增量更新项目元数据',
        tier: 'modify',
        input: z.object({
          libraryId: z.string().optional(),
          projectIds: z.array(z.string().min(1)).optional(),
          onlyChanged: z.boolean().optional().default(true),
          retryOf: z.string().optional(),
        }),
        run: async input => {
          const idx = await indexStore.read()
          const idSet = input.projectIds ? new Set(input.projectIds) : null
          const targets = idx.projects.filter(p => {
            if (idSet && !idSet.has(p.id)) return false
            if (input.libraryId && p.libraryId !== input.libraryId) return false
            if (input.onlyChanged && !p.hasChanges) return false
            return true
          })

          if (targets.length === 0) {
            return { task: null, total: 0 }
          }

          const handle = tasks.enqueue({
            scope: 'projects',
            queue: 'projects-scan',
            concurrency: 2,
            pausable: true,
            cancellable: true,
            title: `批量增量更新 (${targets.length} 个项目)`,
            retry: {
              kind: 'projects-batch-sync',
              params: { onlyChanged: input.onlyChanged },
            },
            ...(input.retryOf ? { retryOf: input.retryOf } : {}),
            meta: { total: targets.length, mode: 'batch-sync' },
            run: async helpers => {
              let synced = 0
              let failed = 0
              const progress = createProjectTaskProgress(helpers, targets)
              helpers.items.define(
                targets.map(target => ({ key: target.id, label: target.name })),
              )
              for (let i = 0; i < targets.length; i += 1) {
                await helpers.items.checkpoint()
                const target = targets[i]!
                progress.setStatus(i, 'running')
                helpers.items.begin(target.id)
                progress.report(`增量更新 (${i + 1}/${targets.length})：${target.name}`)
                try {
                  await syncSingleProject(target, helpers.signal)
                  helpers.items.succeed(target.id)
                } catch (err) {
                  if (helpers.signal.aborted) {
                    helpers.items.cancel(target.id, '已取消')
                    progress.setStatus(i, 'cancelled')
                    progress.report(`增量更新中止：${target.name}`)
                    throw err
                  }
                  failed += 1
                  helpers.items.fail(target.id, err)
                  progress.setStatus(i, 'failed', err)
                  continue
                }
                progress.setStatus(i, 'completed')
                synced += 1
              }
              progress.report(
                `已完成 ${synced} 个项目的增量更新${failed > 0 ? `，失败 ${failed}` : ''}`,
              )
              return { synced, failed }
            },
          })

          return { task: handle.snapshot(), total: targets.length }
        },
      }),
    ),
  ]
}