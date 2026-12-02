import { describe, expect, it } from 'vitest'
import { gunzipSync } from 'node:zlib'
import { buildBatchDocument, type BatchSnapshot } from '../batch-document.js'
import { getBatchFrame, planBatchLayout } from '../batch-layout.js'
import type { TdrawDocument, TdrawShape } from '../style-library.js'

const group: TdrawShape = {
  name: 'TPL_桌牌_横版',
  id: 3,
  uid: '0123456789abcdef0123456789abcdef',
  transform: [1, 0, 0, 1, 8, 3],
  kind: {
    type: 'group',
    children: [
      { id: 4, name: 'LF_BATCH_FRAME', kind: { type: 'rect', rect: { x0: -5, y0: 4, x1: 85, y1: 54 } } },
      { id: 5, name: '$姓名', kind: { type: 'text', align: 'right', spans: [{ text: '样例' }] } },
      { id: 6, name: 'Logo', kind: { type: 'image' }, opacity: 0.6 },
    ],
  },
}

describe('TraceDraw 单页拼版', () => {
  it('按组框边缘计算横纵间隙和整个单页尺寸', () => {
    const frame = getBatchFrame(group)
    expect(frame).toEqual({ x: 3, y: 7, width: 90, height: 50 })
    expect(planBatchLayout(frame, { columns: 2, gapX: 3, gapY: 7, margin: 10 }, 3)).toEqual({
      width: 203, height: 127, frameWidth: 90, frameHeight: 50,
      positions: [{ x: 10, y: 10 }, { x: 103, y: 10 }, { x: 10, y: 67 }],
    })
  })

  it('将组对象全部写入同一页，保留静态图层和长文本，且对象 ID 唯一', async () => {
    const layer = { id: 2, shapes: [group] }
    const page = { id: 1, size: { width: 100, height: 80 }, layers: [layer] }
    const snapshot: BatchSnapshot = {
      template: { doc: { ids: { next: 10 }, pages: [page], blobs: [{ id: 'logo' }] }, group, page, layer, pageSizeMm: page.size },
      input: {
        styleId: group.name!,
        revision: 'a'.repeat(64),
        layout: { columns: 2, gapX: 3, gapY: 7, margin: 10 },
        records: [
          { rowNumber: 1, values: { $姓名: '很长的姓名'.repeat(30) } },
          { rowNumber: 3, values: { $姓名: '孙二' } },
          { rowNumber: 4, values: { $姓名: null } },
        ],
      },
    }
    const { buffer } = await buildBatchDocument(snapshot)
    const doc = JSON.parse(gunzipSync(buffer).toString('utf8')) as TdrawDocument
    expect(doc.pages).toHaveLength(1)
    expect(doc.pages?.[0].size).toEqual({ width: 203, height: 127 })
    expect(doc.blobs).toEqual([{ id: 'logo' }])
    const groups = doc.pages![0].layers![0].shapes!
    expect(groups.map(getBatchFrame)).toEqual([
      { x: 10, y: 10, width: 90, height: 50 },
      { x: 103, y: 10, width: 90, height: 50 },
      { x: 10, y: 67, width: 90, height: 50 },
    ])
    expect(groups[0].kind?.children?.[1].kind).toMatchObject({ align: 'right', spans: [{ text: snapshot.input.records[0].values.$姓名 }] })
    expect(groups[1].name).toBe('TPL_桌牌_横版 · 行 3')
    expect(groups[2].kind?.children?.map(child => child.name)).toEqual(['LF_BATCH_FRAME', 'Logo'])
    const uids = groups.map(shape => shape.uid)
    for (const uid of uids) expect(uid).toMatch(/^[0-9a-f]{32}$/)
    expect(new Set(uids).size).toBe(3)
    expect(uids).not.toContain(group.uid)
    const ids = groups.flatMap(shape => [shape.id, ...shape.kind!.children!.map(child => child.id)])
    expect(new Set(ids).size).toBe(ids.length)
    expect(doc.ids?.next).toBeGreaterThan(Math.max(...ids as number[]))
  })
})
