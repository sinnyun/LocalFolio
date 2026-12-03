import fsp from 'node:fs/promises'
import path from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { defineAction, FolioError, type FolioRuntimeService } from '@folio/base-contract'
import type { FolioProjectsHostService } from '@folio/base-contract/projects'
import {
  ProjectCanvasApplyInputSchema,
  ProjectCanvasCheckChangesInputSchema,
  ProjectCanvasCreateFileInputSchema,
  ProjectCanvasDocumentSchema,
  ProjectCanvasFileInputSchema,
  ProjectCanvasGetInputSchema,
  ProjectCanvasRelativePathSchema,
  ProjectCanvasWatchInputSchema,
  type ProjectCanvasCommand,
  type ProjectCanvasDocument,
  type ProjectCanvasFile,
  type ProjectCanvasFilePreview,
  type ProjectCanvasRelationEndpoint,
  type ProjectCanvasView,
} from '@folio/base-contract/project-canvas'
import { applyProjectCanvasCommand, assetPathKey, createProjectCanvasDocument } from './document.js'
import { computeCanvasFreshness } from './freshness.js'
import { placementBranch } from './stacks.js'
import { createProjectCanvasWatcher } from './watcher.js'

export const name = 'workspace-project-canvas-host'
export const inject = ['folioRuntime', 'folioProjectsHost'] as const

type ProjectCanvasStorage = Pick<FolioProjectsHostService, 'readProjectCanvas' | 'writeProjectCanvas'>

interface ActiveProjectsResult {
  readonly projects: readonly { readonly path: string; readonly missing?: boolean }[]
}

const FILE_ACTION = {
  preview: 'files.preview',
  open: 'files.ops.open',
  reveal: 'files.reveal',
} as const

