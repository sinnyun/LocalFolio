import {
  PROJECT_CANVAS_STAGES,
  type ProjectCanvasAsset,
  type ProjectCanvasCardStatus,
  type ProjectCanvasDocument,
  type ProjectCanvasReference,
  type ProjectCanvasStack,
} from '@folio/base-contract/project-canvas'

export type CanvasCardSize = 'sm' | 'md' | 'lg'

export const CARD_SIZE_PRESETS: Record<CanvasCardSize, {
  readonly width: number
  readonly height: number
  readonly thumbMax: number
  readonly label: string
}> = {
  sm: { width: 144, height: 138, thumbMax: 60, label: '小' },
  md: { width: 176, height: 164, thumbMax: 84, label: '中' },
  lg: { width: 224, height: 204, thumbMax: 118, label: '大' },
}

export const cardWidth = CARD_SIZE_PRESETS.md.width
export const cardHeight = CARD_SIZE_PRESETS.md.height
export const cardGapX = 14
export const cardGapY = 14
export const stagePaddingX = 16
export const stagePaddingBottom = 16
export const stageContentTop = 94
export const foldedStageWidth = 240
export const foldedStageHeight = 196
export const laneHeaderHeight = 56
export const lanePadding = 20
export const stageGapX = 44
export const laneGapY = 36
export const STAGE_VISIBLE_LIMIT = 24

export const STAGE_PALETTE = [
  '#3b6fd8',
  '#0f8b8d',
  '#2c8c59',
  '#c27803',
  '#7c4dff',
  '#c84b68',
  '#477696',
  '#6b8a2e',
] as const

const DEFAULT_STAGE_COLOR_INDEX = new Map<string, number>(
  PROJECT_CANVAS_STAGES.map((name, index) => [name, index]),
)

export interface StageLayoutMeta {
  readonly columnByStageId: ReadonlyMap<string, number>
  readonly colorByStageId: ReadonlyMap<string, string>
}

export function computeStageLayoutMeta(document: ProjectCanvasDocument): StageLayoutMeta {
  const stagesByBranch = new Map<string, typeof document.stages[number][]>()
  const stageById = new Map<string, typeof document.stages[number]>()
  for (const stage of document.stages) {
    stageById.set(stage.id, stage)
    const list = stagesByBranch.get(stage.branchId)
    if (list) list.push(stage)
    else stagesByBranch.set(stage.branchId, [stage])
  }

  const columnByStageId = new Map<string, number>()
  const colorByStageId = new Map<string, string>()
  const rootBranch = document.branches.find(branch => branch.sourceStageId === null) ?? document.branches[0]
  const rootStages = rootBranch ? (stagesByBranch.get(rootBranch.id) ?? []) : []

  const findNamedColumn = (branchId: string, name: string): number | undefined => {
    const match = (stagesByBranch.get(branchId) ?? []).find(stage => stage.name === name)
    if (match) return columnByStageId.get(match.id)
    const rootMatch = rootStages.find(stage => stage.name === name)
    return rootMatch ? columnByStageId.get(rootMatch.id) : undefined
  }

  for (const branch of document.branches) {
    const branchStages = stagesByBranch.get(branch.id) ?? []
    let startCol = 0
    if (branch.sourceStageId) {
      const sourceStage = stageById.get(branch.sourceStageId)
      const sourceCol = sourceStage ? (columnByStageId.get(sourceStage.id) ?? 0) : 0
      startCol = sourceCol
      if (sourceStage && branchStages.length) {
        const directCol = findNamedColumn(sourceStage.branchId, branchStages[0]!.name)
        if (directCol !== undefined) {
          startCol = directCol
        } else {
          for (let k = 1; k < branchStages.length; k++) {
            const matchedCol = findNamedColumn(sourceStage.branchId, branchStages[k]!.name)
            if (matchedCol !== undefined && matchedCol >= k) {
              startCol = matchedCol - k
              break
            }
          }
        }
      }
    }

    branchStages.forEach((stage, index) => {
      const col = startCol + index
      columnByStageId.set(stage.id, col)
      const fixedIndex = DEFAULT_STAGE_COLOR_INDEX.get(stage.name)
      const paletteIndex = fixedIndex !== undefined ? fixedIndex : col
      colorByStageId.set(stage.id, STAGE_PALETTE[paletteIndex % STAGE_PALETTE.length]!)
    })
  }

  return { columnByStageId, colorByStageId }
}

export type CanvasCardStatus = ProjectCanvasCardStatus

export interface CardItemBase {
  readonly branchId: string
  readonly stageId: string | null
  readonly status: CanvasCardStatus
}

export interface SingleCardItem extends CardItemBase {
  readonly kind: 'reference'
  readonly id: string
  readonly reference: ProjectCanvasReference
  readonly asset: ProjectCanvasAsset
}

export interface StackCardItem extends CardItemBase {
  readonly kind: 'stack'
  readonly id: string
  readonly stack: ProjectCanvasStack
  readonly primaryRef: ProjectCanvasReference
  readonly primaryAsset: ProjectCanvasAsset
  readonly members: readonly { readonly reference: ProjectCanvasReference; readonly asset: ProjectCanvasAsset }[]
}

