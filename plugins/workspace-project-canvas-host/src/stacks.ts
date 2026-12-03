import { randomUUID } from 'node:crypto'
import { FolioError } from '@folio/base-contract'
import {
  inferProjectCanvasFileRole,
  type ProjectCanvasAsset,
  type ProjectCanvasCommand,
  type ProjectCanvasDocument,
  type ProjectCanvasEvent,
  type ProjectCanvasNodeLayout,
  type ProjectCanvasReference,
  type ProjectCanvasRelationEndpoint,
  type ProjectCanvasStack,
} from '@folio/base-contract/project-canvas'

export const MAX_CANVAS_HISTORY = 500

export function appendHistory(document: ProjectCanvasDocument, ...events: ProjectCanvasEvent[]): void {
  if (!events.length) return
  document.history.push(...events)
  if (document.history.length > MAX_CANVAS_HISTORY) {
    document.history.splice(0, document.history.length - MAX_CANVAS_HISTORY)
  }
}

export function requireItem<T>(item: T | undefined, name: string): T {
  if (!item) throw new FolioError('project_canvas_item_missing', `${name}已不存在，请刷新画布`, 404)
  return item
}

export function requireBranch(document: ProjectCanvasDocument, id: string) {
  return requireItem(document.branches.find(branch => branch.id === id), '分支')
}

export function requireStage(document: ProjectCanvasDocument, id: string) {
  return requireItem(document.stages.find(stage => stage.id === id), '阶段')
}

export function requireAsset(document: ProjectCanvasDocument, id: string) {
  return requireItem(document.assets.find(asset => asset.id === id), '资料')
}

export function requireReference(document: ProjectCanvasDocument, id: string) {
  return requireItem(document.references.find(ref => ref.id === id), '卡片')
}

export function requireStack(document: ProjectCanvasDocument, id: string) {
  return requireItem(document.stacks?.find(stack => stack.id === id), '集合')
}

export function assetPathKey(relPath: string): string {
  return process.platform === 'win32' ? relPath.toLowerCase() : relPath
}

export function assetByPath(document: ProjectCanvasDocument, relPath: string) {
  const key = assetPathKey(relPath)
  return document.assets.find(asset => assetPathKey(asset.relPath) === key)
}

export function getOrCreateAsset(
  document: ProjectCanvasDocument,
  relPath: string,
  kind: ProjectCanvasAsset['kind'],
): ProjectCanvasAsset {
  const existing = assetByPath(document, relPath)
  if (existing) {
    if (existing.kind !== kind) {
      throw new FolioError('project_canvas_asset_kind', '资料类型已变化，请先处理原有引用', 409)
    }
    return existing
  }
  const asset = { id: randomUUID(), relPath, kind, category: '未分类' }
  document.assets.push(asset)
  return asset
}

export function placementBranch(document: ProjectCanvasDocument, reference: ProjectCanvasReference): string | undefined {
  return reference.stageId === null ? reference.branchId
    : document.stages.find(stage => stage.id === reference.stageId)?.branchId
}

export type MoveChange = NonNullable<ProjectCanvasDocument['lastMove']>['changes'][number]
export type RememberReference = (before: ProjectCanvasReference | null, after: ProjectCanvasReference) => void
export type PlacementTarget = { readonly id: string | null; readonly branchId: string }