function rootKey(value: string): string {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function unique<T extends { id: string }>(items: readonly T[]): Map<string, T> {
  return new Map(items.map(item => [item.id, item]))
}

function validateDocument(document: ProjectCanvasDocument): boolean {
  const branches = unique(document.branches)
  const stages = unique(document.stages)
  const assets = unique(document.assets)
  const references = unique(document.references)
  if (branches.size !== document.branches.length
    || stages.size !== document.stages.length
    || assets.size !== document.assets.length
    || references.size !== document.references.length
    || !branches.has(document.activeBranchId)) return false

  const stageBranches = new Set(document.stages.map(stage => stage.branchId))
  if (stageBranches.size !== branches.size || [...stageBranches].some(id => !branches.has(id))) return false
  const seenBranches = new Set<string>()
  for (const branch of document.branches) {
    if (branch.sourceStageId === null) {
      if (seenBranches.size) return false
    } else {
      const source = stages.get(branch.sourceStageId)
      if (!source || !seenBranches.has(source.branchId)) return false
    }
    seenBranches.add(branch.id)
  }

  const paths = new Set(document.assets.map(asset => assetPathKey(asset.relPath)))
  if (paths.size !== assets.size) return false
  const placements = new Set<string>()
  const current = new Set<string>()
  for (const reference of document.references) {
    const branchId = reference.stageId === null ? reference.branchId : stages.get(reference.stageId)?.branchId
    if (!branchId || !branches.has(branchId) || !assets.has(reference.assetId)) return false
    const placementKey = JSON.stringify([branchId, reference.stageId, reference.assetId])
    if (placements.has(placementKey)) return false
    placements.add(placementKey)
    if (!reference.current) continue
    const currentKey = JSON.stringify([branchId, reference.assetId])
    if (current.has(currentKey)) return false
    current.add(currentKey)
  }
  const stageLinks = document.stageLinks ?? []
  const fileLinks = document.fileLinks ?? []
  if (unique(stageLinks).size !== stageLinks.length || unique(fileLinks).size !== fileLinks.length) return false
  const stagePairs = new Set<string>()
  for (const link of stageLinks) {
    const source = stages.get(link.source)
    const target = stages.get(link.target)
    const pair = JSON.stringify([link.source, link.target])
    if (!source || !target || source.branchId !== target.branchId || source === target || stagePairs.has(pair)) return false
    stagePairs.add(pair)
  }
  const filePairs = new Set<string>()
  const parents = new Map<string, string>()
  for (const link of fileLinks) {
    const pair = JSON.stringify([link.branchId, link.kind, link.source, link.target])
    if (!branches.has(link.branchId) || !assets.has(link.source) || !assets.has(link.target) ||
      link.source === link.target || filePairs.has(pair)) return false
    filePairs.add(pair)
    if (link.kind === 'tree') {
      const target = JSON.stringify([link.branchId, link.target])
      if (parents.has(target)) return false
      parents.set(target, JSON.stringify([link.branchId, link.source]))
    }
  }
  const checked = new Set<string>()
  for (const target of parents.keys()) {
    const path = new Set<string>()
    for (let node: string | undefined = target; node && !checked.has(node); node = parents.get(node)) {
      if (path.has(node)) return false
      path.add(node)
    }
    for (const node of path) checked.add(node)
  }

  const stacks = document.stacks ?? []
  if (unique(stacks).size !== stacks.length) return false
  const stackedRefs = new Set<string>()
  for (const stack of stacks) {
    if (!branches.has(stack.branchId)) return false
    if (stack.stageId !== null && stages.get(stack.stageId)?.branchId !== stack.branchId) return false
    const members = new Set(stack.memberRefIds)
    if (members.size !== stack.memberRefIds.length || members.size < 2 || !members.has(stack.primaryRefId)) return false
    for (const refId of stack.memberRefIds) {
      if (stackedRefs.has(refId)) return false
      stackedRefs.add(refId)
      const ref = references.get(refId)
      if (!ref || !ref.visible) return false
      const refBranch = ref.stageId === null ? ref.branchId : stages.get(ref.stageId)?.branchId
      if (refBranch !== stack.branchId || ref.stageId !== stack.stageId) return false
    }
  }
  const links = document.links ?? []
  if (unique(links).size !== links.length) return false
  const stackMap = unique(stacks)
  for (const link of links) {
    const targetBranch = link.targetBranchId ?? link.branchId
    if (!branches.has(link.branchId) || !branches.has(targetBranch)) return false
    if (link.branchId === targetBranch && link.source.kind === link.target.kind && link.source.id === link.target.id) return false
    const checkEndpoint = (endpoint: { kind: 'asset' | 'stack'; id: string }) =>
      endpoint.kind === 'asset' ? assets.has(endpoint.id) : stackMap.has(endpoint.id)
    if (!checkEndpoint(link.source) || !checkEndpoint(link.target)) return false
  }
  return true
}

function readDocument(raw: unknown | null): ProjectCanvasDocument {
  if (raw === null) return createProjectCanvasDocument()
  const parsed = ProjectCanvasDocumentSchema.safeParse(raw)
  if (!parsed.success || !validateDocument(parsed.data)) {
    throw new FolioError(
      'project_canvas_invalid_document',
      '项目画布记录损坏或格式版本不受支持，现有记录已保留',
      422,
    )
  }
  return parsed.data
}

function kindAtPath(files: readonly ProjectCanvasFile[], relPath: string): 'file' | 'folder' | undefined {
  const key = assetPathKey(relPath)
  const direct = files.find(file => assetPathKey(file.relPath) === key)
  if (direct) return direct.kind ?? 'file'
  return files.some(file => assetPathKey(file.relPath).startsWith(`${key}/`)) ? 'folder' : undefined
}

function assertFileAvailable(
  view: ProjectCanvasView,
  relPath: string,
  kind?: 'file' | 'folder',
): void {
  const available = kindAtPath(view.files, relPath)
  if (available && (!kind || kind === available)) return
  throw new FolioError('project_canvas_file_missing', '项目内找不到这份资料，请刷新或重新关联', 404)
}

function validateCommand(view: ProjectCanvasView, command: ProjectCanvasCommand): void {
  if (command.type === 'add' || command.type === 'categorize') {
    assertFileAvailable(view, command.relPath, command.kind)
  }
  if (command.type === 'relink') {
    const asset = view.document.assets.find(item => item.id === command.assetId)
    if (asset) assertFileAvailable(view, command.relPath, asset.kind)
  }
  if (command.type === 'dropFiles') {
    for (const file of command.files) {
      if ('relPath' in file) assertFileAvailable(view, file.relPath, file.kind)
    }
  }
  if (command.type === 'mergeStack') {
    for (const item of command.incoming) {
      if ('relPath' in item) assertFileAvailable(view, item.relPath, item.kind)
    }
  }
}

export function registerProjectCanvasHost(
  runtime: FolioRuntimeService,
  projectsHost: ProjectCanvasStorage,
): () => void {
  const pendingWrites = new Map<string, Promise<void>>()
  const watchedProjects = new Map<string, string>()
  const watcher = createProjectCanvasWatcher(changedRoot => {
    const projectId = watchedProjects.get(rootKey(changedRoot))
    if (projectId) runtime.events.emitInvalidate('projectCanvas', projectId)
  })

  function withProjectLock<T>(rootPath: string, work: () => Promise<T>): Promise<T> {
    const key = rootKey(rootPath)
    const result = (pendingWrites.get(key) ?? Promise.resolve()).then(work)
    const tail = result.then(() => {}, () => {})
    pendingWrites.set(key, tail)
    return result.finally(() => {
      if (pendingWrites.get(key) === tail) pendingWrites.delete(key)
    })
  }

  async function requireActiveRoot(rawPath: string, signal?: AbortSignal): Promise<string> {
    if (!path.isAbsolute(rawPath)) {
      throw new FolioError('project_canvas_invalid_root', '需要进行中项目的绝对路径', 400)
    }
    const { projects } = await runtime.executeAction<ActiveProjectsResult>(
      'active.projects.list', {}, { source: 'internal', signal },
    )
    const key = rootKey(rawPath)
    const project = projects.find(item => rootKey(item.path) === key)
    if (!project) {
      throw new FolioError('project_canvas_not_active', '请先把这个文件夹标记为进行中项目', 404)
    }
    if (project.missing) {
      throw new FolioError('project_canvas_root_missing', '项目文件夹已失联，请重新选择项目文件夹', 404)
    }
    return project.path
  }

  async function loadProject(rootPath: string, refresh = false, initialize = false): Promise<ProjectCanvasView> {
    const snapshot = await projectsHost.readProjectCanvas(rootPath, { refresh })
    const document = readDocument(snapshot.document)
    if (initialize && snapshot.document === null) {
      await projectsHost.writeProjectCanvas(rootPath, document)
    }
    const files = snapshot.files.filter(file => ProjectCanvasRelativePathSchema.safeParse(file.relPath).success)
    const freshness = computeCanvasFreshness(document, files)
    return {
      ...snapshot,
      files,
      document,
      ...(freshness ? { freshness } : {}),
    }
  }

  const disposers = [
    runtime.registerAction(defineAction({
      id: 'projectCanvas.get',
      title: '读取项目画布',
      tier: 'read',
      exposeToDsh: false,
      input: ProjectCanvasGetInputSchema,
      run: async (input, context) => {
        const rootPath = await requireActiveRoot(input.rootPath, context.signal)
        return withProjectLock(rootPath, () => loadProject(rootPath, input.refresh, true))
      },
    })),
    runtime.registerAction(defineAction({
      id: 'projectCanvas.apply',
      title: '更新项目画布记录',
      tier: 'modify',
      exposeToDsh: false,
      input: ProjectCanvasApplyInputSchema,
      run: async (input, context) => {
        const rootPath = await requireActiveRoot(input.rootPath, context.signal)
        return withProjectLock(rootPath, async () => {
          context.signal?.throwIfAborted()
          const view = await loadProject(rootPath)
          if (view.document.revision !== input.expectedRevision) {
            throw new FolioError(
              'project_canvas_version_conflict',
              '画布已有更新，请刷新后重试',
              409,
              { actualRevision: view.document.revision },
            )
          }
          validateCommand(view, input.command)
          const document = applyProjectCanvasCommand(view.document, input.command)
          if (document !== view.document) {
            context.signal?.throwIfAborted()
            await projectsHost.writeProjectCanvas(rootPath, document)
          }
          const freshness = computeCanvasFreshness(document, view.files)
          return {
            projectId: view.projectId,
            archived: view.archived,
            document,
            ...(freshness ? { freshness } : {}),
          }
        })
      },
    })),
    runtime.registerAction(defineAction({
      id: 'projectCanvas.file',
      title: '打开、预览或定位画布文件',
      tier: 'read',
      exposeToDsh: false,
      input: ProjectCanvasFileInputSchema,
      run: async (input, context) => {
        const rootPath = await requireActiveRoot(input.rootPath, context.signal)
        const view = await withProjectLock(rootPath, () => loadProject(rootPath))
        const target = { path: path.join(rootPath, input.relPath) }
        const options = { source: 'internal' as const, signal: context.signal }
        if (input.operation === 'inspect') {
          assertFileAvailable(view, input.relPath, 'file')
          const result = await runtime.executeAction<{
            readonly entry: { readonly category: string }
            readonly mediaUrl: string | null
            readonly textPreview: string | null
          }>('files.inspect', target, options)
          const thumbnailUrl = view.files.find(
            file => assetPathKey(file.relPath) === assetPathKey(input.relPath),
          )?.thumbnailUrl
          return {
            category: result.entry.category,
            mediaUrl: result.mediaUrl,
            textPreview: result.textPreview,
            thumbnailUrl: thumbnailUrl ?? null,
          } satisfies ProjectCanvasFilePreview
        }
        assertFileAvailable(view, input.relPath)
        return runtime.executeAction(FILE_ACTION[input.operation], target, options)
      },
    })),
    runtime.registerAction(defineAction({
      id: 'projectCanvas.createFile',
      title: '新建项目文件并关联到画布',
      tier: 'modify',
      exposeToDsh: false,
      input: ProjectCanvasCreateFileInputSchema,
      run: async (input, context) => {
        const rootPath = await requireActiveRoot(input.rootPath, context.signal)
        return withProjectLock(rootPath, async () => {
          context.signal?.throwIfAborted()
          const initial = await loadProject(rootPath)
          if (initial.document.revision !== input.expectedRevision) {
            throw new FolioError(
              'project_canvas_version_conflict',
              '画布已有更新，请刷新后重试',
              409,
              { actualRevision: initial.document.revision },
            )
          }

          const cleanDir = input.relDir.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
          const cleanName = input.fileName.trim()
          const relPath = cleanDir ? `${cleanDir}/${cleanName}` : cleanName
          if (!ProjectCanvasRelativePathSchema.safeParse(relPath).success) {
            throw new FolioError('project_canvas_invalid_path', '文件名或目录路径无效', 400)
          }
          const dirPath = cleanDir ? path.join(rootPath, cleanDir) : rootPath
          const relativeDir = path.relative(rootPath, dirPath)
          if (relativeDir.startsWith('..') || path.isAbsolute(relativeDir)) {
            throw new FolioError('project_canvas_invalid_path', '目录必须位于项目内部', 400)
          }

          // Validate source exists before touching disk
          let mergeBranchId = input.branchId
          let mergeStageId = input.targetStageId
          let sourceEndpoint: ProjectCanvasRelationEndpoint
          if (input.source.kind === 'stack') {
            const srcStack = initial.document.stacks?.find(item => item.id === input.source.id)
            if (!srcStack) throw new FolioError('project_canvas_item_missing', '来源集合已不存在，请刷新画布', 404)
            mergeBranchId = srcStack.branchId
            mergeStageId = srcStack.stageId
            sourceEndpoint = { kind: 'stack', id: srcStack.id }
          } else {
            const srcRef = initial.document.references.find(item => item.id === input.source.id)
            if (!srcRef) throw new FolioError('project_canvas_item_missing', '来源卡片已不存在，请刷新画布', 404)
            mergeBranchId = placementBranch(initial.document, srcRef) ?? input.branchId
            mergeStageId = srcRef.stageId
            const parentStack = initial.document.stacks?.find(item => item.memberRefIds.includes(srcRef.id))
            sourceEndpoint = parentStack
              ? { kind: 'stack', id: parentStack.id }
              : { kind: 'asset', id: srcRef.assetId }
          }

          if (cleanDir) await fsp.mkdir(dirPath, { recursive: true })
          await runtime.executeAction(
            'files.ops.createFile',
            { dirPath, name: cleanName, content: input.content ?? '' },
            { source: 'internal', signal: context.signal },
          )

          const refreshed = await loadProject(rootPath, true)
          assertFileAvailable(refreshed, relPath, 'file')

          let document = refreshed.document
          if (input.mode === 'merge') {
            document = applyProjectCanvasCommand(document, {
              type: 'mergeStack',
              branchId: mergeBranchId,
              stageId: mergeStageId,
              target: input.source,
              incoming: [{ relPath, kind: 'file' }],
              makePrimary: true,
            })
          } else {
            document = applyProjectCanvasCommand(document, {
              type: 'dropFiles',
              branchId: input.branchId,
              stageId: input.targetStageId,
              files: [{ relPath, kind: 'file' }],
            })
            const createdAsset = document.assets.find(asset => assetPathKey(asset.relPath) === assetPathKey(relPath))
            if (createdAsset) {
              document = applyProjectCanvasCommand(document, {
                type: 'linkNodes',
                branchId: input.branchId,
                source: sourceEndpoint,
                targets: [{ kind: 'asset', id: createdAsset.id }],
                ...(input.linkLabel ? { label: input.linkLabel } : {}),
              })
            }
          }

          if (document !== refreshed.document) {
            context.signal?.throwIfAborted()
            await projectsHost.writeProjectCanvas(rootPath, document)
          }
          const freshness = computeCanvasFreshness(document, refreshed.files)
          return { ...refreshed, document, ...(freshness ? { freshness } : {}) }
        })
      },
    })),
    runtime.registerAction(defineAction({
      id: 'projectCanvas.checkChanges',
      title: '轻量检查画布引用文件的磁盘变更',
      tier: 'read',
      exposeToDsh: false,
      input: ProjectCanvasCheckChangesInputSchema,
      run: async (input, context) => {
        const rootPath = await requireActiveRoot(input.rootPath, context.signal)
        const view = await withProjectLock(rootPath, () => loadProject(rootPath, false))
        const existingByPath = new Map(view.files.map(file => [assetPathKey(file.relPath), file]))
        const updatedFiles: ProjectCanvasFile[] = []
        const mergedByPath = new Map(existingByPath)

        const concurrency = 16
        const assets = view.document.assets
        for (let i = 0; i < assets.length; i += concurrency) {
          context.signal?.throwIfAborted()
          const batch = assets.slice(i, i + concurrency)
          const stats = await Promise.all(batch.map(async asset => {
            try {
              const stat = await fsp.stat(path.join(rootPath, asset.relPath))
              return { asset, stat }
            } catch {
              return { asset, stat: null }
            }
          }))
          for (const { asset, stat } of stats) {
            if (!stat) continue
            const key = assetPathKey(asset.relPath)
            const prev = existingByPath.get(key)
            const mtimeChanged = !prev || prev.mtimeMs !== stat.mtimeMs || prev.size !== stat.size
            if (!mtimeChanged) continue
            let thumbnailUrl = prev?.thumbnailUrl
            if (thumbnailUrl) {
              const [base, query] = thumbnailUrl.split('?')
              const params = new URLSearchParams(query ?? '')
              params.set('v', String(Math.trunc(stat.mtimeMs)))
              thumbnailUrl = `${base}?${params.toString()}`
            }
            const nextFile: ProjectCanvasFile = {
              ...(prev ?? { relPath: asset.relPath, kind: asset.kind }),
              size: stat.size,
              mtimeMs: stat.mtimeMs,
              ...(thumbnailUrl ? { thumbnailUrl } : {}),
            }
            updatedFiles.push(nextFile)
            mergedByPath.set(key, nextFile)
          }
        }

        const freshness = computeCanvasFreshness(view.document, [...mergedByPath.values()])
        return {
          projectId: view.projectId,
          revision: view.document.revision,
          updatedFiles,
          ...(freshness ? { freshness } : {}),
        }
      },
    })),
    runtime.registerAction(defineAction({
      id: 'projectCanvas.watch',
      title: '订阅或取消项目画布目录增量监听',
      tier: 'read',
      exposeToDsh: false,
      input: ProjectCanvasWatchInputSchema,
      run: async (input, context) => {
        if (!input.rootPath) {
          watcher.watch(null)
          return { watching: false }
        }
        const rootPath = await requireActiveRoot(input.rootPath, context.signal)
        const view = await withProjectLock(rootPath, () => loadProject(rootPath, false))
        watchedProjects.set(rootKey(rootPath), view.projectId)
        watcher.watch(rootPath)
        return { watching: true, projectId: view.projectId }
      },
    })),
  ]

  return () => {
    watcher.dispose()
    for (const dispose of disposers.reverse()) dispose()
  }
}

export function apply(ctx: Context): void {
  const projectsHost = ctx.get('folioProjectsHost')
  if (!projectsHost) throw new Error('folioProjectsHost is required by project canvas')
  ctx.effect(
    () => registerProjectCanvasHost(ctx.folioRuntime, projectsHost),
    'workspace-project-canvas-host: project canvas actions',
  )
}

export default { name, inject, apply }