export type StageCardItem = SingleCardItem | StackCardItem

export interface CanvasBuckets {
  readonly stacksByBucket: ReadonlyMap<string, readonly ProjectCanvasStack[]>
  readonly refsByBucket: ReadonlyMap<string, readonly ProjectCanvasReference[]>
}

export function bucketKey(branchId: string, stageId: string | null): string {
  return branchId + '\0' + (stageId ?? '')
}

export function indexCanvasBuckets(document: ProjectCanvasDocument): CanvasBuckets {
  const stageBranches = new Map(document.stages.map(stage => [stage.id, stage.branchId]))
  const stacksByBucket = new Map<string, ProjectCanvasStack[]>()
  const stackedRefIds = new Set<string>()
  for (const stack of document.stacks ?? []) {
    for (const refId of stack.memberRefIds) stackedRefIds.add(refId)
    const key = bucketKey(stack.branchId, stack.stageId)
    const list = stacksByBucket.get(key)
    if (list) list.push(stack)
    else stacksByBucket.set(key, [stack])
  }

  const refsByBucket = new Map<string, ProjectCanvasReference[]>()
  for (const ref of document.references) {
    if (!ref.visible || !ref.current || stackedRefIds.has(ref.id)) continue
    const branchId = ref.stageId === null ? ref.branchId : stageBranches.get(ref.stageId)
    if (!branchId) continue
    const key = bucketKey(branchId, ref.stageId)
    const list = refsByBucket.get(key)
    if (list) list.push(ref)
    else refsByBucket.set(key, [ref])
  }

  return { stacksByBucket, refsByBucket }
}

export function itemStatus(item: { status?: CanvasCardStatus }): CanvasCardStatus {
  return item.status ?? 'active'
}

export function sortStageItems<T extends CardItemBase>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const aCancelled = a.status === 'cancelled' ? 1 : 0
    const bCancelled = b.status === 'cancelled' ? 1 : 0
    return aCancelled - bCancelled
  })
}

export function stageGridDimensions(
  itemCount: number,
  hasOverflowFooter = false,
  cardSize: CanvasCardSize = 'md',
): { columns: number; width: number; height: number } {
  const preset = CARD_SIZE_PRESETS[cardSize]
  const columns = itemCount >= 9 ? 3 : 2
  const rows = Math.max(1, Math.ceil(itemCount / columns))
  const width = stagePaddingX * 2 + columns * preset.width + (columns - 1) * cardGapX
  const footerExtra = hasOverflowFooter ? 34 : 0
  const height = stageContentTop + rows * preset.height + (rows - 1) * cardGapY + stagePaddingBottom + footerExtra
  return { columns, width, height: Math.max(240, height) }
}

export function stageGridPosition(
  index: number,
  columns: number,
  topOffset = stageContentTop,
  cardSize: CanvasCardSize = 'md',
): { x: number; y: number } {
  const preset = CARD_SIZE_PRESETS[cardSize]
  const col = index % columns
  const row = Math.floor(index / columns)
  return {
    x: stagePaddingX + col * (preset.width + cardGapX),
    y: topOffset + row * (preset.height + cardGapY),
  }
}

export function stageItemsFor(
  document: ProjectCanvasDocument,
  branchId: string,
  stageId: string | null,
  assets: ReadonlyMap<string, ProjectCanvasAsset>,
  references: ReadonlyMap<string, ProjectCanvasReference>,
  showCancelled: boolean,
  buckets?: CanvasBuckets,
): StageCardItem[] {
  const resolved = buckets ?? indexCanvasBuckets(document)
  const key = bucketKey(branchId, stageId)
  const stacks = resolved.stacksByBucket.get(key) ?? []
  const refs = resolved.refsByBucket.get(key) ?? []

  const items: StageCardItem[] = []
  for (const stack of stacks) {
    const status = itemStatus(stack)
    if (!showCancelled && status === 'cancelled') continue
    const primaryRef = references.get(stack.primaryRefId)
    const primaryAsset = primaryRef ? assets.get(primaryRef.assetId) : undefined
    if (!primaryRef || !primaryAsset) continue
    const members = stack.memberRefIds.flatMap(refId => {
      const ref = references.get(refId)
      const asset = ref ? assets.get(ref.assetId) : undefined
      return ref && asset ? [{ reference: ref, asset }] : []
    })
    items.push({
      kind: 'stack',
      id: 'stack:' + stack.id,
      branchId,
      stageId,
      status,
      stack,
      primaryRef,
      primaryAsset,
      members,
    })
  }

  for (const ref of refs) {
    const status = itemStatus(ref)
    if (!showCancelled && status === 'cancelled') continue
    const asset = assets.get(ref.assetId)
    if (!asset) continue
    items.push({
      kind: 'reference',
      id: 'reference:' + ref.id,
      branchId,
      stageId,
      status,
      reference: ref,
      asset,
    })
  }

  return sortStageItems(items)
}
