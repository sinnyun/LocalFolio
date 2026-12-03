import { randomUUID } from 'node:crypto'
import { FolioError } from '@folio/base-contract'
import {
  PROJECT_CANVAS_STAGES,
  PROJECT_CANVAS_UNCATEGORIZED,
  initialStageLinks,
  type ProjectCanvasCommand,
  type ProjectCanvasDocument,
  type ProjectCanvasEvent,
  type ProjectCanvasNodeLayout,
  type ProjectCanvasReference,
  type ProjectCanvasStage,
} from '@folio/base-contract/project-canvas'
import {
  advanceStack,
  appendHistory,
  assetByPath,
  assetPathKey,
  detachFromStack,
  detachReferenceFromStacks,
  getOrCreateAsset,
  isBackwardMove,
  linkNodes,
  mergeStack,
  placeAsset,
  placementBranch,
  requireAsset,
  requireBranch,
  requireReference,
  requireStage,
  setCardStatus,
  setReferenceRole,
  setStackPrimary,
  unlinkNode,
  updateStack,
  type MoveChange,
  type PlacementTarget,
} from './stacks.js'

export { assetPathKey }

export function createProjectCanvasDocument(): ProjectCanvasDocument {
  const branchId = 'original'
  return {
    version: 1,
    revision: 0,
    activeBranchId: branchId,
    branches: [{ id: branchId, name: '原版', sourceStageId: null, archived: false }],
    stages: PROJECT_CANVAS_STAGES.map((name, index) => ({
      id: `original-${index + 1}`,
      branchId,
      name,
      status: 'pending',
      note: '',
    })),
    assets: [],
    references: [],
    history: [],
  }
}

function newStage(branchId: string, name: string): ProjectCanvasStage {
  return { id: randomUUID(), branchId, name, status: 'pending', note: '' }
}

function undoMove(document: ProjectCanvasDocument, now: number): boolean {
  const move = document.lastMove
  if (!move) return false
  const changesById = new Map(move.changes.map(change => [change.after.id, change]))
  const removedIds = new Set<string>()
  document.references = document.references.flatMap(reference => {
    const change = changesById.get(reference.id)
    if (!change) return [reference]
    if (!change.before) {
      delete document.layout?.['reference:' + reference.id]
      removedIds.add(reference.id)
    }
    return change.before ? [change.before] : []
  })
  for (const id of removedIds) detachReferenceFromStacks(document, id)
  for (const [id, previous] of Object.entries(move.previousLayout ?? {})) {
    const key = 'reference:' + id
    if (previous) (document.layout ??= {})[key] = previous
    else delete document.layout?.[key]
  }
  appendHistory(document, ...move.events.map(event => ({
    ...event,
    type: 'undo' as const,
    timestamp: now,
  })))
  delete document.lastMove
  return true
}

function moveReferences(
  document: ProjectCanvasDocument,
  stageId: string,
  referenceIds: readonly string[],
  now: number,
): boolean {
  return moveTo(document, requireStage(document, stageId), referenceIds, now)
}

function moveTo(
  document: ProjectCanvasDocument,
  target: PlacementTarget,
  referenceIds: readonly string[],
  now: number,
): boolean {
  const selection = referenceIds.map(id => requireReference(document, id))
  const assets = new Set<string>()
  const changes: MoveChange[] = []
  const events: ProjectCanvasEvent[] = []
  for (const source of selection) {
    if (assets.has(source.assetId)) continue
    assets.add(source.assetId)
    if (source.stageId !== target.id || placementBranch(document, source) !== target.branchId) {
      detachReferenceFromStacks(document, source.id)
    }
    const backward = placementBranch(document, source) === target.branchId
      && isBackwardMove(document, target.branchId, source.stageId, target.id)
    const changed = placeAsset(document, source.assetId, target, (before, after) => {
      changes.push({ before, after: { ...after } })
    }, backward)
    if (changed) {
      events.push({
        type: 'move',
        timestamp: now,
        assetId: source.assetId,
        fromStageId: source.stageId,
        toStageId: target.id,
      })
    }
  }
  if (!changes.length) return false
  appendHistory(document, ...events)
  document.lastMove = { changes, events }
  return true
}

