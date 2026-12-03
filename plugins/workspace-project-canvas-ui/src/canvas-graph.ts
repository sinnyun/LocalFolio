import { MarkerType, type Edge, type Node } from '@xyflow/react'
import {
  initialStageLinks,
  type ProjectCanvasAsset,
  type ProjectCanvasBranch,
  type ProjectCanvasDocument,
  type ProjectCanvasReference,
  type ProjectCanvasRelationEndpoint,
  type ProjectCanvasStage,
  type ProjectCanvasStack,
} from '@folio/base-contract/project-canvas'
import { basename, stageLabel } from './model.js'
import {
  CARD_SIZE_PRESETS,
  computeStageLayoutMeta,
  foldedStageHeight,
  foldedStageWidth,
  indexCanvasBuckets,
  laneGapY,
  laneHeaderHeight,
  lanePadding,
  sortStageItems,
  STAGE_PALETTE,
  STAGE_VISIBLE_LIMIT,
  stageGapX,
  stageGridDimensions,
  stageGridPosition,
  stageItemsFor,
  type CanvasCardSize,
  type SingleCardItem,
  type StackCardItem,
} from './stage-layout.js'

export { STAGE_PALETTE }

export type LaneNode = Node<{
  readonly branch: ProjectCanvasBranch
  readonly count: number
  readonly completed: number
}, 'lane'>

export type StagingNode = Node<{
  readonly count: number
  readonly overview: boolean
}, 'staging'>

export type StageNode = Node<{
  readonly stage: ProjectCanvasStage
  readonly color: string
  readonly preview: readonly { readonly relPath: string; readonly position: { x: number; y: number }; readonly width: number; readonly height: number }[]
  readonly itemCount: number
  readonly hiddenCount: number
  readonly folded: boolean
  readonly overview: boolean
}, 'stage'>

export type ReferenceNode = Node<{
  readonly branchId: string
  readonly stage?: ProjectCanvasStage
  readonly reference: ProjectCanvasReference
  readonly asset: ProjectCanvasAsset
}, 'reference'>

export type StackNode = Node<{
  readonly branchId: string
  readonly stage?: ProjectCanvasStage
  readonly stack: ProjectCanvasStack
  readonly primaryRef: ProjectCanvasReference
  readonly primaryAsset: ProjectCanvasAsset
  readonly members: StackCardItem['members']
}, 'stack'>

export type CanvasNode = LaneNode | StagingNode | StageNode | ReferenceNode | StackNode

export type LinkKind = 'stage' | 'branch' | 'link'

export type CanvasEdge = Edge<{
  readonly kind: LinkKind
  readonly branchId?: string
  readonly targetBranchId?: string
  readonly linkId?: string
  readonly legacy?: boolean
  readonly forkIndex?: number
  readonly targetLaneTopY?: number
  readonly sourceEndpoint?: ProjectCanvasRelationEndpoint
  readonly targetEndpoint?: ProjectCanvasRelationEndpoint
}>

const SHARED_STAGING_ID = 'staging:shared'
const SHARED_STAGING_GAP_X = 40

