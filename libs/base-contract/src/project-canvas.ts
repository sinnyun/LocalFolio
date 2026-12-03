import { z } from 'zod'

export const PROJECT_CANVAS_STAGES = [
  '确定主背景',
  '设计阶段 1',
  '设计阶段 2',
  '定稿文件',
  '制作文件',
  '下单文件',
] as const

export const PROJECT_CANVAS_CATEGORIES = ['参考图', '原始资料', '修改后资料', '未分类'] as const
export const PROJECT_CANVAS_UNCATEGORIZED = '未分类'

export const PROJECT_CANVAS_SOURCE_EXTENSIONS = new Set([
  'psd', 'psb', 'ai', 'cdr', 'indd', 'fig', 'sketch', 'xd', 'eps',
  'tif', 'tiff', 'aep', 'prproj', 'c4d', 'blend',
])

export function inferProjectCanvasFileRole(relPath: string): 'source' | 'review' {
  const name = relPath.split('/').at(-1) ?? relPath
  const dot = name.lastIndexOf('.')
  if (dot < 0) return 'review'
  const ext = name.slice(dot + 1).toLowerCase()
  return PROJECT_CANVAS_SOURCE_EXTENSIONS.has(ext) ? 'source' : 'review'
}

const IdSchema = z.string().min(1).max(100)
const NameSchema = z.string().trim().min(1).max(160)
const OptionalTitleSchema = z.string().trim().max(160)
const NoteSchema = z.string().max(4000)
const KindSchema = z.enum(['file', 'folder'])
const StageStatusSchema = z.enum(['pending', 'active', 'done'])

export const ProjectCanvasCardStatusSchema = z.enum(['active', 'approved', 'ordered', 'cancelled'])
export type ProjectCanvasCardStatus = z.infer<typeof ProjectCanvasCardStatusSchema>

export const ProjectCanvasFileRoleSchema = z.enum(['source', 'review'])
export type ProjectCanvasFileRole = z.infer<typeof ProjectCanvasFileRoleSchema>

export const ProjectCanvasStackKindSchema = z.enum(['design', 'review-bundle'])
export type ProjectCanvasStackKind = z.infer<typeof ProjectCanvasStackKindSchema>

export const ProjectCanvasRelativePathSchema = z.string().min(1).max(32_767).refine(
  value => {
    if (/[\\:\x00-\x1f]/.test(value)) return false
    const parts = value.split('/')
    return parts[0]?.toLowerCase() !== '.folio-meta'
      && parts.every(part => part !== '' && part !== '.' && part !== '..')
  },
  { message: '必须是项目内的相对路径' },
)

const BranchSchema = z.object({
  id: IdSchema,
  name: NameSchema,
  sourceStageId: IdSchema.nullable(),
  archived: z.boolean(),
})
export type ProjectCanvasBranch = z.infer<typeof BranchSchema>

const StageSchema = z.object({
  id: IdSchema,
  branchId: IdSchema,
  name: NameSchema,
  status: StageStatusSchema,
  note: NoteSchema,
})
export type ProjectCanvasStage = z.infer<typeof StageSchema>

const AssetSchema = z.object({
  id: IdSchema,
  relPath: ProjectCanvasRelativePathSchema,
  kind: KindSchema,
  category: NameSchema,
})
export type ProjectCanvasAsset = z.infer<typeof AssetSchema>

const ReferenceSchema = z.object({
  id: IdSchema,
  assetId: IdSchema,
  stageId: IdSchema.nullable(),
  branchId: IdSchema.optional(),
  current: z.boolean(),
  visible: z.boolean(),
  status: ProjectCanvasCardStatusSchema.optional(),
  role: ProjectCanvasFileRoleSchema.optional(),
  syncedMtimeMs: z.number().nonnegative().optional(),
})
export type ProjectCanvasReference = z.infer<typeof ReferenceSchema>

const StackSchema = z.object({
  id: IdSchema,
  kind: ProjectCanvasStackKindSchema,
  branchId: IdSchema,
  stageId: IdSchema.nullable(),
  title: NameSchema.optional(),
  primaryRefId: IdSchema,
  memberRefIds: z.array(IdSchema).min(2),
  status: ProjectCanvasCardStatusSchema.optional(),
  acknowledgedAt: z.number().int().nonnegative().optional(),
})
export type ProjectCanvasStack = z.infer<typeof StackSchema>