function markReferenceMutation(document: ProjectCanvasDocument, assetId: string): void {
  if (document.lastMove?.changes.some(change => change.after.assetId === assetId)) {
    delete document.lastMove
  }
}

function placeNode(
  document: ProjectCanvasDocument,
  { node, position, size }: Extract<ProjectCanvasCommand, { type: 'placeNode' }>,
  now: number,
): boolean {
  let id = node.id
  let moved = false
  if (node.kind === 'stage') {
    requireStage(document, id)
  } else if (node.kind === 'branch') {
    requireBranch(document, id)
  } else {
    const reference = requireReference(document, id)
    if (node.stageId && node.stageId !== reference.stageId) {
      moved = moveReferences(document, node.stageId, [id], now)
      id = document.references.find(item => item.assetId === reference.assetId && item.stageId === node.stageId)!.id
    }
  }
  return writeGeometry(document, node.kind + ':' + id, position, node.kind === 'stage' ? size : undefined) || moved
}

function writeGeometry(
  document: ProjectCanvasDocument,
  key: string,
  position: { x: number; y: number },
  size?: { width: number; height: number },
): boolean {
  const layout = document.layout ??= {}
  const previous = layout[key]
  const nextSize = size ?? previous?.size
  if (previous?.position.x === position.x && previous.position.y === position.y &&
    previous.size?.width === nextSize?.width && previous.size?.height === nextSize?.height) return false
  layout[key] = nextSize ? { position, size: nextSize } : { position }
  return true
}

function connect(
  document: ProjectCanvasDocument,
  command: Extract<ProjectCanvasCommand, { type: 'connect' }>,
): boolean {
  const { kind, source, label, replaceId } = command
  const targets = [...new Set(command.targets)]
  if (targets.includes(source)) throw new FolioError('project_canvas_link_self', '请选择另一个节点', 400)
  if (kind === 'stage') {
    const from = requireStage(document, source)
    for (const target of targets) {
      if (requireStage(document, target).branchId !== from.branchId) {
        throw new FolioError('project_canvas_stage_branch', '请连接同一版本分支中的阶段', 400)
      }
    }
    const links = document.stageLinks ?? initialStageLinks(document.stages)
    const kept = links.filter(link => link.id !== replaceId)
    const added = targets.filter(target => !kept.some(link => link.source === source && link.target === target))
      .map(target => ({ id: randomUUID(), source, target, label }))
    if (kept.length === links.length && !added.length) return false
    document.stageLinks = [...kept, ...added]
    return true
  }

  const branchId = requireBranch(document, command.branchId ?? document.activeBranchId).id
  for (const id of [source, ...targets]) requireAsset(document, id)
  const links = document.fileLinks ?? []
  const kept = links.filter(link => !(link.branchId === branchId && (link.id === replaceId ||
    (kind === 'tree' && link.kind === 'tree' && targets.includes(link.target) && link.source !== source))))
  if (kind === 'tree') {
    const parents = new Map(kept.filter(link => link.branchId === branchId && link.kind === 'tree')
      .map(link => [link.target, link.source]))
    const visited = new Set<string>()
    for (let parent: string | undefined = source; parent; parent = parents.get(parent)) {
      if (visited.has(parent) || targets.includes(parent)) {
        throw new FolioError('project_canvas_link_cycle', '主分支不能形成循环，可以使用关联线', 400)
      }
      visited.add(parent)
    }
  }
  const added = targets.filter(target => !kept.some(link =>
    link.branchId === branchId && link.kind === kind && link.source === source && link.target === target))
    .map(target => ({ id: randomUUID(), branchId, kind, source, target, label }))
  if (kept.length === links.length && !added.length) return false
  document.fileLinks = [...kept, ...added]
  return true
}

