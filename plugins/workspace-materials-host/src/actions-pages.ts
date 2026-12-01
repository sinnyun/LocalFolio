import { z } from 'zod'
import { FolioError, defineAction, type TaskRunHelpers } from '@folio/base-contract'
import { normalizeLocalPath } from './dialogs.js'
import type { MaterialsHostContext } from './host-context.js'
import {
  A3_LANDSCAPE_HEIGHT_PT,
  A3_LANDSCAPE_WIDTH_PT,
  ARTBOARD_SPACING_PT,
  ExportRequestSchema,
  MaterialFieldsSchema,
  type MaterialFields,
  type VectorCraftSymbolicCommand,
} from './types.js'
import {
  buildEnsureHeaderLayerCommands,
  buildHeaderCommandsForArtboard,
  formatPageNumber,
  formatSpecLine,
  parseVectorCraftDocument,
} from './vectorcraft-parser.js'

/**
 * 文件与页面解析、页头写入、结构增删改、reorder、normalizeA3、syncAllHeaders、
 * VectorCraft 会话与导出（12 个动作）。注册顺序保持原 `host.ts` 421–985 的声明序。
 */
export function registerMaterialsPageActions(host: MaterialsHostContext): Array<() => void> {
  const { store, bridge, dialogProvider, tasks, runtime } = host

  return [
    runtime.registerAction(
      defineAction({
        id: 'materials.files.inspect',
        title: '解析单个 .vectorcraft 文件画板与物料信息',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
          fileId: z.string().min(1),
        }),
        run: async input => {
          const { fileRef } = await host.resolveProjectFile(input.projectId, input.fileId)
          return host.inspectSingleFile(fileRef)
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.project.inspect',
        title: '解析项目内全部 .vectorcraft 文件与页面',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
        }),
        run: async input => {
          const project = await store.getProject(input.projectId)
          const live = await bridge.probeLiveControl()
          const files = await Promise.all(
            project.files.map(f => host.inspectSingleFile(f, live.documents)),
          )
          return {
            project,
            files,
            liveConnected: live.connected,
            liveActiveDocumentPath: live.activePath,
          }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.pages.updateHeader',
        title: '写入画板顶部物料信息并同步到 VectorCraft 文件',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          fileId: z.string().min(1),
          artboardIndex: z.number().int().min(0),
          fields: MaterialFieldsSchema,
          renameArtboard: z.boolean().default(true),
        }),
        run: async input => {
          const { project, fileRef } = await host.resolveProjectFile(
            input.projectId,
            input.fileId,
          )
          const sidecar = await store.getFileSidecar(fileRef.path)
          const parsed = await parseVectorCraftDocument(fileRef.path, {
            fileId: fileRef.id,
            fileName: fileRef.name,
            sidecarEntries: sidecar,
          })
          const page = parsed.pages.find(p => p.artboardIndex === input.artboardIndex)
          if (!page) {
            throw new FolioError('artboard_not_found', `画板索引超出范围: ${input.artboardIndex}`, 404)
          }

          const cleanFields: MaterialFields = {
            title: input.fields.title.trim(),
            showProjectName: Boolean(input.fields.showProjectName),
            projectNameOverride: input.fields.projectNameOverride.trim(),
            material: input.fields.material.trim(),
            craft: input.fields.craft.trim(),
            size: input.fields.size.trim(),
            quantity: input.fields.quantity.trim(),
            note: input.fields.note.trim(),
          }

          const existingGroups = parsed.headerGroupsByArtboardIndex.get(page.artboardIndex) ?? []
          const cmds: VectorCraftSymbolicCommand[] = [
            ...buildEnsureHeaderLayerCommands(parsed.headerLayerId),
            ...buildHeaderCommandsForArtboard({
              artboardIndex: page.artboardIndex,
              x: page.x,
              y: page.y,
              width: page.widthPt,
              height: page.heightPt,
              fields: cleanFields,
              projectDisplayName: project.name,
              existingHeaderGroups: existingGroups,
              renameArtboard: input.renameArtboard,
            }),
          ]

          const batchRes = await bridge.runBatchOnFile(fileRef.path, cmds, { save: true })

          await store.setPageSidecar(fileRef.path, {
            artboardKey: page.artboardKey,
            fields: cleanFields,
            lastRenderedSpecText: formatSpecLine(cleanFields) || '待填写物料信息',
            lastRenderedTitle: cleanFields.title || `第 ${page.pageNumber} 页`,
            updatedAt: Date.now(),
          })

          const fileState = await host.inspectSingleFile(fileRef)
          host.invalidate(fileRef.path)
          return {
            file: fileState,
            usedLiveControl: batchRes.usedLiveControl,
          }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.pages.add',
        title: '新增固定 A3 横版画板页面',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          fileId: z.string().min(1),
          fields: MaterialFieldsSchema.optional(),
        }),
        run: async input => {
          const { project, fileRef } = await host.resolveProjectFile(
            input.projectId,
            input.fileId,
          )
          const before = await parseVectorCraftDocument(fileRef.path, {
            fileId: fileRef.id,
            fileName: fileRef.name,
          })
          const newIndex = before.pages.length
          const pageNum = formatPageNumber(newIndex)
          const initFields: MaterialFields = {
            title: input.fields?.title?.trim() || `第 ${pageNum} 页`,
            showProjectName: Boolean(input.fields?.showProjectName),
            projectNameOverride: input.fields?.projectNameOverride?.trim() ?? '',
            material: input.fields?.material?.trim() ?? '',
            craft: input.fields?.craft?.trim() ?? '',
            size: input.fields?.size?.trim() ?? '',
            quantity: input.fields?.quantity?.trim() ?? '',
            note: input.fields?.note?.trim() ?? '',
          }

          const last = before.pages[before.pages.length - 1]
          const newX = last ? last.x + last.widthPt + ARTBOARD_SPACING_PT : 0
          const newY = last ? last.y : 0

          const cmds: VectorCraftSymbolicCommand[] = [
            {
              command: 'artboard.new',
              params: {
                x: newX,
                y: newY,
                width: A3_LANDSCAPE_WIDTH_PT,
                height: A3_LANDSCAPE_HEIGHT_PT,
                name: initFields.title,
              },
            },
            ...buildEnsureHeaderLayerCommands(before.headerLayerId),
            ...buildHeaderCommandsForArtboard({
              artboardIndex: newIndex,
              x: newX,
              y: newY,
              width: A3_LANDSCAPE_WIDTH_PT,
              height: A3_LANDSCAPE_HEIGHT_PT,
              fields: initFields,
              projectDisplayName: project.name,
              existingHeaderGroups: [],
              renameArtboard: false,
            }),
          ]

          await bridge.runBatchOnFile(fileRef.path, cmds, { save: true })

          const after = await parseVectorCraftDocument(fileRef.path, {
            fileId: fileRef.id,
            fileName: fileRef.name,
          })
          const createdPage = after.pages[newIndex]
          if (createdPage) {
            await store.setPageSidecar(fileRef.path, {
              artboardKey: createdPage.artboardKey,
              fields: initFields,
              lastRenderedSpecText: formatSpecLine(initFields) || '待填写物料信息',
              lastRenderedTitle: initFields.title,
              updatedAt: Date.now(),
            })
          }

          const fileState = await host.inspectSingleFile(fileRef)
          host.invalidate(fileRef.path)
          return { file: fileState, addedIndex: newIndex }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.pages.duplicate',
        title: '复制画板页面并重排自动更新序号',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          fileId: z.string().min(1),
          artboardIndex: z.number().int().min(0),
        }),
        run: async input => {
          const { project, fileRef } = await host.resolveProjectFile(
            input.projectId,
            input.fileId,
          )
          const sidecar = await store.getFileSidecar(fileRef.path)
          const before = await parseVectorCraftDocument(fileRef.path, {
            fileId: fileRef.id,
            fileName: fileRef.name,
            sidecarEntries: sidecar,
          })
          const sourcePage = before.pages.find(p => p.artboardIndex === input.artboardIndex)
          if (!sourcePage) {
            throw new FolioError('artboard_not_found', `画板不存在: ${input.artboardIndex}`, 404)
          }

          await bridge.runBatchOnFile(
            fileRef.path,
            [
              {
                command: 'artboard.duplicate',
                params: {
                  index: input.artboardIndex,
                  art: true,
                  lockedAndHidden: true,
                },
              },
              {
                command: 'artboard.rearrange',
                params: {
                  layout: 'row',
                  spacing: ARTBOARD_SPACING_PT,
                  moveArtwork: true,
                  lockedAndHidden: true,
                },
              },
            ],
            { save: true },
          )

          const after = await parseVectorCraftDocument(fileRef.path, {
            fileId: fileRef.id,
            fileName: fileRef.name,
            sidecarEntries: await store.getFileSidecar(fileRef.path),
          })
          const duplicatedPage = after.pages[after.pages.length - 1]
          if (duplicatedPage) {
            const copiedFields: MaterialFields = {
              ...sourcePage.fields,
              title: `${sourcePage.fields.title || sourcePage.artboardName} 副本`,
            }
            await store.setPageSidecar(fileRef.path, {
              artboardKey: duplicatedPage.artboardKey,
              fields: copiedFields,
              lastRenderedSpecText: formatSpecLine(copiedFields) || '待填写物料信息',
              lastRenderedTitle: copiedFields.title,
              updatedAt: Date.now(),
            })
          }

          const fileState = await host.syncAllHeadersInFile(project, fileRef, {
            renameArtboards: true,
          })
          host.invalidate(fileRef.path)
          return { file: fileState }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.pages.delete',
        title: '删除画板页面并重排自动更新序号',
        tier: 'delete',
        input: z.object({
          projectId: z.string().min(1),
          fileId: z.string().min(1),
          artboardIndex: z.number().int().min(0),
        }),
        run: async input => {
          const { project, fileRef } = await host.resolveProjectFile(
            input.projectId,
            input.fileId,
          )
          const parsed = await parseVectorCraftDocument(fileRef.path, {
            fileId: fileRef.id,
            fileName: fileRef.name,
          })
          if (parsed.pages.length <= 1) {
            throw new FolioError('last_artboard', 'VectorCraft 文档至少需要保留一个画板', 400)
          }
          const page = parsed.pages.find(p => p.artboardIndex === input.artboardIndex)
          if (!page) {
            throw new FolioError('artboard_not_found', `画板不存在: ${input.artboardIndex}`, 404)
          }

          const existingGroups = parsed.headerGroupsByArtboardIndex.get(page.artboardIndex) ?? []
          const cmds: VectorCraftSymbolicCommand[] = []
          for (const g of existingGroups) {
            if (g.locked) {
              cmds.push({ command: 'object.setProps', params: { id: g.id, locked: false } })
            }
            cmds.push({ command: 'edit.clear', params: { ids: [g.id] } })
          }
          cmds.push({
            command: 'artboard.setProps',
            params: { index: input.artboardIndex, locked: false },
          })
          cmds.push({
            command: 'artboard.delete',
            params: { index: input.artboardIndex },
          })
          cmds.push({
            command: 'artboard.rearrange',
            params: {
              layout: 'row',
              spacing: ARTBOARD_SPACING_PT,
              moveArtwork: true,
              lockedAndHidden: true,
            },
          })

          await bridge.runBatchOnFile(fileRef.path, cmds, { save: true })
          await store.removePageSidecar(fileRef.path, page.artboardKey)
          const fileState = await host.syncAllHeadersInFile(project, fileRef)
          host.invalidate(fileRef.path)
          return { file: fileState }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.pages.reorder',
        title: '调整画板顺序并自动更新所有页面序号',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          fileId: z.string().min(1),
          fromIndex: z.number().int().min(0),
          toIndex: z.number().int().min(0),
        }),
        run: async input => {
          const { project, fileRef } = await host.resolveProjectFile(
            input.projectId,
            input.fileId,
          )
          if (input.fromIndex === input.toIndex) {
            return { file: await host.inspectSingleFile(fileRef) }
          }

          await bridge.runBatchOnFile(
            fileRef.path,
            [
              {
                command: 'artboard.reorder',
                params: { index: input.fromIndex, to: input.toIndex },
              },
              {
                command: 'artboard.rearrange',
                params: {
                  layout: 'row',
                  spacing: ARTBOARD_SPACING_PT,
                  moveArtwork: true,
                  lockedAndHidden: true,
                },
              },
            ],
            { save: true },
          )

          const fileState = await host.syncAllHeadersInFile(project, fileRef)
          host.invalidate(fileRef.path)
          return { file: fileState }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.pages.normalizeA3',
        title: '将画板统一为固定 A3 横版尺寸',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          fileId: z.string().min(1),
          artboardIndex: z.number().int().min(0).optional(),
        }),
        run: async input => {
          const { project, fileRef } = await host.resolveProjectFile(
            input.projectId,
            input.fileId,
          )
          const parsed = await parseVectorCraftDocument(fileRef.path, {
            fileId: fileRef.id,
            fileName: fileRef.name,
          })
          const targets =
            input.artboardIndex !== undefined
              ? parsed.pages.filter(p => p.artboardIndex === input.artboardIndex)
              : parsed.pages

          if (targets.length === 0) {
            throw new FolioError('artboard_not_found', '未找到需要调整尺寸的画板', 404)
          }

          const cmds: VectorCraftSymbolicCommand[] = [
            {
              command: 'artboard.setProps',
              params: {
                artboards: targets.map(t => ({
                  index: t.artboardIndex,
                  locked: false,
                  width: A3_LANDSCAPE_WIDTH_PT,
                  height: A3_LANDSCAPE_HEIGHT_PT,
                })),
              },
            },
            {
              command: 'artboard.rearrange',
              params: {
                layout: 'row',
                spacing: ARTBOARD_SPACING_PT,
                moveArtwork: true,
                lockedAndHidden: true,
              },
            },
          ]

          await bridge.runBatchOnFile(fileRef.path, cmds, { save: true })
          const fileState = await host.syncAllHeadersInFile(project, fileRef)
          host.invalidate(fileRef.path)
          return { file: fileState }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.pages.syncAllHeaders',
        title: '同步刷新文件内全部画板的顶部物料信息',
        tier: 'modify',
        input: z.object({
          projectId: z.string().min(1),
          fileId: z.string().min(1),
        }),
        run: async input => {
          const { project, fileRef } = await host.resolveProjectFile(
            input.projectId,
            input.fileId,
          )
          const fileState = await host.syncAllHeadersInFile(project, fileRef)
          host.invalidate(fileRef.path)
          return { file: fileState }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.vc.open',
        title: '在前台 VectorCraft 程序中打开文件并启用实时控制通道',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
          fileId: z.string().min(1),
          artboardIndex: z.number().int().min(0).optional(),
        }),
        run: async input => {
          const { fileRef } = await host.resolveProjectFile(input.projectId, input.fileId)
          const res = await bridge.openInGui(fileRef.path, input.artboardIndex)
          host.invalidate(fileRef.path)
          return res
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.vc.syncNow',
        title: '立即双向同步 VectorCraft 文件与前台实时状态',
        tier: 'read',
        input: z.object({
          projectId: z.string().min(1),
          fileId: z.string().min(1).optional(),
        }),
        run: async input => {
          const project = await store.getProject(input.projectId)
          const live = await bridge.probeLiveControl()
          const targetFiles = input.fileId
            ? project.files.filter(f => f.id === input.fileId)
            : project.files
          const files = await Promise.all(
            targetFiles.map(f => host.inspectSingleFile(f, live.documents)),
          )
          host.invalidate(input.projectId)
          return {
            files,
            liveConnected: live.connected,
            liveActiveDocumentPath: live.activePath,
          }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'materials.export',
        title: '使用 VectorCraft 导出所选页面为单张图片或多页 PDF',
        tier: 'modify',
        input: ExportRequestSchema,
        run: async input => {
          const project = await store.getProject(input.projectId)
          const inspectedFiles = await Promise.all(
            project.files.map(f => host.inspectSingleFile(f)),
          )
          const fileMap = new Map(inspectedFiles.map(f => [f.fileId, f]))

          const resolvedItems: Array<{
            filePath: string
            fileName: string
            artboardIndex: number
            pageNumber: string
            pageTitle: string
          }> = []

          for (const sel of input.items) {
            const fileState = fileMap.get(sel.fileId)
            if (!fileState || !fileState.exists) {
              throw new FolioError('file_not_found', `导出失败，文件不存在: ${sel.fileId}`, 404)
            }
            const page = fileState.pages.find(p => p.artboardIndex === sel.artboardIndex)
            if (!page) {
              throw new FolioError('artboard_not_found', `导出失败，画板不存在: #${sel.artboardIndex + 1}`, 404)
            }
            resolvedItems.push({
              filePath: fileState.path,
              fileName: fileState.name,
              artboardIndex: page.artboardIndex,
              pageNumber: page.pageNumber,
              pageTitle: page.fields.title || page.artboardName,
            })
          }

          const runExport = async (helpers?: TaskRunHelpers) => {
            helpers?.reportProgress({ current: 0, total: resolvedItems.length, message: '正在导出物料页面' })
            return bridge.exportPages({
              items: resolvedItems,
              format: input.format,
              outputDir: input.outputDir,
              ppi: input.ppi,
              mergedPdfFileName: input.mergedPdfFileName,
              onProgress: (current, message) => {
                if (helpers?.signal.aborted) {
                  throw new FolioError('aborted', '物料导出已取消', 499)
                }
                helpers?.reportProgress({ current, total: resolvedItems.length, message })
              },
            })
          }
          const exported = tasks
            ? await tasks.enqueue({
                scope: 'materials', queue: 'materials-export', concurrency: 1,
                title: `物料导出：${project.name}`,
                pausable: false, cancellable: true,
                meta: {
                  workspaceId: 'materials',
                  workspaceLabel: '物料',
                  projectId: project.id,
                  projectName: project.name,
                },
                run: runExport,
              }).done
            : await runExport()

          await store.updateSettings({ defaultExportDir: normalizeLocalPath(input.outputDir) })
          if (input.revealAfterExport && exported.length > 0) {
            await dialogProvider.revealPath(exported[0]!.path).catch(() => {})
          }
          return {
            outputDir: normalizeLocalPath(input.outputDir),
            exported,
          }
        },
      }),
    ),
  ]
}