const RelationEndpointSchema = z.object({
  kind: z.enum(['asset', 'stack']),
  id: IdSchema,
})
export type ProjectCanvasRelationEndpoint = z.infer<typeof RelationEndpointSchema>

const RelationLinkSchema = z.object({
  id: IdSchema,
  branchId: IdSchema,
  targetBranchId: IdSchema.optional(),
  source: RelationEndpointSchema,
  target: RelationEndpointSchema,
  label: z.string().trim().max(120).optional(),
})
export type ProjectCanvasRelationLink = z.infer<typeof RelationLinkSchema>

const EventSchema = z.object({
  type: z.enum(['move', 'remove', 'undo']),
  timestamp: z.number().int().nonnegative(),
  assetId: IdSchema,
  fromStageId: IdSchema.nullable(),
  toStageId: IdSchema.nullable(),
})
export type ProjectCanvasEvent = z.infer<typeof EventSchema>

const MoveChangeSchema = z.object({
  before: ReferenceSchema.nullable(),
  after: ReferenceSchema,
})

const CanvasPositionSchema = z.object({
  x: z.number().min(-1_000_000).max(1_000_000),
  y: z.number().min(-1_000_000).max(1_000_000),
})
const CanvasSizeSchema = z.object({
  width: z.number().min(320).max(50_000),
  height: z.number().min(150).max(50_000),
})
const CanvasNodeLayoutSchema = z.object({
  position: CanvasPositionSchema,
  size: CanvasSizeSchema.optional(),
})
export type ProjectCanvasNodeLayout = z.infer<typeof CanvasNodeLayoutSchema>

const LastMoveSchema = z.object({
  changes: z.array(MoveChangeSchema).min(1),
  events: z.array(EventSchema).min(1),
  previousLayout: z.record(IdSchema, CanvasNodeLayoutSchema.nullable()).optional(),
})

const LinkSchema = z.object({
  id: IdSchema,
  source: IdSchema,
  target: IdSchema,
  label: z.string().trim().max(120).optional(),
})
const FileLinkSchema = LinkSchema.extend({ branchId: IdSchema, kind: z.enum(['tree', 'related']) })
export type ProjectCanvasFileLink = z.infer<typeof FileLinkSchema>
export type ProjectCanvasStageLink = z.infer<typeof LinkSchema>

export const ProjectCanvasDocumentSchema = z.object({
  version: z.literal(1),
  revision: z.number().int().nonnegative(),
  activeBranchId: IdSchema,
  branches: z.array(BranchSchema).min(1),
  stages: z.array(StageSchema).min(1),
  assets: z.array(AssetSchema),
  references: z.array(ReferenceSchema),
  stacks: z.array(StackSchema).optional(),
  stageLinks: z.array(LinkSchema).optional(),
  fileLinks: z.array(FileLinkSchema).optional(),
  links: z.array(RelationLinkSchema).optional(),
  layout: z.record(z.string().regex(/^(stage|branch|reference):[\s\S]{1,100}$/), CanvasNodeLayoutSchema).optional(),
  history: z.array(EventSchema),
  lastMove: LastMoveSchema.optional(),
})
export type ProjectCanvasDocument = z.infer<typeof ProjectCanvasDocumentSchema>

export function initialStageLinks(stages: readonly ProjectCanvasStage[]): ProjectCanvasStageLink[] {
  const previous = new Map<string, string>()
  const links: ProjectCanvasStageLink[] = []
  for (const stage of stages) {
    const source = previous.get(stage.branchId)
    if (source) links.push({ id: 'initial:' + links.length, source, target: stage.id })
    previous.set(stage.branchId, stage.id)
  }
  return links
}

export interface ProjectCanvasFile {
  readonly relPath: string
  readonly kind?: 'file' | 'folder'
  readonly size?: number
  readonly mtimeMs?: number
  readonly fingerprint?: string
  readonly thumbKey?: string
  readonly thumbnailUrl?: string
}

export type ProjectCanvasFreshnessReason = 'needs-review-export' | 'upstream-updated' | 'needs-bundle-rebuild'

export interface ProjectCanvasFreshness {
  readonly reason: ProjectCanvasFreshnessReason
  readonly updatedAt: number
  readonly details?: readonly string[]
}

