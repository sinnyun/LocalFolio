import {
  inferProjectCanvasFileRole,
  type ProjectCanvasAsset,
  type ProjectCanvasDocument,
  type ProjectCanvasFile,
  type ProjectCanvasFreshness,
  type ProjectCanvasReference,
  type ProjectCanvasRelationEndpoint,
  type ProjectCanvasStack,
} from '@folio/base-contract/project-canvas'
import { assetPathKey } from './stacks.js'

function maxNumber(values: readonly number[]): number {
  let best = 0
  for (const value of values) {
    if (value > best) best = value
  }
  return best
}

function endpointBranchKey(branchId: string, endpoint: ProjectCanvasRelationEndpoint): string {
  return JSON.stringify([branchId, endpoint.kind, endpoint.id])
}

export function computeCanvasFreshness(
  document: ProjectCanvasDocument,
  files: readonly ProjectCanvasFile[],
): Record<string, ProjectCanvasFreshness> | undefined {
  const fileMtimeByPath = new Map<string, number>()
  for (const file of files) {
    if (typeof file.mtimeMs === 'number' && file.mtimeMs > 0) {
      fileMtimeByPath.set(assetPathKey(file.relPath), file.mtimeMs)
    }
  }
  if (!fileMtimeByPath.size) return undefined

  const assets = new Map<string, ProjectCanvasAsset>(document.assets.map(asset => [asset.id, asset]))
  const references = new Map<string, ProjectCanvasReference>(document.references.map(ref => [ref.id, ref]))
  const stacks = new Map<string, ProjectCanvasStack>((document.stacks ?? []).map(stack => [stack.id, stack]))
  const stageBranches = new Map(document.stages.map(stage => [stage.id, stage.branchId]))

  const assetMtime = (assetId: string): number => {
    const asset = assets.get(assetId)
    return asset ? (fileMtimeByPath.get(assetPathKey(asset.relPath)) ?? 0) : 0
  }

  const stackMembers = (stack: ProjectCanvasStack) => {
    return stack.memberRefIds.flatMap(refId => {
      const ref = references.get(refId)
      const asset = ref ? assets.get(ref.assetId) : undefined
      if (!ref || !asset) return []
      const role = ref.role ?? inferProjectCanvasFileRole(asset.relPath)
      const mtimeMs = fileMtimeByPath.get(assetPathKey(asset.relPath)) ?? 0
      return [{ ref, asset, role, mtimeMs }]
    })
  }

  const freshness: Record<string, ProjectCanvasFreshness> = {}

  // 1. Within a design stack: source mtime > latest review mtime
  for (const stack of stacks.values()) {
    if (stack.kind !== 'design') continue
    const members = stackMembers(stack)
    const sourceMtimes = members.filter(item => item.role === 'source' && item.mtimeMs > 0)
    const reviewMtimes = members.filter(item => item.role === 'review' && item.mtimeMs > 0)
    if (!sourceMtimes.length || !reviewMtimes.length) continue
    const maxSource = maxNumber(sourceMtimes.map(item => item.mtimeMs))
    const maxReview = maxNumber(reviewMtimes.map(item => item.mtimeMs))
    const ack = stack.acknowledgedAt ?? 0
    if (maxSource > maxReview && maxSource > ack) {
      freshness['stack:' + stack.id] = {
        reason: 'needs-review-export',
        updatedAt: maxSource,
        details: sourceMtimes.filter(item => item.mtimeMs > maxReview).map(item => item.asset.relPath),
      }
    }
  }

  // 2. Across links (both new `links` and legacy `fileLinks`)
  const stackByRef = new Map<string, ProjectCanvasStack>()
  for (const stack of stacks.values()) {
    for (const refId of stack.memberRefIds) stackByRef.set(refId, stack)
  }
  const currentRefByBranchAsset = new Map<string, ProjectCanvasReference>()
  for (const ref of document.references) {
    if (!ref.current || !ref.visible) continue
    const branchId = ref.stageId === null ? ref.branchId : stageBranches.get(ref.stageId)
    if (!branchId) continue
    currentRefByBranchAsset.set(JSON.stringify([branchId, ref.assetId]), ref)
  }

  const normalizedLinks: Array<{
    readonly branchId: string
    readonly targetBranchId: string
    readonly source: ProjectCanvasRelationEndpoint
    readonly target: ProjectCanvasRelationEndpoint
  }> = [
    ...(document.links ?? []).map(link => ({
      branchId: link.branchId,
      targetBranchId: link.targetBranchId ?? link.branchId,
      source: link.source,
      target: link.target,
    })),
    ...(document.fileLinks ?? []).map(link => {
      const sourceRef = currentRefByBranchAsset.get(JSON.stringify([link.branchId, link.source]))
      const targetRef = currentRefByBranchAsset.get(JSON.stringify([link.branchId, link.target]))
      const sourceStack = sourceRef ? stackByRef.get(sourceRef.id) : undefined
      const targetStack = targetRef ? stackByRef.get(targetRef.id) : undefined
      return {
        branchId: link.branchId,
        targetBranchId: link.branchId,
        source: sourceStack ? { kind: 'stack' as const, id: sourceStack.id } : { kind: 'asset' as const, id: link.source },
        target: targetStack ? { kind: 'stack' as const, id: targetStack.id } : { kind: 'asset' as const, id: link.target },
      }
    }),
  ]

  const endpointMtime = (endpoint: ProjectCanvasRelationEndpoint): number => {
    if (endpoint.kind === 'asset') return assetMtime(endpoint.id)
    const stack = stacks.get(endpoint.id)
    if (!stack) return 0
    return maxNumber(stackMembers(stack).map(item => item.mtimeMs))
  }

  const endpointLabel = (endpoint: ProjectCanvasRelationEndpoint): string | undefined => {
    if (endpoint.kind === 'asset') return assets.get(endpoint.id)?.relPath
    const stack = stacks.get(endpoint.id)
    if (!stack) return undefined
    const primary = references.get(stack.primaryRefId)
    return stack.title ?? (primary ? assets.get(primary.assetId)?.relPath : undefined)
  }

  const seenEdges = new Set<string>()
  for (const link of normalizedLinks) {
    const edgeKey = endpointBranchKey(link.branchId, link.source) + '->' + endpointBranchKey(link.targetBranchId, link.target)
    if (seenEdges.has(edgeKey)) continue
    seenEdges.add(edgeKey)
    if (link.branchId === link.targetBranchId && link.source.kind === link.target.kind && link.source.id === link.target.id) continue

    const upstreamMtime = endpointMtime(link.source)
    if (upstreamMtime <= 0) continue

    if (link.target.kind === 'stack') {
      const targetStack = stacks.get(link.target.id)
      if (!targetStack) continue
      const downstreamMtime = maxNumber(stackMembers(targetStack).map(item => item.mtimeMs))
      const ack = targetStack.acknowledgedAt ?? 0
      if (downstreamMtime > 0 && upstreamMtime > downstreamMtime && upstreamMtime > ack) {
        const key = 'stack:' + targetStack.id
        const reason = targetStack.kind === 'review-bundle' ? 'needs-bundle-rebuild' : 'upstream-updated'
        const label = endpointLabel(link.source)
        const existing = freshness[key]
        if (!existing || reason === 'needs-bundle-rebuild') {
          freshness[key] = {
            reason,
            updatedAt: Math.max(upstreamMtime, existing?.updatedAt ?? 0),
            details: label ? [...(existing?.details ?? []), label] : existing?.details,
          }
        }
      }
    } else {
      const targetRef = currentRefByBranchAsset.get(JSON.stringify([link.targetBranchId, link.target.id]))
      if (!targetRef) continue
      const downstreamMtime = assetMtime(link.target.id)
      const ack = targetRef.syncedMtimeMs ?? 0
      if (downstreamMtime > 0 && upstreamMtime > downstreamMtime && upstreamMtime > ack) {
        const key = 'ref:' + targetRef.id
        const label = endpointLabel(link.source)
        const existing = freshness[key]
        freshness[key] = {
          reason: 'upstream-updated',
          updatedAt: Math.max(upstreamMtime, existing?.updatedAt ?? 0),
          details: label ? [...(existing?.details ?? []), label] : existing?.details,
        }
      }
    }
  }

  return Object.keys(freshness).length ? freshness : undefined
}