export function placeAsset(
  document: ProjectCanvasDocument,
  assetId: string,
  target: PlacementTarget,
  remember?: RememberReference,
  resetStatus = false,
): boolean {
  const branchStages = new Set(
    document.stages.filter(stage => stage.branchId === target.branchId).map(stage => stage.id),
  )
  let existing: ProjectCanvasReference | undefined
  let changed = false
  for (const reference of document.references) {
    if (reference.assetId !== assetId || (reference.stageId === null
      ? reference.branchId !== target.branchId : !branchStages.has(reference.stageId))) continue
    const isTarget = reference.stageId === target.id
    if (isTarget) existing = reference
    const needsStatusReset = isTarget && resetStatus && reference.status && reference.status !== 'active'
    if (reference.current === isTarget && (!isTarget || (reference.visible && !needsStatusReset))) continue
    const before = { ...reference }
    reference.current = isTarget
    if (isTarget) {
      reference.visible = true
      if (resetStatus) reference.status = 'active'
    }
    remember?.(before, reference)
    changed = true
  }
  if (existing) return changed
  const created: ProjectCanvasReference = {
    id: randomUUID(),
    assetId,
    stageId: target.id,
    visible: true,
    current: true,
    ...(resetStatus ? { status: 'active' as const } : {}),
    ...(target.id === null ? { branchId: target.branchId } : {}),
  }
  document.references.push(created)
  remember?.(null, created)
  return true
}

function sameEndpoint(a: ProjectCanvasRelationEndpoint, b: ProjectCanvasRelationEndpoint): boolean {
  return a.kind === b.kind && a.id === b.id
}

function migrateStackLinks(
  document: ProjectCanvasDocument,
  stackId: string,
  replacement?: ProjectCanvasRelationEndpoint,
): void {
  if (!document.links?.length) return
  const nextLinks: NonNullable<ProjectCanvasDocument['links']> = []
  const seen = new Set<string>()
  for (const link of document.links) {
    const targetBranch = link.targetBranchId ?? link.branchId
    const source = link.source.kind === 'stack' && link.source.id === stackId ? replacement : link.source
    const target = link.target.kind === 'stack' && link.target.id === stackId ? replacement : link.target
    if (!source || !target || (link.branchId === targetBranch && sameEndpoint(source, target))) continue
    const dedupe = JSON.stringify([link.branchId, targetBranch, source.kind, source.id, target.kind, target.id])
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    nextLinks.push({ ...link, source, target })
  }
  document.links = nextLinks
}

export function detachReferenceFromStacks(document: ProjectCanvasDocument, referenceId: string): boolean {
  if (!document.stacks?.length) return false
  let changed = false
  const kept: ProjectCanvasStack[] = []
  for (const stack of document.stacks) {
    if (!stack.memberRefIds.includes(referenceId)) {
      kept.push(stack)
      continue
    }
    changed = true
    const remaining = stack.memberRefIds.filter(id => id !== referenceId)
    if (remaining.length < 2) {
      const survivor = remaining[0] ? document.references.find(ref => ref.id === remaining[0]) : undefined
      migrateStackLinks(
        document,
        stack.id,
        survivor ? { kind: 'asset', id: survivor.assetId } : undefined,
      )
      continue
    }
    const primaryRefId = stack.primaryRefId === referenceId ? remaining[0]! : stack.primaryRefId
    kept.push({ ...stack, primaryRefId, memberRefIds: remaining })
  }
  document.stacks = kept
  return changed
}

function ensureRole(document: ProjectCanvasDocument, reference: ProjectCanvasReference): void {
  if (reference.role) return
  const asset = document.assets.find(item => item.id === reference.assetId)
  if (asset) reference.role = inferProjectCanvasFileRole(asset.relPath)
}