export interface ProjectCanvasView {
  readonly projectId: string
  readonly document: ProjectCanvasDocument
  readonly files: readonly ProjectCanvasFile[]
  readonly archived: boolean
  readonly freshness?: Readonly<Record<string, ProjectCanvasFreshness>>
}

export interface ProjectCanvasPatch {
  readonly projectId: string
  readonly document: ProjectCanvasDocument
  readonly archived: boolean
  readonly freshness?: Readonly<Record<string, ProjectCanvasFreshness>>
  readonly files?: readonly ProjectCanvasFile[]
}

export interface ProjectCanvasCheckChangesResult {
  readonly projectId: string
  readonly revision: number
  readonly updatedFiles: readonly ProjectCanvasFile[]
  readonly freshness?: Readonly<Record<string, ProjectCanvasFreshness>>
}

export const ProjectCanvasCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('selectBranch'), branchId: IdSchema }),
  z.object({ type: z.literal('addStage'), branchId: IdSchema, name: NameSchema, afterStageId: IdSchema.optional() }),
  z.object({
    type: z.literal('updateStage'),
    stageId: IdSchema,
    name: NameSchema.optional(),
    status: StageStatusSchema.optional(),
    note: NoteSchema.optional(),
  }),
  z.object({
    type: z.literal('moveStage'),
    stageId: IdSchema,
    direction: z.union([z.literal(-1), z.literal(1)]),
  }),
  z.object({
    type: z.literal('removeStage'),
    stageId: IdSchema,
  }),
  z.object({
    type: z.literal('fork'),
    sourceStageId: IdSchema,
    name: NameSchema,
    startStageName: NameSchema.optional(),
    templateStageId: IdSchema.optional(),
    copyRemaining: z.boolean().optional(),
  }),
  z.object({ type: z.literal('updateBranch'), branchId: IdSchema, name: NameSchema.optional(), archived: z.boolean().optional() }),
  z.object({
    type: z.literal('add'),
    stageId: IdSchema,
    relPath: ProjectCanvasRelativePathSchema,
    kind: KindSchema,
  }),
  z.object({ type: z.literal('move'), stageId: IdSchema, referenceIds: z.array(IdSchema).min(1).max(500) }),
  z.object({
    type: z.literal('dropFiles'),
    branchId: IdSchema,
    stageId: IdSchema.nullable(),
    parentAssetId: IdSchema.optional(),
    files: z.array(z.union([
      z.object({ referenceId: IdSchema, position: CanvasPositionSchema.optional() }),
      z.object({ relPath: ProjectCanvasRelativePathSchema, kind: KindSchema, position: CanvasPositionSchema.optional() }),
    ])).min(1).max(500),
  }),
  z.object({
    type: z.literal('layoutFiles'),
    files: z.array(z.object({ referenceId: IdSchema, position: CanvasPositionSchema })).min(1).max(500),
  }),
  z.object({
    type: z.literal('connect'),
    kind: z.enum(['stage', 'tree', 'related']),
    branchId: IdSchema.optional(),
    source: IdSchema,
    targets: z.array(IdSchema).min(1).max(500),
    label: z.string().trim().max(120).optional(),
    replaceId: IdSchema.optional(),
  }),
  z.object({ type: z.literal('disconnect'), kind: z.enum(['stage', 'tree', 'related']), id: IdSchema, branchId: IdSchema.optional() }),
  z.object({
    type: z.literal('placeNode'),
    node: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('stage'), id: IdSchema }),
      z.object({ kind: z.literal('branch'), id: IdSchema }),
      z.object({ kind: z.literal('reference'), id: IdSchema, stageId: IdSchema.optional() }),
    ]),
    position: CanvasPositionSchema,
    size: CanvasSizeSchema.optional(),
  }),
  z.object({ type: z.literal('visible'), referenceId: IdSchema, visible: z.boolean() }),
  z.object({ type: z.literal('visibleMany'), referenceIds: z.array(IdSchema).min(1).max(500), visible: z.boolean() }),
  z.object({ type: z.literal('setCurrent'), referenceId: IdSchema, current: z.boolean() }),
  z.object({ type: z.literal('remove'), referenceId: IdSchema }),
  z.object({ type: z.literal('relink'), assetId: IdSchema, relPath: ProjectCanvasRelativePathSchema }),
  z.object({
    type: z.literal('categorize'),
    relPath: ProjectCanvasRelativePathSchema,
    kind: KindSchema,
    category: NameSchema,
  }),
  z.object({
    type: z.literal('mergeStack'),
    branchId: IdSchema,
    stageId: IdSchema.nullable(),
    target: z.object({ kind: z.enum(['reference', 'stack']), id: IdSchema }),
    incoming: z.array(z.union([
      z.object({ referenceId: IdSchema }),
      z.object({ relPath: ProjectCanvasRelativePathSchema, kind: KindSchema }),
    ])).min(1).max(500),
    makePrimary: z.boolean().optional(),
    stackKind: ProjectCanvasStackKindSchema.optional(),
    title: NameSchema.optional(),
  }),
  z.object({
    type: z.literal('setStackPrimary'),
    stackId: IdSchema,
    referenceId: IdSchema,
  }),
  z.object({
    type: z.literal('updateStack'),
    stackId: IdSchema,
    title: OptionalTitleSchema.optional(),
    kind: ProjectCanvasStackKindSchema.optional(),
    status: ProjectCanvasCardStatusSchema.optional(),
    acknowledge: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('setReferenceRole'),
    referenceId: IdSchema,
    role: ProjectCanvasFileRoleSchema,
  }),
  z.object({
    type: z.literal('detachFromStack'),
    stackId: IdSchema,
    referenceId: IdSchema,
  }),
  z.object({
    type: z.literal('advanceStack'),
    stackId: IdSchema,
    targetBranchId: IdSchema,
    targetStageId: IdSchema.nullable(),
  }),
  z.object({
    type: z.literal('setCardStatus'),
    target: z.object({ kind: z.enum(['reference', 'stack']), id: IdSchema }),
    status: ProjectCanvasCardStatusSchema.optional(),
    acknowledge: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('linkNodes'),
    branchId: IdSchema,
    targetBranchId: IdSchema.optional(),
    source: RelationEndpointSchema,
    targets: z.array(RelationEndpointSchema).min(1).max(500),
    label: z.string().trim().max(120).optional(),
    replaceId: IdSchema.optional(),
  }),
  z.object({
    type: z.literal('unlinkNode'),
    branchId: IdSchema,
    id: IdSchema,
  }),
  z.object({ type: z.literal('undo') }),
])
export type ProjectCanvasCommand = z.infer<typeof ProjectCanvasCommandSchema>