function dropFiles(
  document: ProjectCanvasDocument,
  command: Extract<ProjectCanvasCommand, { type: 'dropFiles' }>,
  now: number,
): boolean {
  const { stageId, branchId, parentAssetId, files } = command
  requireBranch(document, branchId)
  const target = stageId === null ? { id: null, branchId } : requireStage(document, stageId)
  if (target.branchId !== branchId) {
    throw new FolioError('project_canvas_stage_branch', '请在目标版本分支中放置文件', 400)
  }
  const assets = new Set<string>()
  const changes: MoveChange[] = []
  const events: ProjectCanvasEvent[] = []
  const previousLayout = new Map<string, ProjectCanvasNodeLayout | null>()
  let changed = false
  for (const file of files) {
    const sourceRef = 'referenceId' in file ? requireReference(document, file.referenceId) : undefined
    const assetId = sourceRef
      ? sourceRef.assetId
      : getOrCreateAsset(document, (file as { relPath: string; kind: 'file' | 'folder' }).relPath, (file as { relPath: string; kind: 'file' | 'folder' }).kind).id
    if (assets.has(assetId)) continue
    assets.add(assetId)
    const previous = document.references.find(ref =>
      ref.current && ref.assetId === assetId && placementBranch(document, ref) === branchId)
    if (sourceRef && (sourceRef.stageId !== stageId || placementBranch(document, sourceRef) !== branchId)) {
      detachReferenceFromStacks(document, sourceRef.id)
    }
    const backward = previous !== undefined && isBackwardMove(document, branchId, previous.stageId, stageId)
    const placed = placeAsset(document, assetId, target, (before, after) => {
      changes.push({ before, after: { ...after } })
    }, backward)
    const transferred = previous && previous.stageId !== stageId && placed
    if (transferred) {
      events.push({ type: 'move', timestamp: now, assetId, fromStageId: previous.stageId, toStageId: stageId })
    }
    if (file.position) {
      const placedReference = document.references.find(ref =>
        ref.assetId === assetId && ref.current && placementBranch(document, ref) === branchId)!
      const key = 'reference:' + placedReference.id
      if (transferred) previousLayout.set(placedReference.id, document.layout?.[key] ?? null)
      changed = writeGeometry(document, key, file.position) || changed
    }
    changed = placed || changed
  }
  if (events.length) {
    appendHistory(document, ...events)
    document.lastMove = { changes, events, previousLayout: Object.fromEntries(previousLayout) }
  } else if (changes.length) {
    for (const id of assets) markReferenceMutation(document, id)
  }
  const targets = [...assets].filter(id => id !== parentAssetId)
  if (parentAssetId && targets.length) {
    changed = connect(document, { type: 'connect', kind: 'tree', branchId, source: parentAssetId, targets }) || changed
  }
  return changed
}

