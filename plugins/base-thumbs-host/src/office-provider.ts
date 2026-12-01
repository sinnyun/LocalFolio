import fsp from 'node:fs/promises'
import type { ThumbGeneratorProvider, ThumbGenerateRequest } from '@folio/base-contract'

export interface DshOfficeKitImageResult {
  readonly images?: readonly (Uint8Array | Buffer)[]
}

export interface DshOfficeKitLike {
  renderImages(
    request: {
      readonly extension: string
      readonly source: () => Promise<Uint8Array | Buffer>
      readonly pages?: readonly number[]
      readonly dpi?: number
      readonly maxImages: number
      readonly maxPixels: number
      readonly maxDimension: number
      readonly maxBytes: number
    },
    signal?: AbortSignal,
  ): Promise<DshOfficeKitImageResult>
}

export const OFFICE_DOC_EXTS = [
  '.docx',
  '.doc',
  '.xlsx',
  '.xls',
  '.pptx',
  '.ppt',
  '.odt',
  '.ods',
  '.odp',
] as const

const MAX_OFFICE_SOURCE_BYTES = 64 * 1024 * 1024

export function createOfficeKitThumbProvider(
  getOfficeKit?: () => DshOfficeKitLike | null | undefined,
): ThumbGeneratorProvider {
  return {
    id: 'dsh-office-kit',
    title: 'DSH OfficeKit 首页缩略图',
    extensions: OFFICE_DOC_EXTS,
    priority: 25,
    queueType: 'heavy',
    canHandle(req: ThumbGenerateRequest) {
      return Boolean(getOfficeKit?.()) && (req.fileSize ?? 0) <= MAX_OFFICE_SOURCE_BYTES
    },
    async generate(req: ThumbGenerateRequest) {
      const kit = getOfficeKit?.()
      if (!kit) return null
      try {
        const res = await kit.renderImages(
          {
            extension: req.ext.replace(/^\./, ''),
            source: () => fsp.readFile(req.filePath),
            pages: [1],
            dpi: 96,
            maxImages: 1,
            maxDimension: req.maxDim,
            maxPixels: req.maxDim * req.maxDim,
            maxBytes: 4 * 1024 * 1024,
          },
          req.signal,
        )
        const first = res?.images?.[0]
        if (!first || first.length === 0) return null
        return {
          buffer: Buffer.isBuffer(first) ? first : Buffer.from(first),
          mime: 'image/png',
        }
      } catch (err) {
        if (req.signal?.aborted) throw err
        return null
      }
    },
  }
}
