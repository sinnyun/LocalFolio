import { z } from 'zod'

export type {
  BatchRelocateMatch,
  BatchRelocateResult,
  BoardDocument,
  BoardMeta,
  BoardSaveResult,
  CanvasCacheStats,
  CanvasDirEntry,
  CanvasDriveInfo,
  CanvasListDirResult,
  CanvasQuickFolder,
  CanvasRootsResult,
  LinkCheckEntry,
  LinkedImageInspectResult,
  MissingLinkQueryItem,
} from '@folio/base-contract/canvas'

export const BoardMetaSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  createdAt: z.number().finite(),
  updatedAt: z.number().finite(),
  imageCount: z.number().int().min(0).default(0),
  brokenCount: z.number().int().min(0).default(0),
})

export const BoardIndexStateSchema = z.object({
  version: z.literal(1),
  boards: z.array(BoardMetaSchema),
})
export type BoardIndexState = z.infer<typeof BoardIndexStateSchema>

export const BoardDocumentSchema = z.object({
  version: z.literal(1),
  id: z.string().min(1),
  snapshot: z.record(z.string(), z.unknown()),
  updatedAt: z.number().finite(),
})
