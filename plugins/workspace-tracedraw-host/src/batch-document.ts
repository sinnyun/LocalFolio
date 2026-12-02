import { createHash } from 'node:crypto'
import { setImmediate } from 'node:timers/promises'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { FolioError, type TaskRunHelpers } from '@folio/base-contract'
import { z } from 'zod'
import { getBatchFrame, planBatchLayout } from './batch-layout.js'
import { applyValuesToClonedGroup, findStyleGroup, makeUid, type TdrawDocument, type TdrawShape } from './style-library.js'

export const batchLayoutSchema = z.object({
  columns: z.number().int().min(1).max(5000),
  gapX: z.number().min(0).max(10000),
  gapY: z.number().min(0).max(10000),
  margin: z.number().min(0).max(10000),
})

export const batchInputSchema = z.object({
  styleId: z.string().min(1),
  layout: batchLayoutSchema,
  revision: z.string().length(64),
  records: z.array(z.object({
    rowNumber: z.number().int().min(1).max(5000),
    values: z.record(z.string(), z.string().nullable()),
  })).min(1).max(5000),
})

type BatchTemplate = NonNullable<Awaited<ReturnType<typeof findStyleGroup>>>
type BatchInput = z.infer<typeof batchInputSchema>
export interface BatchSnapshot {
  template: BatchTemplate
  input: BatchInput
}

const compress = promisify(gzip)

export async function loadBatchTemplate(path: string, styleId: string) {
  const template = await findStyleGroup(path, styleId)
  if (!template) throw new FolioError('style_not_found', '样式库中未找到所选样式组。', 404)
  const revision = createHash('sha256').update(JSON.stringify(template.doc)).digest('hex')
  return { template, revision, frame: getBatchFrame(template.group) }
}

export function assertBatchRevision(expected: string, actual: string): void {
  if (expected !== actual) throw new FolioError('batch_template_changed', '样式库已变更，请重新预览后生成。', 409)
}

export async function buildBatchDocument({ template, input }: BatchSnapshot, helpers?: TaskRunHelpers) {
  const frame = getBatchFrame(template.group)
  const layout = planBatchLayout(frame, input.layout, input.records.length)
  let next = Math.max(template.doc.ids?.next ?? 1, (template.page.id ?? 0) + 1, (template.layer.id ?? 0) + 1)
  function reidentify(shape: TdrawShape): TdrawShape {
    return {
      ...shape,
      id: next++,
      ...(shape.uid === undefined ? {} : { uid: makeUid() }),
      kind: shape.kind?.children
        ? { ...shape.kind, children: shape.kind.children.map(reidentify) }
        : shape.kind,
    }
  }

  const groups: TdrawShape[] = []
  const total = input.records.length
  for (let index = 0; index < total; index++) {
    if (index % 16 === 0) {
      await setImmediate()
      await helpers?.waitIfPaused()
      helpers?.throwIfAborted()
      helpers?.reportProgress({ current: index, total, message: '正在生成组对象' })
    }
    const position = layout.positions[index]
    const group = reidentify(structuredClone(template.group))
    const transform = group.transform?.length === 6 ? group.transform : [1, 0, 0, 1, 0, 0]
    transform[4] += position.x - frame.x
    transform[5] += position.y - frame.y
    group.transform = transform
    const record = input.records[index]
    group.name = `${input.styleId} · 行 ${record.rowNumber}`
    applyValuesToClonedGroup(group, record.values)
    groups.push(group)
  }

  await helpers?.waitIfPaused()
  helpers?.throwIfAborted()
  helpers?.reportProgress({ current: total, total, message: '正在写入单页图稿' })
  const document: TdrawDocument = {
    ...template.doc,
    title: 'LocalFolio 批量拼版',
    ids: { ...template.doc.ids, next },
    pages: [{
      ...template.page,
      size: { width: layout.width, height: layout.height },
      guides: [],
      layers: [{ ...template.layer, visible: true, locked: false, shapes: groups }],
    }],
  }
  return { buffer: await compress(JSON.stringify(document)), layout }
}

