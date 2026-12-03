import type {
  ProjectCanvasCardStatus,
  ProjectCanvasDocument,
  ProjectCanvasFile,
  ProjectCanvasFreshnessReason,
  ProjectCanvasReference,
  ProjectCanvasStack,
  ProjectCanvasView,
} from '@folio/base-contract/project-canvas'

export const CARD_TRANSFER = 'application/x-localfolio-project-canvas'
const zhCollator = new Intl.Collator('zh-CN', { numeric: true })

export type CanvasDrag =
  | { readonly kind: 'references'; readonly ids: readonly string[] }
  | { readonly kind: 'file' | 'folder'; readonly relPath: string }

export function writeDrag(transfer: DataTransfer, card: CanvasDrag): void {
  transfer.effectAllowed = 'move'
  transfer.setData(CARD_TRANSFER, JSON.stringify(card))
}

export function readDrag(transfer: DataTransfer): CanvasDrag | null {
  try {
    const raw = JSON.parse(transfer.getData(CARD_TRANSFER)) as CanvasDrag
    if (raw.kind === 'references' && Array.isArray(raw.ids) && raw.ids.every(id => typeof id === 'string')) return raw
    if ((raw.kind === 'file' || raw.kind === 'folder') && typeof raw.relPath === 'string') return raw
  } catch {
    return null
  }
  return null
}

export function basename(relPath: string): string {
  return relPath.split('/').at(-1) || relPath
}

export function stageLabel(document: ProjectCanvasDocument, stageId: string | null): string {
  if (stageId === null) return '暂存区'
  const stage = document.stages.find(item => item.id === stageId)
  return stage ? [document.branches.find(item => item.id === stage.branchId)?.name, stage.name].filter(Boolean).join(' › ') : ''
}

export function branchReferences(document: ProjectCanvasDocument, branchId: string): readonly ProjectCanvasReference[] {
  const ids = new Set(document.stages.filter(stage => stage.branchId === branchId).map(stage => stage.id))
  return document.references.filter(item => item.stageId === null ? item.branchId === branchId : ids.has(item.stageId))
}

export function stackTitle(document: ProjectCanvasDocument, stack: ProjectCanvasStack): string {
  if (stack.title) return stack.title
  const primary = document.references.find(ref => ref.id === stack.primaryRefId)
  const asset = primary ? document.assets.find(item => item.id === primary.assetId) : undefined
  return asset ? basename(asset.relPath) : '文件集合'
}

export const CARD_STATUS_LABEL: Record<ProjectCanvasCardStatus, string> = {
  active: '进行中',
  approved: '已定稿',
  ordered: '已下单',
  cancelled: '已取消',
}

export const FRESHNESS_LABEL: Record<ProjectCanvasFreshnessReason, string> = {
  'needs-review-export': '待更新审阅',
  'upstream-updated': '上游已更新',
  'needs-bundle-rebuild': '需重新合集',
}

export interface BrowseEntry {
  readonly relPath: string
  readonly kind: 'file' | 'folder'
  readonly size?: number
  readonly mtimeMs?: number
  readonly thumbKey?: string
  readonly thumbnailUrl?: string
}

export function browseEntries(source: ProjectCanvasView | readonly ProjectCanvasFile[]): BrowseEntry[] {
  const files = Array.isArray(source) ? source : (source as ProjectCanvasView).files
  const entries = new Map<string, BrowseEntry>()
  for (const file of files) {
    const filePath = file.relPath.replaceAll('\\', '/')
    entries.set(filePath, { ...file, relPath: filePath, kind: file.kind ?? 'file' })
    let index = filePath.lastIndexOf('/')
    while (index > 0) {
      const parent = filePath.slice(0, index)
      if (entries.has(parent)) break
      entries.set(parent, { relPath: parent, kind: 'folder' })
      index = parent.lastIndexOf('/')
    }
  }
  return [...entries.values()].sort((a, b) =>
    (a.kind === b.kind ? 0 : a.kind === 'folder' ? -1 : 1)
    || zhCollator.compare(a.relPath, b.relPath))
}