export function mergeStack(
  document: ProjectCanvasDocument,
  command: Extract<ProjectCanvasCommand, { type: 'mergeStack' }>,
): boolean {
  const { branchId, stageId, target, incoming, makePrimary = true, stackKind, title } = command
  requireBranch(document, branchId)
  if (stageId !== null) {
    const stage = requireStage(document, stageId)
    if (stage.branchId !== branchId) {
      throw new FolioError('project_canvas_stage_branch', '集合目标阶段必须属于目标分支', 400)
    }
  }
  const targetPlace: PlacementTarget = { id: stageId, branchId }
  let targetStack: ProjectCanvasStack | undefined
  let anchorRef: ProjectCanvasReference | undefined

  if (target.kind === 'stack') {
    targetStack = requireStack(document, target.id)
    if (targetStack.branchId !== branchId || targetStack.stageId !== stageId) {
      throw new FolioError('project_canvas_stage_branch', '目标集合不属于该阶段', 400)
    }
  } else {
    anchorRef = requireReference(document, target.id)
    targetStack = document.stacks?.find(stack => stack.memberRefIds.includes(anchorRef!.id))
    if (!targetStack) {
      const anchorBranch = placementBranch(document, anchorRef)
      if (anchorBranch !== branchId || anchorRef.stageId !== stageId) {
        placeAsset(document, anchorRef.assetId, targetPlace)
        anchorRef = document.references.find(ref =>
          ref.assetId === anchorRef!.assetId && ref.stageId === stageId && placementBranch(document, ref) === branchId)!
      }
      anchorRef.visible = true
      ensureRole(document, anchorRef)
    }
  }

  const incomingRefs: ProjectCanvasReference[] = []
  for (const item of incoming) {
    const assetId = 'referenceId' in item
      ? requireReference(document, item.referenceId).assetId
      : getOrCreateAsset(document, item.relPath, item.kind).id
    if ('referenceId' in item) {
      const sourceRef = requireReference(document, item.referenceId)
      const sourceStack = document.stacks?.find(stack => stack.memberRefIds.includes(sourceRef.id))
      if (sourceStack && sourceStack.id !== targetStack?.id) {
        detachReferenceFromStacks(document, sourceRef.id)
      }
    }
    placeAsset(document, assetId, targetPlace)
    const placed = document.references.find(ref =>
      ref.assetId === assetId && ref.stageId === stageId && placementBranch(document, ref) === branchId)!
    placed.visible = true
    ensureRole(document, placed)
    if (!incomingRefs.some(ref => ref.id === placed.id)) incomingRefs.push(placed)
  }

  if (targetStack) {
    const existingIds = new Set(targetStack.memberRefIds)
    const addedIds = incomingRefs.map(ref => ref.id).filter(id => !existingIds.has(id))
    if (!addedIds.length && !stackKind && !title) return false
    for (const id of addedIds) {
      detachReferenceFromStacks(document, id)
      targetStack.memberRefIds.push(id)
    }
    if (stackKind) targetStack.kind = stackKind
    if (title) targetStack.title = title
    if (makePrimary && incomingRefs.length) {
      targetStack.primaryRefId = incomingRefs.at(-1)!.id
    }
    return true
  }

  if (!anchorRef) return false
  const memberIds = [anchorRef.id]
  for (const ref of incomingRefs) {
    if (!memberIds.includes(ref.id)) memberIds.push(ref.id)
  }
  if (memberIds.length < 2) return false
  const primaryRefId = makePrimary ? incomingRefs.at(-1)!.id : anchorRef.id
  const created: ProjectCanvasStack = {
    id: randomUUID(),
    kind: stackKind ?? 'design',
    branchId,
    stageId,
    ...(title ? { title } : {}),
    primaryRefId,
    memberRefIds: memberIds,
  }
  ;(document.stacks ??= []).push(created)

  // Migrate any branch links targeting the anchor asset onto the newly formed stack
  if (document.links?.length) {
    for (const link of document.links) {
      if (link.branchId !== branchId) continue
      if (link.source.kind === 'asset' && link.source.id === anchorRef.assetId) {
        link.source = { kind: 'stack', id: created.id }
      }
      if (link.target.kind === 'asset' && link.target.id === anchorRef.assetId) {
        link.target = { kind: 'stack', id: created.id }
      }
    }
  }
  return true
}

export function setStackPrimary(
  document: ProjectCanvasDocument,
  command: Extract<ProjectCanvasCommand, { type: 'setStackPrimary' }>,
): boolean {
  const stack = requireStack(document, command.stackId)
  if (!stack.memberRefIds.includes(command.referenceId)) {
    throw new FolioError('project_canvas_item_missing', '该文件不在当前集合中', 400)
  }
  if (stack.primaryRefId === command.referenceId) return false
  stack.primaryRefId = command.referenceId
  return true
}