export function buildProjectCanvasGraph(document: ProjectCanvasDocument, options: {
  readonly foldedStages?: ReadonlySet<string>
  readonly expandedStages?: ReadonlySet<string>
  readonly showCancelled?: boolean
  readonly overviewMode?: boolean
  readonly cardSize?: CanvasCardSize
} = {}): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const {
    foldedStages,
    expandedStages,
    showCancelled = true,
    overviewMode = false,
    cardSize = 'md',
  } = options
  const preset = CARD_SIZE_PRESETS[cardSize]
  const nodes: CanvasNode[] = []
  const edges: CanvasEdge[] = []

  const assets = new Map(document.assets.map(asset => [asset.id, asset]))
  const references = new Map(document.references.map(ref => [ref.id, ref]))
  const stagesById = new Map(document.stages.map(stage => [stage.id, stage]))
  const buckets = indexCanvasBuckets(document)
  const { columnByStageId, colorByStageId } = computeStageLayoutMeta(document)

  const stagesByBranch = new Map<string, ProjectCanvasStage[]>()
  for (const stage of document.stages) {
    const list = stagesByBranch.get(stage.branchId)
    if (list) list.push(stage)
    else stagesByBranch.set(stage.branchId, [stage])
  }

  const nodeByEndpoint = new Map<string, string>()
  const endpointKey = (branchId: string, kind: 'asset' | 'stack', id: string) =>
    JSON.stringify([branchId, kind, id])

  const mapItemsToNode = (branchId: string, items: readonly (SingleCardItem | StackCardItem)[], targetNodeId: string) => {
    for (const item of items) {
      if (item.kind === 'stack') {
        nodeByEndpoint.set(endpointKey(branchId, 'stack', item.stack.id), targetNodeId)
        for (const member of item.members) {
          nodeByEndpoint.set(endpointKey(branchId, 'asset', member.asset.id), targetNodeId)
        }
      } else {
        nodeByEndpoint.set(endpointKey(branchId, 'asset', item.asset.id), targetNodeId)
      }
    }
  }

  // First pass: prepare stage metrics and compute max width per aligned column across all branches
  interface PreparedStage {
    readonly stage: ProjectCanvasStage
    readonly col: number
    readonly color: string
    readonly items: readonly (SingleCardItem | StackCardItem)[]
    readonly visibleItems: readonly (SingleCardItem | StackCardItem)[]
    readonly hiddenCount: number
    readonly folded: boolean
    readonly overview: boolean
    readonly columns: number
    readonly width: number
    readonly height: number
    readonly preview: StageNode['data']['preview']
  }

  const preparedByBranch = new Map<string, PreparedStage[]>()
  const colWidths = new Map<number, number>()
  let maxCol = 0

  for (const branch of document.branches) {
    const stages = stagesByBranch.get(branch.id) ?? []
    const prepared: PreparedStage[] = []
    for (const stage of stages) {
      const col = columnByStageId.get(stage.id) ?? 0
      if (col > maxCol) maxCol = col
      const color = colorByStageId.get(stage.id) ?? STAGE_PALETTE[col % STAGE_PALETTE.length]!
      const items = stageItemsFor(document, branch.id, stage.id, assets, references, showCancelled, buckets)
      const folded = Boolean(foldedStages?.has(stage.id))
      const overview = overviewMode && !folded
      const isExpanded = Boolean(expandedStages?.has(stage.id))
      const visibleItems = !folded && !overview && !isExpanded && items.length > STAGE_VISIBLE_LIMIT
        ? items.slice(0, STAGE_VISIBLE_LIMIT)
        : items
      const hiddenCount = !folded && !overview ? items.length - visibleItems.length : 0
      const grid = stageGridDimensions(visibleItems.length, hiddenCount > 0, cardSize)
      const width = folded ? foldedStageWidth : grid.width
      const height = folded ? foldedStageHeight : grid.height
      const preview = items.slice(0, STAGE_VISIBLE_LIMIT).map((item, idx) => {
        const pos = stageGridPosition(idx, grid.columns, 20, cardSize)
        return {
          relPath: item.kind === 'stack' ? item.primaryAsset.relPath : item.asset.relPath,
          position: pos,
          width: preset.width,
          height: preset.height,
        }
      })
      colWidths.set(col, Math.max(colWidths.get(col) ?? foldedStageWidth, width))
      prepared.push({
        stage, col, color, items, visibleItems, hiddenCount, folded, overview,
        columns: grid.columns, width, height, preview,
      })
    }
    preparedByBranch.set(branch.id, prepared)
  }

  // Compute global aligned X offsets for columns 0..maxCol (relative to lane left edge)
  const colX = new Map<number, number>()
  let cursorX = lanePadding
  const defaultEmptyColWidth = stageGridDimensions(0, false, cardSize).width
  for (let col = 0; col <= maxCol; col++) {
    colX.set(col, cursorX)
    cursorX += (colWidths.get(col) ?? defaultEmptyColWidth) + stageGapX
  }

  // Global shared staging inbox on the far left
  const sharedStagingWidth = Math.max(224, preset.width + 40)
  const stagingRaw: (SingleCardItem | StackCardItem)[] = []
  for (const branch of document.branches) {
    stagingRaw.push(...stageItemsFor(document, branch.id, null, assets, references, showCancelled, buckets))
  }
  const sharedStagingItems = sortStageItems(stagingRaw)
  const stagingContentHeight = 56 + (overviewMode ? 0 : sharedStagingItems.length * (preset.height + 12)) + 20

  const pushCards = (
    targetList: Array<ReferenceNode | StackNode>,
    parentId: string,
    items: readonly (SingleCardItem | StackCardItem)[],
    columns: number,
    topOffset: number | undefined,
    singleColumn: boolean,
    stage?: ProjectCanvasStage,
  ) => {
    items.forEach((item, idx) => {
      const position = singleColumn
        ? { x: Math.round((sharedStagingWidth - preset.width) / 2), y: (topOffset ?? 48) + idx * (preset.height + 12) }
        : stageGridPosition(idx, columns, topOffset, cardSize)
      if (item.kind === 'stack') {
        nodeByEndpoint.set(endpointKey(item.branchId, 'stack', item.stack.id), item.id)
        for (const member of item.members) {
          nodeByEndpoint.set(endpointKey(item.branchId, 'asset', member.asset.id), item.id)
        }
        targetList.push({
          id: item.id,
          type: 'stack',
          parentId,
          position,
          width: preset.width,
          height: preset.height,
          selectable: true,
          zIndex: 3,
          data: {
            branchId: item.branchId,
            stage,
            stack: item.stack,
            primaryRef: item.primaryRef,
            primaryAsset: item.primaryAsset,
            members: item.members,
          },
        })
      } else {
        nodeByEndpoint.set(endpointKey(item.branchId, 'asset', item.asset.id), item.id)
        targetList.push({
          id: item.id,
          type: 'reference',
          parentId,
          position,
          width: preset.width,
          height: preset.height,
          selectable: true,
          zIndex: 3,
          data: {
            branchId: item.branchId,
            stage,
            reference: item.reference,
            asset: item.asset,
          },
        })
      }
    })
  }

  const lanesStartX = sharedStagingWidth + SHARED_STAGING_GAP_X
  let currentLaneY = 0
  const laneTopYByBranch = new Map<string, number>()
  const laneAndStageNodes: CanvasNode[] = []
  const cardNodes: Array<ReferenceNode | StackNode> = []

  if (overviewMode) {
    for (const item of sharedStagingItems) mapItemsToNode(item.branchId, [item], SHARED_STAGING_ID)
  } else {
    pushCards(cardNodes, SHARED_STAGING_ID, sharedStagingItems, 1, 48, true, undefined)
  }

  for (const branch of document.branches) {
    const prepared = preparedByBranch.get(branch.id) ?? []
    const stages = stagesByBranch.get(branch.id) ?? []
    const laneId = 'lane:' + branch.id
    let laneContentHeight = 240
    let maxRight = lanePadding + 320

    const branchStageNodes: StageNode[] = []
    for (const item of prepared) {
      const x = colX.get(item.col) ?? lanePadding
      const y = laneHeaderHeight + 8
      if (x + item.width > maxRight) maxRight = x + item.width
      if (item.height > laneContentHeight) laneContentHeight = item.height

      branchStageNodes.push({
        id: item.stage.id,
        type: 'stage',
        parentId: laneId,
        position: { x, y },
        width: item.width,
        height: item.height,
        selectable: false,
        draggable: false,
        zIndex: 2,
        data: {
          stage: item.stage,
          color: item.color,
          preview: item.preview,
          itemCount: item.items.length,
          hiddenCount: item.hiddenCount,
          folded: item.folded,
          overview: item.overview,
        },
      })

      if (item.folded || item.overview) {
        mapItemsToNode(branch.id, item.items, item.stage.id)
      } else {
        pushCards(cardNodes, item.stage.id, item.visibleItems, item.columns, undefined, false, item.stage)
        if (item.hiddenCount > 0) {
          mapItemsToNode(branch.id, item.items.slice(STAGE_VISIBLE_LIMIT), item.stage.id)
        }
      }
    }

    const laneHeight = laneHeaderHeight + 8 + laneContentHeight + lanePadding
    const laneWidth = maxRight + lanePadding + 28
    const firstStageX = prepared[0] ? (colX.get(prepared[0].col) ?? lanePadding) : lanePadding
    const laneShiftX = Math.max(0, firstStageX - lanePadding)
    const finalLaneWidth = laneWidth - laneShiftX

    for (const stageNode of branchStageNodes) {
      stageNode.position = { x: stageNode.position.x - laneShiftX, y: stageNode.position.y }
    }

    laneTopYByBranch.set(branch.id, currentLaneY)
    laneAndStageNodes.push({
      id: laneId,
      type: 'lane',
      position: { x: lanesStartX + laneShiftX, y: currentLaneY },
      width: finalLaneWidth,
      height: laneHeight,
      selectable: false,
      draggable: false,
      zIndex: 0,
      data: {
        branch,
        count: stages.length,
        completed: stages.filter(stage => stage.status === 'done').length,
      },
    })
    laneAndStageNodes.push(...branchStageNodes)
    currentLaneY += laneHeight + laneGapY
  }

  const totalLanesHeight = Math.max(240, currentLaneY - laneGapY)
  nodes.push({
    id: SHARED_STAGING_ID,
    type: 'staging',
    position: { x: 0, y: 0 },
    width: sharedStagingWidth,
    height: Math.max(stagingContentHeight, totalLanesHeight),
    selectable: false,
    draggable: false,
    zIndex: 1,
    data: { count: sharedStagingItems.length, overview: overviewMode },
  })
  nodes.push(...laneAndStageNodes, ...cardNodes)

  for (const link of initialStageLinks(document.stages)) {
    edges.push({
      id: 'stage-link:' + link.source + '->' + link.target,
      source: link.source,
      target: link.target,
      sourceHandle: 'out',
      targetHandle: 'in',
      type: 'smoothstep',
      zIndex: 3,
      selectable: false,
      deletable: false,
      markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--pc-muted)' },
      className: 'pc-edge pc-edge--stage',
      ariaLabel: stageLabel(document, link.source) + ' 到 ' + stageLabel(document, link.target),
      data: { kind: 'stage', branchId: stagesById.get(link.source)?.branchId },
    })
  }

  const forkCountBySourceStage = new Map<string, number>()
  for (const branch of document.branches) {
    if (!branch.sourceStageId) continue
    const first = (stagesByBranch.get(branch.id) ?? [])[0]
    if (!first || !stagesById.has(branch.sourceStageId)) continue
    const forkIndex = forkCountBySourceStage.get(branch.sourceStageId) ?? 0
    forkCountBySourceStage.set(branch.sourceStageId, forkIndex + 1)
    edges.push({
      id: 'fork:' + branch.id,
      source: branch.sourceStageId,
      target: first.id,
      sourceHandle: 'branch-out',
      targetHandle: 'branch-in',
      type: 'fork',
      zIndex: 5,
      selectable: false,
      deletable: false,
      markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--pc-accent)' },
      className: 'pc-edge pc-edge--branch',
      ariaLabel: branch.name + ' 派生自 ' + stageLabel(document, branch.sourceStageId),
      data: {
        kind: 'branch',
        branchId: branch.id,
        forkIndex,
        targetLaneTopY: laneTopYByBranch.get(branch.id),
      },
    })
  }

  const emittedPairs = new Set<string>()
  const pushRelation = (
    id: string,
    branchId: string,
    targetBranchId: string,
    sourceEndpoint: ProjectCanvasRelationEndpoint,
    targetEndpoint: ProjectCanvasRelationEndpoint,
    label: string | undefined,
    legacy: boolean,
  ) => {
    const sourceNode = nodeByEndpoint.get(endpointKey(branchId, sourceEndpoint.kind, sourceEndpoint.id))
    const targetNode = nodeByEndpoint.get(endpointKey(targetBranchId, targetEndpoint.kind, targetEndpoint.id))
    if (!sourceNode || !targetNode || sourceNode === targetNode) return
    const pairKey = JSON.stringify([sourceNode, targetNode])
    if (emittedPairs.has(pairKey)) return
    emittedPairs.add(pairKey)
    const sourceText = sourceEndpoint.kind === 'asset' ? basename(assets.get(sourceEndpoint.id)?.relPath ?? '') : '集合'
    const targetText = targetEndpoint.kind === 'asset' ? basename(assets.get(targetEndpoint.id)?.relPath ?? '') : '集合'
    edges.push({
      id: (legacy ? 'legacy-link:' : 'rel-link:') + id,
      source: sourceNode,
      target: targetNode,
      sourceHandle: stagesById.has(sourceNode) ? 'out' : 'link-out',
      targetHandle: stagesById.has(targetNode) ? 'in' : 'link-in',
      type: 'default',
      label,
      zIndex: 5,
      className: 'pc-edge pc-edge--link',
      ariaLabel: sourceText + ' 关联 ' + targetText,
      data: {
        kind: 'link',
        branchId,
        ...(targetBranchId !== branchId ? { targetBranchId } : {}),
        linkId: id,
        legacy,
        sourceEndpoint,
        targetEndpoint,
      },
    })
  }

  for (const link of document.links ?? []) {
    pushRelation(link.id, link.branchId, link.targetBranchId ?? link.branchId, link.source, link.target, link.label, false)
  }
  for (const link of document.fileLinks ?? []) {
    pushRelation(
      link.id,
      link.branchId,
      link.branchId,
      { kind: 'asset', id: link.source },
      { kind: 'asset', id: link.target },
      link.label,
      true,
    )
  }

  return { nodes, edges }
}