const ProjectCanvasRootInputSchema = z.object({
  rootPath: z.string().min(1).max(32_767),
})
export const ProjectCanvasGetInputSchema = ProjectCanvasRootInputSchema.extend({
  refresh: z.boolean().optional(),
})
export const ProjectCanvasCheckChangesInputSchema = ProjectCanvasRootInputSchema
export const ProjectCanvasWatchInputSchema = z.object({
  rootPath: z.string().min(1).max(32_767).nullable(),
})
export const ProjectCanvasApplyInputSchema = ProjectCanvasRootInputSchema.extend({
  expectedRevision: z.number().int().nonnegative(),
  command: ProjectCanvasCommandSchema,
})

export const ProjectCanvasFileInputSchema = ProjectCanvasRootInputSchema.extend({
  relPath: ProjectCanvasRelativePathSchema,
  operation: z.enum(['preview', 'open', 'reveal', 'inspect']),
})
export type ProjectCanvasFileOperation = z.infer<typeof ProjectCanvasFileInputSchema>['operation']

export const ProjectCanvasCreateFileInputSchema = ProjectCanvasRootInputSchema.extend({
  expectedRevision: z.number().int().nonnegative(),
  relDir: z.string().max(32_767).default(''),
  fileName: z.string().trim().min(1).max(255),
  content: z.string().max(200_000).optional(),
  branchId: IdSchema,
  targetStageId: IdSchema.nullable(),
  source: z.object({ kind: z.enum(['reference', 'stack']), id: IdSchema }),
  mode: z.enum(['link', 'merge']).default('link'),
  linkLabel: z.string().trim().max(120).optional(),
})
export type ProjectCanvasCreateFileInput = z.infer<typeof ProjectCanvasCreateFileInputSchema>

export interface ProjectCanvasFilePreview {
  readonly category: string
  readonly mediaUrl: string | null
  readonly textPreview: string | null
  readonly thumbnailUrl: string | null
}