export function updateStack(
  document: ProjectCanvasDocument,
  command: Extract<ProjectCanvasCommand, { type: 'updateStack' }>,
  now: number,
): boolean {
  const stack = requireStack(document, command.stackId)
  let changed = false
  if (command.title !== undefined) {
    const trimmed = command.title.trim()
    const nextTitle = trimmed || undefined
    if (stack.title !== nextTitle) {
      if (nextTitle) stack.title = nextTitle
      else delete stack.title
      changed = true
    }
  }
  if (command.kind !== undefined && stack.kind !== command.kind) {
    stack.kind = command.kind
    changed = true
  }
  if (command.status !== undefined && stack.status !== command.status) {
    stack.status = command.status
    changed = true
  }
  if (command.acknowledge) {
    stack.acknowledgedAt = now
    changed = true
  }
  return changed
}

export function setReferenceRole(
  document: ProjectCanvasDocument,
  command: Extract<ProjectCanvasCommand, { type: 'setReferenceRole' }>,
): boolean {
  const ref = requireReference(document, command.referenceId)
  if (ref.role === command.role) return false
  ref.role = command.role
  return true
}

export function detachFromStack(
  document: ProjectCanvasDocument,
  command: Extract<ProjectCanvasCommand, { type: 'detachFromStack' }>,
): boolean {
  const stack = requireStack(document, command.stackId)
  if (!stack.memberRefIds.includes(command.referenceId)) return false
  return detachReferenceFromStacks(document, command.referenceId)
}

export function linkNodes(
  document: ProjectCanvasDocument,
  command: Extract<ProjectCanvasCommand, { type: 'linkNodes' }>,
): boolean {
  const branch = requireBranch(document, command.branchId)
  const targetBranch = requireBranch(document, command.targetBranchId ?? command.branchId).id
  const validateEndpoint = (endpoint: ProjectCanvasRelationEndpoint) => {
    if (endpoint.kind === 'asset') requireAsset(document, endpoint.id)
    else requireStack(document, endpoint.id)
  }
  validateEndpoint(command.source)
  for (const target of command.targets) validateEndpoint(target)

  const links = document.links ?? []
  const kept = links.filter(link => !(link.branchId === branch.id && link.id === command.replaceId))
  const added: NonNullable<ProjectCanvasDocument['links']> = []
  for (const target of command.targets) {
    if (branch.id === targetBranch && sameEndpoint(command.source, target)) continue
    const duplicate = kept.some(link =>
      link.branchId === branch.id
      && (link.targetBranchId ?? link.branchId) === targetBranch
      && sameEndpoint(link.source, command.source)
      && sameEndpoint(link.target, target),
    ) || added.some(link => sameEndpoint(link.target, target))
    if (duplicate) continue
    added.push({
      id: randomUUID(),
      branchId: branch.id,
      ...(targetBranch !== branch.id ? { targetBranchId: targetBranch } : {}),
      source: command.source,
      target,
      ...(command.label ? { label: command.label } : {}),
    })
  }
  if (kept.length === links.length && !added.length) return false
  document.links = [...kept, ...added]
  return true
}

export function unlinkNode(
  document: ProjectCanvasDocument,
  command: Extract<ProjectCanvasCommand, { type: 'unlinkNode' }>,
): boolean {
  const links = document.links ?? []
  const remaining = links.filter(link => !(link.id === command.id && link.branchId === command.branchId))
  if (remaining.length === links.length) return false
  document.links = remaining
  return true
}

export function isBackwardMove(
  document: ProjectCanvasDocument,
  branchId: string,
  fromStageId: string | null,
  toStageId: string | null,
): boolean {
  const order = document.stages.filter(stage => stage.branchId === branchId).map(stage => stage.id)
  const fromIdx = fromStageId === null ? -1 : order.indexOf(fromStageId)
  const toIdx = toStageId === null ? -1 : order.indexOf(toStageId)
  return toIdx >= 0 && fromIdx > toIdx
}