function applyCommand(
  document: ProjectCanvasDocument,
  command: ProjectCanvasCommand,
  now: number,
): boolean {
  switch (command.type) {
    case 'selectBranch': {
      const branch = requireBranch(document, command.branchId)
      if (document.activeBranchId === branch.id) return false
      document.activeBranchId = branch.id
      return true
    }
    case 'addStage': {
      const branch = requireBranch(document, command.branchId)
      const after = command.afterStageId
        ? requireStage(document, command.afterStageId)
        : document.stages.findLast(stage => stage.branchId === branch.id)
      if (after?.branchId !== branch.id) {
        throw new FolioError('project_canvas_stage_branch', '插入位置必须属于当前分支', 400)
      }
      const stage = newStage(branch.id, command.name)
      document.stages.splice(document.stages.indexOf(after) + 1, 0, stage)
      document.stageLinks?.push({ id: randomUUID(), source: after.id, target: stage.id })
      return true
    }
    case 'updateStage': {
      const stage = requireStage(document, command.stageId)
      const name = command.name ?? stage.name
      const note = command.note ?? stage.note
      const status = command.status ?? stage.status
      if (name === stage.name && note === stage.note && status === stage.status) return false
      Object.assign(stage, { name, note, status })
      return true
    }
    case 'moveStage': {
      const stage = requireStage(document, command.stageId)
      const siblings = document.stages.filter(item => item.branchId === stage.branchId)
      const other = siblings[siblings.indexOf(stage) + command.direction]
      if (!other) return false
      const stageIndex = document.stages.indexOf(stage)
      const otherIndex = document.stages.indexOf(other)
      document.stages[stageIndex] = other
      document.stages[otherIndex] = stage
      if (document.stageLinks) {
        const branchStageIds = new Set(siblings.map(item => item.id))
        const otherLinks = document.stageLinks.filter(link => !branchStageIds.has(link.source) || !branchStageIds.has(link.target))
        const reordered = document.stages.filter(item => item.branchId === stage.branchId)
        document.stageLinks = [
          ...otherLinks,
          ...initialStageLinks(reordered).map(link => ({ ...link, id: randomUUID() })),
        ]
      }
      return true
    }
    case 'removeStage': {
      const stage = requireStage(document, command.stageId)
      const siblings = document.stages.filter(item => item.branchId === stage.branchId)
      if (siblings.length <= 1) {
        throw new FolioError('project_canvas_last_stage', '每个版本分支至少保留一个阶段', 400)
      }
      const pos = siblings.indexOf(stage)
      const fallback = siblings[pos - 1] ?? siblings[pos + 1]!
      for (const branch of document.branches) {
        if (branch.sourceStageId === stage.id) branch.sourceStageId = fallback.id
      }

      const stagingByAsset = new Map<string, ProjectCanvasReference>()
      for (const ref of document.references) {
        if (ref.stageId === null && ref.branchId === stage.branchId) {
          stagingByAsset.set(ref.assetId, ref)
        }
      }
      const refIdMap = new Map<string, string>()
      document.references = document.references.flatMap(ref => {
        if (ref.stageId !== stage.id) return [ref]
        const existing = stagingByAsset.get(ref.assetId)
        if (!existing) {
          ref.stageId = null
          ref.branchId = stage.branchId
          stagingByAsset.set(ref.assetId, ref)
          return [ref]
        }
        if (ref.visible) existing.visible = true
        if (ref.current) existing.current = true
        if (ref.role && !existing.role) existing.role = ref.role
        refIdMap.set(ref.id, existing.id)
        delete document.layout?.['reference:' + ref.id]
        return []
      })

      if (document.stacks?.length) {
        const nextStacks: NonNullable<ProjectCanvasDocument['stacks']> = []
        for (const stack of document.stacks) {
          if (stack.branchId === stage.branchId && stack.stageId === stage.id) {
            stack.stageId = null
          }
          if (refIdMap.size) {
            stack.primaryRefId = refIdMap.get(stack.primaryRefId) ?? stack.primaryRefId
            stack.memberRefIds = [...new Set(stack.memberRefIds.map(id => refIdMap.get(id) ?? id))]
          }
          if (stack.memberRefIds.length >= 2) nextStacks.push(stack)
        }
        document.stacks = nextStacks
      }

      document.stages.splice(document.stages.indexOf(stage), 1)
      if (document.stageLinks) {
        const branchStageIds = new Set(siblings.map(item => item.id))
        const otherLinks = document.stageLinks.filter(link => !branchStageIds.has(link.source) && !branchStageIds.has(link.target))
        const remaining = document.stages.filter(item => item.branchId === stage.branchId)
        document.stageLinks = [
          ...otherLinks,
          ...initialStageLinks(remaining).map(link => ({ ...link, id: randomUUID() })),
        ]
      }
      delete document.lastMove
      return true
    }
    case 'fork': {
      const source = requireStage(document, command.sourceStageId)
      const id = randomUUID()
      const originStages = document.stages.filter(stage => stage.branchId === source.branchId)
      const template = command.templateStageId ? requireStage(document, command.templateStageId) : source
      if (template.branchId !== source.branchId) {
        throw new FolioError('project_canvas_stage_branch', '起始模板必须属于来源分支', 400)
      }
      const from = originStages.indexOf(template)
      const remaining = command.copyRemaining === false ? [] : originStages.slice(from + 1)
      document.branches.push({ id, name: command.name, sourceStageId: source.id, archived: false })
      const added = [
        newStage(id, command.startStageName ?? template.name),
        ...remaining.map(stage => newStage(id, stage.name)),
      ]
      document.stages.push(...added)
      document.stageLinks?.push(...initialStageLinks(added).map(link => ({ ...link, id: randomUUID() })))
      document.activeBranchId = id
      return true
    }
    case 'updateBranch': {
      const branch = requireBranch(document, command.branchId)
      if (command.name !== undefined) branch.name = command.name
      if (command.archived !== undefined) branch.archived = command.archived
      return true
    }
    case 'add': {
      const stage = requireStage(document, command.stageId)
      const asset = getOrCreateAsset(document, command.relPath, command.kind)
      const previous = document.references.find(ref =>
        ref.current && ref.assetId === asset.id && placementBranch(document, ref) === stage.branchId,
      )
      if (previous && previous.stageId !== stage.id) {
        return moveReferences(document, stage.id, [previous.id], now)
      }
      const changed = placeAsset(document, asset.id, stage)
      if (changed) markReferenceMutation(document, asset.id)
      return changed
    }
    case 'move':
      return moveReferences(document, command.stageId, command.referenceIds, now)
    case 'dropFiles':
      return dropFiles(document, command, now)
    case 'layoutFiles': {
      let changed = false
      for (const file of command.files) {
        const reference = requireReference(document, file.referenceId)
        changed = writeGeometry(document, 'reference:' + reference.id, file.position) || changed
      }
      return changed
    }
    case 'connect':
      return connect(document, command)
    case 'disconnect': {
      if (command.kind === 'stage') {
        const links = document.stageLinks ?? initialStageLinks(document.stages)
        const remaining = links.filter(link => link.id !== command.id)
        if (links.length === remaining.length) return false
        document.stageLinks = remaining
      } else {
        const links = document.fileLinks ?? []
        const remaining = links.filter(link => link.id !== command.id ||
          link.branchId !== (command.branchId ?? document.activeBranchId))
        if (links.length === remaining.length) return false
        document.fileLinks = remaining
      }
      return true
    }
    case 'placeNode':
      return placeNode(document, command, now)
    case 'visible':
    case 'visibleMany': {
      const ids = command.type === 'visible' ? [command.referenceId] : command.referenceIds
      const references = ids.map(id => requireReference(document, id))
      let changed = false
      for (const reference of references) {
        if (!command.visible) changed = detachReferenceFromStacks(document, reference.id) || changed
        if (reference.visible === command.visible) continue
        reference.visible = command.visible
        markReferenceMutation(document, reference.assetId)
        changed = true
      }
      return changed
    }
    case 'setCurrent': {
      const reference = requireReference(document, command.referenceId)
      if (reference.current === command.current) return false
      if (command.current) {
        const target = reference.stageId === null
          ? { id: null, branchId: requireBranch(document, reference.branchId ?? '').id }
          : requireStage(document, reference.stageId)
        return moveTo(document, target, [reference.id], now)
      }
      reference.current = false
      markReferenceMutation(document, reference.assetId)
      return true
    }
    case 'remove': {
      const reference = requireReference(document, command.referenceId)
      detachReferenceFromStacks(document, reference.id)
      document.references.splice(document.references.indexOf(reference), 1)
      delete document.layout?.['reference:' + reference.id]
      appendHistory(document, {
        type: 'remove',
        timestamp: now,
        assetId: reference.assetId,
        fromStageId: reference.stageId,
        toStageId: null,
      })
      markReferenceMutation(document, reference.assetId)
      return true
    }
    case 'relink': {
      const asset = requireAsset(document, command.assetId)
      const existing = assetByPath(document, command.relPath)
      if (existing && existing !== asset) {
        throw new FolioError('project_canvas_asset_exists', '这个路径已关联到其他资料，请选择另一份文件', 409)
      }
      if (asset.relPath === command.relPath) return false
      asset.relPath = command.relPath
      return true
    }
    case 'categorize': {
      const existing = assetByPath(document, command.relPath)
      const asset = getOrCreateAsset(document, command.relPath, command.kind)
      if (existing && existing.category === command.category) return false
      asset.category = command.category
      return true
    }
    case 'mergeStack':
      return mergeStack(document, command)
    case 'setStackPrimary':
      return setStackPrimary(document, command)
    case 'updateStack':
      return updateStack(document, command, now)
    case 'setReferenceRole':
      return setReferenceRole(document, command)
    case 'detachFromStack':
      return detachFromStack(document, command)
    case 'advanceStack':
      return advanceStack(document, command, now)
    case 'setCardStatus':
      return setCardStatus(document, command, now)
    case 'linkNodes':
      return linkNodes(document, command)
    case 'unlinkNode':
      return unlinkNode(document, command)
    case 'undo':
      return undoMove(document, now)
  }
}

export function applyProjectCanvasCommand(
  document: ProjectCanvasDocument,
  command: ProjectCanvasCommand,
  now = Date.now(),
): ProjectCanvasDocument {
  const next = structuredClone(document)
  if (!applyCommand(next, command, now)) return document
  next.revision += 1
  return next
}
