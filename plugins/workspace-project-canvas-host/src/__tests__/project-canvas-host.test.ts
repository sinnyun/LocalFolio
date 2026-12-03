import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineAction } from '@folio/base-contract'
import type {
  ProjectCanvasCheckChangesResult,
  ProjectCanvasCommand,
  ProjectCanvasPatch,
  ProjectCanvasView,
} from '@folio/base-contract/project-canvas'
import { applyProjectCanvasCommand, createProjectCanvasDocument } from '../document.js'
import { MAX_CANVAS_HISTORY } from '../stacks.js'
import { z } from 'zod'
import { createFolioRuntimeService, type ManagedFolioRuntime } from '../../../base-runtime-host/src/host.js'
import { createFolioStorageService } from '../../../base-storage-host/src/host.js'
import { registerWorkspaceActiveHost } from '../../../workspace-active-host/src/host.js'
import { registerProjectCanvasHost } from '../host.js'

describe('项目画布 Host', () => {
  let scratch: string
  let rootPath: string
  let canvasPath: string
  let runtime: ManagedFolioRuntime
  let dispose: () => void
  let filePaths: string[]
  let fileMtimes: Record<string, number>
  const open = vi.fn()
  const refreshes: boolean[] = []

  beforeEach(async () => {
    scratch = await fsp.mkdtemp(path.join(os.tmpdir(), 'folio-project-canvas-'))
    rootPath = path.join(scratch, 'project')
    canvasPath = path.join(rootPath, '.folio-meta', 'project-canvas.json')
    await fsp.mkdir(path.dirname(canvasPath), { recursive: true })
    await fsp.mkdir(path.join(rootPath, 'designs'))
    await fsp.writeFile(path.join(rootPath, 'designs', 'cover.png'), 'original bytes')
    filePaths = ['designs/cover.png']
    fileMtimes = {}
    refreshes.length = 0
    open.mockReset()
    open.mockResolvedValue({ opened: true })

    const storage = createFolioStorageService({ dataDir: path.join(scratch, 'appdata') })
    runtime = createFolioRuntimeService({ storage, admit: () => true })
    const disposeActive = registerWorkspaceActiveHost({ runtime, storage })
    const disposeCanvas = registerProjectCanvasHost(runtime, {
      async readProjectCanvas(_rootPath, options) {
        refreshes.push(options?.refresh ?? false)
        const raw = await fsp.readFile(canvasPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error
          return null
        })
        return {
          projectId: 'project-id',
          archived: false,
          files: filePaths.map(relPath => ({
            relPath,
            mtimeMs: fileMtimes[relPath],
            thumbKey: 'test-key',
            thumbnailUrl: '/folio-thumb',
          })),
          document: raw === null ? null : JSON.parse(raw),
        }
      },
      async writeProjectCanvas(_rootPath, document) {
        await fsp.writeFile(canvasPath, JSON.stringify(document))
      },
    })
    const disposeOpen = runtime.registerAction(defineAction({
      id: 'files.ops.open',
      input: z.object({ path: z.string() }),
      title: '打开文件',
      tier: 'read',
      run: ({ path: target }) => open(target),
    }))
    const disposeInspect = runtime.registerAction(defineAction({
      id: 'files.inspect',
      input: z.object({ path: z.string() }),
      title: '读取内置预览',
      tier: 'read',
      run: () => ({ entry: { category: 'image' }, mediaUrl: '/folio-media', textPreview: null }),
    }))
    const disposeCreateFile = runtime.registerAction(defineAction({
      id: 'files.ops.createFile',
      input: z.object({ dirPath: z.string(), name: z.string(), content: z.string().optional() }),
      title: '新建空文件',
      tier: 'modify',
      run: async ({ dirPath, name, content }) => {
        const full = path.join(dirPath, name)
        await fsp.mkdir(path.dirname(full), { recursive: true })
        await fsp.writeFile(full, content ?? '')
        const relPath = path.relative(rootPath, full).replaceAll('\\', '/')
        if (!filePaths.includes(relPath)) filePaths.push(relPath)
        return { entry: { path: full, name } }
      },
    }))
    dispose = () => {
      disposeCreateFile()
      disposeInspect()
      disposeOpen()
      disposeCanvas()
      disposeActive()
    }
  })

  afterEach(async () => {
    dispose()
    await fsp.rm(scratch, { recursive: true, force: true })
  })

  const register = () => runtime.executeAction('active.projects.add', { path: rootPath })
  const load = (refresh = false) => runtime.executeAction<ProjectCanvasView>('projectCanvas.get', {
    rootPath, refresh,
  })
  const command = (view: ProjectCanvasView, kind: ProjectCanvasCommand) =>
    runtime.executeAction<ProjectCanvasView>('projectCanvas.apply', {
      rootPath,
      expectedRevision: view.document.revision,
      command: kind,
    })

  it('拖入空白处创建独立节点，移动阶段保留文件关系及流转记录', async () => {
    await register()
    const initial = await load()
    const [first, second] = initial.document.stages
    const branchId = initial.document.activeBranchId
    filePaths.push('designs/details.png', 'designs/export.png')
    const placed = await command(initial, {
      type: 'dropFiles', branchId, stageId: null,
      files: [{ relPath: 'designs/cover.png', kind: 'file', position: { x: -210, y: 135 } }],
    })
    const cover = placed.document.references[0]!
    const attached = await command(placed, {
      type: 'dropFiles', branchId, stageId: first!.id, parentAssetId: cover.assetId,
      files: [
        { relPath: 'designs/details.png', kind: 'file', position: { x: 30, y: 50 } },
        { relPath: 'designs/export.png', kind: 'file' },
      ],
    })
    const detail = attached.document.references.find(ref => ref.assetId !== cover.assetId)!
    const moved = await command(attached, {
      type: 'dropFiles', branchId, stageId: second!.id,
      files: [{ referenceId: detail.id, position: { x: 80, y: 120 } }],
    })
    const saved = (await load()).document
    expect(saved).toEqual(moved.document)
    expect(saved.references.filter(ref => ref.assetId === detail.assetId && ref.current))
      .toEqual([expect.objectContaining({ stageId: second!.id })])
    expect(saved.references.find(ref => ref.id === detail.id)?.current).toBe(false)
    expect(saved.fileLinks).toHaveLength(2)
    expect(saved.fileLinks).toContainEqual(expect.objectContaining({ source: cover.assetId, target: detail.assetId, kind: 'tree' }))
    await expect(command(moved, {
      type: 'connect', kind: 'tree', source: detail.assetId, targets: [cover.assetId],
    })).rejects.toMatchObject({ code: 'project_canvas_link_cycle' })
    const returned = await command(moved, {
      type: 'dropFiles', branchId, stageId: first!.id,
      files: [{ referenceId: detail.id, position: { x: 90, y: 105 } }],
    })
    const undone = await command(returned, { type: 'undo' })
    expect(undone.document.layout?.['reference:' + detail.id]?.position).toEqual({ x: 30, y: 50 })
    expect(undone.document.references.find(ref => ref.assetId === detail.assetId && ref.current)?.stageId).toBe(second!.id)
  })

  it('把旧顺序投影为可编辑路线，保存阶段分叉及重连', async () => {
    await register()
    const initial = await load()
    const [first, second, third] = initial.document.stages
    const withFork = await command(initial, {
      type: 'connect', kind: 'stage', source: first!.id, targets: [third!.id], label: '直接定稿',
    })
    expect(withFork.document.stageLinks?.filter(link => link.source === first!.id)
      .map(link => link.target)).toEqual([second!.id, third!.id])
    const fork = withFork.document.stageLinks!.find(link => link.label === '直接定稿')!
    const edited = await command(withFork, {
      type: 'connect', kind: 'stage', source: second!.id, targets: [third!.id], replaceId: fork.id,
    })
    expect(edited.document.stageLinks?.some(link => link.id === fork.id)).toBe(false)
    const firstLink = edited.document.stageLinks!.find(link => link.source === first!.id)!
    await command(edited, { type: 'disconnect', kind: 'stage', id: firstLink.id })
    expect((await load()).document.stageLinks?.some(link => link.source === first!.id)).toBe(false)
  })

  it('在同时可见的非当前版本投放和连线，保留当前版本中的引用', async () => {
    await register()
    filePaths.push('designs/details.png')
    const original = await load()
    const first = original.document.stages[0]!
    const branched = await command(await command(original, {
      type: 'add', kind: 'file', relPath: 'designs/cover.png', stageId: first.id,
    }), { type: 'fork', sourceStageId: first.id, name: '另一个版本', copyRemaining: false })
    const version = branched.document.activeBranchId
    const target = branched.document.stages.find(stage => stage.branchId === version)!
    const active = await command(branched, { type: 'selectBranch', branchId: first.branchId })
    const placed = await command(active, { type: 'dropFiles', branchId: version, stageId: target.id,
      files: [{ referenceId: active.document.references[0]!.id }, { relPath: 'designs/details.png', kind: 'file' }],
    })
    const [cover, detail] = placed.document.assets
    const linked = await command(placed, {
      type: 'connect', kind: 'tree', branchId: version, source: cover!.id, targets: [detail!.id],
    })
    expect(linked.document.activeBranchId).toBe(first.branchId)
    expect(linked.document.references.filter(ref => ref.assetId === cover!.id && ref.current)
      .map(ref => ref.stageId)).toEqual([first.id, target.id])
    const [line] = linked.document.fileLinks!
    expect(line?.branchId).toBe(version)
    await command(linked, { type: 'disconnect', kind: 'tree', branchId: version, id: line!.id })
    expect((await load()).document.fileLinks).toEqual([])
  })

  it('保存阶段尺寸和坐标，并在跨阶段放置时保留原位置的历史节点', async () => {
    await register()
    const initial = await load()
    const [source, target] = initial.document.stages
    const added = await command(initial, {
      type: 'add', kind: 'file', relPath: 'designs/cover.png', stageId: source!.id,
    })
    const reference = added.document.references[0]!
    const frame = await command(added, {
      type: 'placeNode', node: { kind: 'stage', id: source!.id },
      position: { x: -150, y: 260 }, size: { width: 620, height: 440 },
    })
    const placed = await command(frame, {
      type: 'placeNode', node: { kind: 'reference', id: reference.id },
      position: { x: -22, y: 23 },
    })
    const transferred = await command(placed, {
      type: 'placeNode', node: { kind: 'reference', id: reference.id, stageId: target!.id },
      position: { x: 88, y: 172 },
    })
    const targetReference = transferred.document.references.find(ref => ref.stageId === target!.id)!
    const reloaded = (await load()).document
    expect(reloaded.layout).toEqual({
      ['stage:' + source!.id]: { position: { x: -150, y: 260 }, size: { width: 620, height: 440 } },
      ['reference:' + reference.id]: { position: { x: -22, y: 23 } },
      ['reference:' + targetReference.id]: { position: { x: 88, y: 172 } },
    })
    expect(reloaded.references[0]).toMatchObject({ id: reference.id, current: false })
    expect(targetReference).toMatchObject({ current: true, visible: true })
    const undone = await command(await load(), { type: 'undo' })
    expect(undone.document.layout?.['reference:' + targetReference.id]).toBeUndefined()
  })

  it('保留同分支的历史引用和跨分支的来源，重启读取后可撤销流转', async () => {
    await register()
    const initial = await load()
    const [background, design] = initial.document.stages
    expect(background?.name).toBe('确定主背景')
    expect(design?.name).toBe('设计阶段 1')
    const added = await command(initial, {
      type: 'add', kind: 'file', relPath: 'designs/cover.png', stageId: background!.id,
    })
    const initialReference = added.document.references[0]!
    const moved = await command(added, {
      type: 'move', referenceIds: [initialReference.id], stageId: design!.id,
    })
    expect(moved.document.references).toEqual([
      { ...initialReference, current: false },
      expect.objectContaining({ assetId: initialReference.assetId, stageId: design!.id, current: true }),
    ])
    const branched = await command(moved, {
      type: 'fork', name: '背景改版', sourceStageId: background!.id, startStageName: '修改背景',
    })
    const branch = branched.document.branches[1]!
    expect(branch.sourceStageId).toBe(background!.id)
    const target = branched.document.stages.find(stage => stage.branchId === branch.id)!
    const intoBranch = await command(branched, {
      type: 'move', referenceIds: [moved.document.references[1]!.id], stageId: target.id,
    })
    expect(intoBranch.document.references.filter(reference => reference.current)).toHaveLength(2)
    expect((await load()).document).toEqual(intoBranch.document)
    const undone = await command(await load(), { type: 'undo' })
    expect(undone.document.references).toEqual(moved.document.references)
    expect(undone.document.history.map(event => event.type)).toEqual(['move', 'move', 'undo'])
    await expect(fsp.readFile(path.join(rootPath, 'designs', 'cover.png'), 'utf8'))
      .resolves.toBe('original bytes')
  })

  it('拒绝覆盖同期编辑并在刷新后保留已隐藏卡片、分类和重新关联', async () => {
    await register()
    const initial = await load()
    const first = initial.document.stages[0]!
    const results = await Promise.allSettled([
      command(initial, { type: 'add', kind: 'file', relPath: 'designs/cover.png', stageId: first.id }),
      command(initial, { type: 'updateStage', stageId: first.id, status: 'done' }),
    ])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(result => result.status === 'rejected')).toMatchObject({
      reason: { code: 'project_canvas_version_conflict' },
    })

    const latest = await load()
    const added = latest.document.references.length ? latest : await command(latest, {
      type: 'add', kind: 'file', relPath: 'designs/cover.png', stageId: first.id,
    })
    const reference = added.document.references[0]!
    const hidden = await command(added, { type: 'visible', referenceId: reference.id, visible: false })
    const categorized = await command(hidden, {
      type: 'categorize', kind: 'file', relPath: 'designs/cover.png', category: '参考图',
    })
    filePaths = ['designs/renamed.png']
    const refreshed = await load(true)
    expect(refreshes.at(-1)).toBe(true)
    expect(categorized.document.references[0]).toMatchObject({ visible: false, current: true })
    const relinked = await command(refreshed, {
      type: 'relink', assetId: reference.assetId, relPath: 'designs/renamed.png',
    })
    expect(relinked.document.assets[0]).toMatchObject({
      id: reference.assetId, relPath: 'designs/renamed.png', category: '参考图',
    })
    expect(relinked.document.references[0]).toMatchObject({ stageId: first.id, visible: false })
  })

  it('只接受登记项目内的文件并复用文件动作', async () => {
    await expect(load()).rejects.toMatchObject({ code: 'project_canvas_not_active' })
    await register()
    const document = (await load()).document
    await expect(runtime.executeAction('projectCanvas.apply', {
      rootPath, expectedRevision: document.revision,
      command: { type: 'add', kind: 'file', relPath: '../outside.png', stageId: document.stages[0]!.id },
    })).rejects.toThrow()
    await expect(runtime.executeAction('projectCanvas.file', {
      rootPath, relPath: 'outside.png', operation: 'open',
    })).rejects.toMatchObject({ code: 'project_canvas_file_missing' })
    await runtime.executeAction('projectCanvas.file', {
      rootPath, relPath: 'designs/cover.png', operation: 'open',
    })
    expect(open).toHaveBeenCalledOnce()
    expect(open.mock.calls[0]?.[0].toLowerCase()).toBe(path.join(rootPath, 'designs', 'cover.png').toLowerCase())
    await expect(runtime.executeAction('projectCanvas.file', {
      rootPath, relPath: 'designs/cover.png', operation: 'inspect',
    })).resolves.toEqual({
      category: 'image', mediaUrl: '/folio-media', textPreview: null, thumbnailUrl: '/folio-thumb',
    })
  })

  it('从原分支最后一个阶段派生早期模板，保留准确来源', async () => {
    await register()
    const initial = await load()
    const completed = initial.document.stages.at(-1)!
    const design = initial.document.stages[2]!
    const branched = await command(initial, {
      type: 'fork', name: '追加设计', sourceStageId: completed.id,
      templateStageId: design.id, startStageName: '重新设计',
    })
    const branch = branched.document.branches[1]!
    expect(branch.sourceStageId).toBe(completed.id)
    expect(branched.document.stages.filter(stage => stage.branchId === branch.id).map(stage => stage.name))
      .toEqual(['重新设计', '定稿文件', '制作文件', '下单文件'])
  })

  it('拒绝读取损坏的画布并保留原始数据', async () => {
    await register()
    const initial = await load()
    const corrupt = JSON.stringify({ ...initial.document, activeBranchId: 'missing' })
    await fsp.writeFile(canvasPath, corrupt)
    await expect(load()).rejects.toMatchObject({ code: 'project_canvas_invalid_document' })
    await expect(fsp.readFile(canvasPath, 'utf8')).resolves.toBe(corrupt)
  })

  it('支持物料集合合并、自动识别源文件/审阅件、仅推进主显示与自动退化', async () => {
    await register()
    filePaths.push('designs/bg.psd', 'designs/bg-v2.png')
    const initial = await load()
    const [bgStage, designStage] = initial.document.stages
    const branchId = initial.document.activeBranchId
    const added = await command(initial, {
      type: 'add', kind: 'file', relPath: 'designs/bg.psd', stageId: bgStage!.id,
    })
    const psdRef = added.document.references[0]!
    const merged = await command(added, {
      type: 'mergeStack',
      branchId,
      stageId: bgStage!.id,
      target: { kind: 'reference', id: psdRef.id },
      incoming: [{ relPath: 'designs/cover.png', kind: 'file' }, { relPath: 'designs/bg-v2.png', kind: 'file' }],
      title: '主背景',
    })
    const stack = merged.document.stacks?.[0]!
    expect(stack).toMatchObject({ kind: 'design', title: '主背景' })
    expect(stack.memberRefIds).toHaveLength(3)
    const v2Ref = merged.document.references.find(ref =>
      merged.document.assets.find(asset => asset.id === ref.assetId)?.relPath === 'designs/bg-v2.png')!
    expect(stack.primaryRefId).toBe(v2Ref.id)
    expect(merged.document.references.find(ref => ref.id === psdRef.id)?.role).toBe('source')
    expect(v2Ref.role).toBe('review')

    // 切换主显示
    const switched = await command(merged, {
      type: 'setStackPrimary', stackId: stack.id, referenceId: psdRef.id,
    })
    expect(switched.document.stacks?.[0]?.primaryRefId).toBe(psdRef.id)

    // 方案 B：仅将当前主显示推进到下一阶段，原集合保留全部成员并自动建立关联线
    const switchedBack = await command(switched, {
      type: 'setStackPrimary', stackId: stack.id, referenceId: v2Ref.id,
    })
    const advanced = await command(switchedBack, {
      type: 'advanceStack', stackId: stack.id, targetBranchId: branchId, targetStageId: designStage!.id,
    })
    expect(advanced.document.stacks?.[0]?.memberRefIds).toHaveLength(3)
    expect(advanced.document.references.filter(ref => ref.stageId === designStage!.id && ref.current)).toHaveLength(1)
    expect(advanced.document.links).toContainEqual(expect.objectContaining({
      source: { kind: 'stack', id: stack.id },
      target: { kind: 'asset', id: v2Ref.assetId },
    }))

    // 拆出成员直至仅剩 1 项（psdRef）时自动退化回单卡并迁移连线
    const coverRef = advanced.document.references.find(ref =>
      advanced.document.assets.find(asset => asset.id === ref.assetId)?.relPath === 'designs/cover.png')!
    const afterOneDetach = await command(advanced, {
      type: 'detachFromStack', stackId: stack.id, referenceId: coverRef.id,
    })
    expect(afterOneDetach.document.stacks).toHaveLength(1)
    const dissolved = await command(afterOneDetach, {
      type: 'detachFromStack', stackId: stack.id, referenceId: v2Ref.id,
    })
    expect(dissolved.document.stacks).toEqual([])
    expect(dissolved.document.links).toContainEqual(expect.objectContaining({
      source: { kind: 'asset', id: psdRef.assetId },
      target: { kind: 'asset', id: v2Ref.assetId },
    }))
  })

  it('支持下单后返工回流，并能检测原地覆盖联动提醒与同步消除', async () => {
    await register()
    filePaths.push('designs/poster.psd', 'designs/poster-review.png', 'designs/bundle.pdf')
    fileMtimes = {
      'designs/poster.psd': 1000,
      'designs/poster-review.png': 2000,
      'designs/bundle.pdf': 3000,
    }
    const initial = await load()
    const [, designStage, , , , orderStage] = initial.document.stages
    const branchId = initial.document.activeBranchId

    // 在延展阶段建物料集合，在下单阶段放汇总审阅合集
    const s1 = await command(initial, {
      type: 'add', kind: 'file', relPath: 'designs/poster.psd', stageId: designStage!.id,
    })
    const posterPsdRef = s1.document.references[0]!
    const s2 = await command(s1, {
      type: 'mergeStack',
      branchId,
      stageId: designStage!.id,
      target: { kind: 'reference', id: posterPsdRef.id },
      incoming: [{ relPath: 'designs/poster-review.png', kind: 'file' }],
      title: '海报物料',
    })
    const designStack = s2.document.stacks![0]!
    const s3 = await command(s2, {
      type: 'add', kind: 'file', relPath: 'designs/cover.png', stageId: orderStage!.id,
    })
    const orderCoverRef = s3.document.references.find(ref => ref.stageId === orderStage!.id)!
    const s4 = await command(s3, {
      type: 'mergeStack',
      branchId,
      stageId: orderStage!.id,
      target: { kind: 'reference', id: orderCoverRef.id },
      incoming: [{ relPath: 'designs/bundle.pdf', kind: 'file' }],
      stackKind: 'review-bundle',
      title: '全套审阅合集',
    })
    const bundleStack = s4.document.stacks!.find(item => item.kind === 'review-bundle')!

    // 建立 海报物料 -> 全套审阅合集 关联，并将合集标记已下单
    const s5 = await command(s4, {
      type: 'linkNodes',
      branchId,
      source: { kind: 'stack', id: designStack.id },
      targets: [{ kind: 'stack', id: bundleStack.id }],
    })
    const s6 = await command(s5, {
      type: 'setCardStatus',
      target: { kind: 'stack', id: bundleStack.id },
      status: 'ordered',
    })
    expect(s6.freshness).toBeUndefined()

    // 模拟源文件原地覆盖更新（mtime 变为 5000）
    fileMtimes['designs/poster.psd'] = 5000
    const stale = await load(true)
    expect(stale.freshness?.['stack:' + designStack.id]?.reason).toBe('needs-review-export')
    expect(stale.freshness?.['stack:' + bundleStack.id]?.reason).toBe('needs-bundle-rebuild')

    // 标记已同步可消除提醒
    const acked = await command(stale, {
      type: 'updateStack', stackId: designStack.id, acknowledge: true,
    })
    expect(acked.freshness?.['stack:' + designStack.id]).toBeUndefined()

    // 下单完成后的单卡退回延展阶段：原下单阶段保留已下单历史记录，延展阶段重新激活为 active
    const orderSingle = await command(acked, {
      type: 'add', kind: 'file', relPath: 'designs/poster-review.png', stageId: orderStage!.id,
    })
    const orderReviewRef = orderSingle.document.references.find(ref =>
      ref.stageId === orderStage!.id && ref.current)!
    const markedOrdered = await command(orderSingle, {
      type: 'setCardStatus', target: { kind: 'reference', id: orderReviewRef.id }, status: 'ordered',
    })
    const reworked = await command(markedOrdered, {
      type: 'move', stageId: designStage!.id, referenceIds: [orderReviewRef.id],
    })
    const oldOrderRecord = reworked.document.references.find(ref => ref.id === orderReviewRef.id)
    const activeRework = reworked.document.references.find(ref =>
      ref.stageId === designStage!.id && ref.assetId === orderReviewRef.assetId && ref.current)
    expect(oldOrderRecord).toMatchObject({ current: false, visible: true, status: 'ordered' })
    expect(activeRework).toMatchObject({ current: true, visible: true, status: 'active' })
  })

  it('支持删除阶段并迁回暂存区、重绑派生分支，以及快速新建并关联文件', async () => {
    await register()
    filePaths.push('designs/poster.psd')
    const initial = await load()
    const [first, second] = initial.document.stages
    const branchId = initial.document.activeBranchId

    // 在 second 阶段创建集合并派生分支
    const s1 = await command(initial, {
      type: 'add', kind: 'file', relPath: 'designs/cover.png', stageId: second!.id,
    })
    const coverRef = s1.document.references[0]!
    const s2 = await command(s1, {
      type: 'mergeStack',
      branchId,
      stageId: second!.id,
      target: { kind: 'reference', id: coverRef.id },
      incoming: [{ relPath: 'designs/poster.psd', kind: 'file' }],
    })
    const stack = s2.document.stacks![0]!
    const forked = await command(s2, {
      type: 'fork', name: '子分支', sourceStageId: second!.id, copyRemaining: false,
    })
    // 子分支只剩 1 个阶段时拒绝删除
    const forkStage = forked.document.stages.find(item => item.branchId === forked.document.activeBranchId)!
    await expect(command(forked, { type: 'removeStage', stageId: forkStage.id }))
      .rejects.toMatchObject({ code: 'project_canvas_last_stage' })

    // 删除 second 阶段：集合与引用迁回暂存区，派生分支重绑到 first
    const removed = await command(forked, { type: 'removeStage', stageId: second!.id })
    expect(removed.document.stages.some(item => item.id === second!.id)).toBe(false)
    expect(removed.document.branches.find(item => item.id === forked.document.activeBranchId)?.sourceStageId).toBe(first!.id)
    expect(removed.document.stacks?.[0]?.stageId).toBeNull()
    expect(removed.document.references.every(ref => ref.stageId === null && ref.branchId === branchId)).toBe(true)

    // 从集合新建独立关联文件（mode: link）
    const createdLinked = await runtime.executeAction<ProjectCanvasView>('projectCanvas.createFile', {
      rootPath,
      expectedRevision: removed.document.revision,
      relDir: 'designs/notes',
      fileName: '修改说明.md',
      content: '# 需求',
      branchId,
      targetStageId: first!.id,
      source: { kind: 'stack', id: stack.id },
      mode: 'link',
      linkLabel: '审阅备注',
    })
    const noteAsset = createdLinked.document.assets.find(asset => asset.relPath === 'designs/notes/修改说明.md')!
    expect(noteAsset).toBeTruthy()
    expect(createdLinked.document.links).toContainEqual(expect.objectContaining({
      branchId,
      source: { kind: 'stack', id: stack.id },
      target: { kind: 'asset', id: noteAsset.id },
      label: '审阅备注',
    }))

    // 从集合新建文件并直接合并设为主显示（mode: merge）
    const createdMerged = await runtime.executeAction<ProjectCanvasView>('projectCanvas.createFile', {
      rootPath,
      expectedRevision: createdLinked.document.revision,
      relDir: 'designs',
      fileName: 'cover-v3.png',
      branchId,
      targetStageId: null,
      source: { kind: 'stack', id: stack.id },
      mode: 'merge',
    })
    const v3Asset = createdMerged.document.assets.find(asset => asset.relPath === 'designs/cover-v3.png')!
    const v3Ref = createdMerged.document.references.find(ref => ref.assetId === v3Asset.id)!
    expect(createdMerged.document.stacks?.[0]?.primaryRefId).toBe(v3Ref.id)
    expect(createdMerged.document.stacks?.[0]?.memberRefIds).toContain(v3Ref.id)
  })

  it('轻量返回 apply 补丁、增量 checkChanges 感知磁盘覆盖而不全量扫盘，并限制历史上限', async () => {
    await register()
    filePaths.push('designs/bg.psd')
    fileMtimes = { 'designs/bg.psd': 1000, 'designs/cover.png': 2000 }
    const initial = await load()
    const [first] = initial.document.stages
    const branchId = initial.document.activeBranchId

    // apply 只返回轻量补丁，不携带全量 files[]
    const patch = await runtime.executeAction<ProjectCanvasPatch>('projectCanvas.apply', {
      rootPath,
      expectedRevision: initial.document.revision,
      command: {
        type: 'mergeStack',
        branchId,
        stageId: first!.id,
        target: {
          kind: 'reference',
          id: (await command(initial, {
            type: 'add', kind: 'file', relPath: 'designs/bg.psd', stageId: first!.id,
          })).document.references[0]!.id,
        },
        incoming: [{ relPath: 'designs/cover.png', kind: 'file' }],
      },
    }).catch(() => null)
    expect(patch).toBeNull() // expectedRevision bumped by add

    const afterAdd = await load()
    const mergedPatch = await runtime.executeAction<ProjectCanvasPatch>('projectCanvas.apply', {
      rootPath,
      expectedRevision: afterAdd.document.revision,
      command: {
        type: 'mergeStack',
        branchId,
        stageId: first!.id,
        target: { kind: 'reference', id: afterAdd.document.references[0]!.id },
        incoming: [{ relPath: 'designs/cover.png', kind: 'file' }],
      },
    })
    expect(mergedPatch.files).toBeUndefined()
    const stackId = mergedPatch.document.stacks![0]!.id

    // 在磁盘上原地覆盖写入 designs/bg.psd 使其 mtimeMs 远大于 designs/cover.png (2000)
    await fsp.writeFile(path.join(rootPath, 'designs', 'bg.psd'), 'updated psd bytes')
    const futureTime = new Date(Date.now() + 10_000)
    await fsp.utimes(path.join(rootPath, 'designs', 'bg.psd'), futureTime, futureTime)

    const refreshCountBefore = refreshes.filter(Boolean).length
    const checked = await runtime.executeAction<ProjectCanvasCheckChangesResult>('projectCanvas.checkChanges', {
      rootPath,
    })
    // checkChanges 不应触发 refresh: true 全盘扫描
    expect(refreshes.filter(Boolean).length).toBe(refreshCountBefore)
    expect(checked.updatedFiles.some(file => file.relPath === 'designs/bg.psd')).toBe(true)
    expect(checked.freshness?.['stack:' + stackId]?.reason).toBe('needs-review-export')

    // history 超过 MAX_CANVAS_HISTORY 时自动裁剪
    let doc = createProjectCanvasDocument()
    const [s1, s2] = doc.stages
    doc = applyProjectCanvasCommand(doc, { type: 'add', kind: 'file', relPath: 'designs/cover.png', stageId: s1!.id })
    const refId = doc.references[0]!.id
    for (let i = 0; i < MAX_CANVAS_HISTORY + 25; i++) {
      const targetStage = i % 2 === 0 ? s2!.id : s1!.id
      const currentRef = doc.references.find(ref => ref.current)!
      doc = applyProjectCanvasCommand(doc, { type: 'move', stageId: targetStage, referenceIds: [currentRef.id || refId] }, i + 1)
    }
    expect(doc.history.length).toBe(MAX_CANVAS_HISTORY)
  })

  it('支持跨版本分支建立文件关联线并感知跨分支上游覆盖更新', async () => {
    await register()
    filePaths.push('designs/poster.psd')
    fileMtimes = { 'designs/cover.png': 1000, 'designs/poster.psd': 2000 }
    const initial = await load()
    const [first, second] = initial.document.stages
    const mainBranchId = initial.document.activeBranchId

    const s1 = await command(initial, {
      type: 'add', kind: 'file', relPath: 'designs/cover.png', stageId: first!.id,
    })
    const forked = await command(s1, {
      type: 'fork', name: '改版分支', sourceStageId: second!.id, copyRemaining: false,
    })
    const forkBranchId = forked.document.activeBranchId
    const forkStage = forked.document.stages.find(item => item.branchId === forkBranchId)!
    const s2 = await command(forked, {
      type: 'add', kind: 'file', relPath: 'designs/poster.psd', stageId: forkStage.id,
    })
    const coverAsset = s2.document.assets.find(a => a.relPath === 'designs/cover.png')!
    const posterAsset = s2.document.assets.find(a => a.relPath === 'designs/poster.psd')!
    const posterRef = s2.document.references.find(r => r.assetId === posterAsset.id && r.stageId === forkStage.id)!

    const crossLinked = await command(s2, {
      type: 'linkNodes',
      branchId: mainBranchId,
      targetBranchId: forkBranchId,
      source: { kind: 'asset', id: coverAsset.id },
      targets: [{ kind: 'asset', id: posterAsset.id }],
      label: '跨分支参考',
    })
    expect(crossLinked.document.links).toContainEqual(expect.objectContaining({
      branchId: mainBranchId,
      targetBranchId: forkBranchId,
      source: { kind: 'asset', id: coverAsset.id },
      target: { kind: 'asset', id: posterAsset.id },
      label: '跨分支参考',
    }))

    // 上游原版 cover.png 原地更新 -> 改版分支 poster.psd 收到 upstream-updated 提醒
    fileMtimes['designs/cover.png'] = 5000
    const reloaded = await load(true)
    expect(reloaded.freshness?.['ref:' + posterRef.id]?.reason).toBe('upstream-updated')
  })
})