export function advanceStack(
  document: ProjectCanvasDocument,
  command: Extract<ProjectCanvasCommand, { type: 'advanceStack' }>,
  now: number,
): boolean {
  const stack = requireStack(document, command.stackId)
  requireBranch(document, command.targetBranchId)
  if (command.targetStageId !== null) {
    const stage = requireStage(document, command.targetStageId)
    if (stage.branchId !== command.targetBranchId) {
      throw new FolioError('project_canvas_stage_branch', '目标阶段不属于目标版本分支', 400)
    }
  }
  if (stack.branchId === command.targetBranchId && stack.stageId === command.targetStageId) {
    return false
  }
  const primaryRef = requireReference(document, stack.primaryRefId)
  const backward = stack.branchId === command.targetBranchId
    && isBackwardMove(document, stack.branchId, stack.stageId, command.targetStageId)
  const changes: MoveChange[] = []
  const previousLayout: Record<string, ProjectCanvasNodeLayout | null> = {}

  const placed = placeAsset(
    document,
    primaryRef.assetId,
    { id: command.targetStageId, branchId: command.targetBranchId },
    (before, after) => {
      changes.push({ before, after: { ...after } })
      if (before && before.stageId === command.targetStageId) {
        previousLayout[after.id] = document.layout?.['reference:' + after.id] ?? null
      }
    },
    backward,
  )
  const targetRef = document.references.find(ref =>
    ref.assetId === primaryRef.assetId
    && ref.stageId === command.targetStageId
    && placementBranch(document, ref) === command.targetBranchId,
  )
  if (targetRef) {
    if (primaryRef.role && !targetRef.role) targetRef.role = primaryRef.role
    if (backward) {
      const targetStack = document.stacks?.find(candidate =>
        candidate.branchId === command.targetBranchId
        && candidate.stageId === command.targetStageId
        && candidate.memberRefIds.includes(targetRef.id),
      )
      if (targetStack) targetStack.primaryRefId = targetRef.id
    }
  }

  const events: ProjectCanvasEvent[] = [{
    type: 'move',
    timestamp: now,
    assetId: primaryRef.assetId,
    fromStageId: stack.stageId,
    toStageId: command.targetStageId,
  }]
  if (changes.length) {
    appendHistory(document, ...events)
    document.lastMove = {
      changes,
      events,
      ...(Object.keys(previousLayout).length ? { previousLayout } : {}),
    }
  }

  // Automatically create a lightweight relation link from source stack to advanced target
  const targetEndpoint: ProjectCanvasRelationEndpoint = (() => {
    const existingTargetStack = targetRef
      ? document.stacks?.find(candidate => candidate.memberRefIds.includes(targetRef.id))
      : undefined
    return existingTargetStack
      ? { kind: 'stack', id: existingTargetStack.id }
      : { kind: 'asset', id: primaryRef.assetId }
  })()
  const linked = !backward && command.targetBranchId === stack.branchId
    ? linkNodes(document, {
        type: 'linkNodes',
        branchId: command.targetBranchId,
        source: { kind: 'stack', id: stack.id },
        targets: [targetEndpoint],
      })
    : false

  return placed || linked
}

export function setCardStatus(
  document: ProjectCanvasDocument,
  command: Extract<ProjectCanvasCommand, { type: 'setCardStatus' }>,
  now: number,
): boolean {
  if (command.target.kind === 'stack') {
    return updateStack(document, {
      type: 'updateStack',
      stackId: command.target.id,
      status: command.status,
      acknowledge: command.acknowledge,
    }, now)
  }
  const ref = requireReference(document, command.target.id)
  let changed = false
  if (command.status !== undefined && ref.status !== command.status) {
    ref.status = command.status
    changed = true
  }
  if (command.acknowledge) {
    ref.syncedMtimeMs = now
    changed = true
  }
  return changed
}
