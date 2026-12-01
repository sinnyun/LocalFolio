import { afterEach, describe, expect, it } from 'vitest'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import zlib from 'node:zlib'
import {
  buildInPlaceTextUpdateScript,
  buildLosslessTemplateDocument,
  compileStyleGroupToScript,
  ensureDefaultStyleLibrary,
  findStyleGroup,
  getStyleAnchor,
  listStyleGroups,
  readTdrawDocument,
  STYLE_PREFIX_MATERIAL,
  STYLE_PREFIX_TEXT,
} from '../style-library.js'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(r => fsp.rm(r, { recursive: true, force: true })))
})

describe('TraceDraw .tdraw style library & lossless clone engine', () => {
  it('discovers dynamic categories, $variables, legacy LF_* placeholders, and static elements', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'lf-td-styles-'))
    roots.push(dir)
    const libPath = path.join(dir, 'style-library.tdraw')

    await ensureDefaultStyleLibrary(libPath)
    const doc = await readTdrawDocument(libPath)
    expect(doc.format_version).toBe(2)

    // Append a custom category group TPL_工作证_访客横版 with right-aligned $姓名, $部门, and a static image
    const basePage = JSON.parse(JSON.stringify(doc.pages![0]!))
    basePage.layers[0].shapes.push({
      id: 900,
      name: 'TPL_工作证_访客横版',
      kind: {
        type: 'group',
        children: [
          {
            id: 901,
            name: '背景框',
            kind: { type: 'rect', rect: { x0: 0, y0: 0, x1: 90, y1: 54 }, radius: 3 },
            fill: { fill: 'none' },
            stroke: null,
            locked: false,
            visible: true,
          },
          {
            id: 902,
            name: 'Logo图片',
            kind: { type: 'image' },
            locked: false,
            visible: true,
          },
          {
            id: 903,
            name: '$姓名',
            kind: {
              type: 'text',
              align: 'right',
              para: { vertical_align: 'center' },
              origin: { x: 10, y: 20 },
              frame: { width: 60, height: 12 },
              spans: [{ text: '张三', font_family: 'Microsoft YaHei', size_pt: 16, bold: true, fill: null }],
            },
            fill: { fill: 'solid', model: 'rgb', r: 0.86, g: 0.15, b: 0.15 },
            locked: false,
            visible: true,
          },
          {
            id: 904,
            name: '$材质',
            kind: {
              type: 'text',
              align: 'left',
              para: { vertical_align: 'top' },
              origin: { x: 10, y: 40 },
              frame: null,
              spans: [{ text: 'PVC卡', font_family: 'Microsoft YaHei', size_pt: 10, bold: false, fill: null }],
            },
            fill: { fill: 'solid', model: 'rgb', r: 0, g: 0, b: 0 },
            locked: false,
            visible: true,
          },
        ],
      },
      locked: false,
      visible: true,
    })
    doc.pages!.push(basePage)
    await fsp.writeFile(libPath, zlib.gzipSync(Buffer.from(JSON.stringify(doc), 'utf8')))

    const all = await listStyleGroups(libPath)
    expect(all.length).toBe(6)
    const badge = all.find(g => g.id === 'TPL_工作证_访客横版')!
    expect(badge.categoryId).toBe('工作证')
    expect(badge.categoryLabel).toBe('工作证')
    expect(badge.label).toBe('访客横版')
    expect(badge.staticSummary).toMatchObject({ rects: 1, images: 1 })
    expect(badge.variables).toEqual([
      expect.objectContaining({ key: '$姓名', label: '姓名', catalogCategory: null, align: 'right', verticalAlign: 'center' }),
      expect.objectContaining({ key: '$材质', label: '材质', catalogCategory: 'material' }),
    ])

    const materials = await listStyleGroups(libPath, STYLE_PREFIX_MATERIAL)
    expect(materials.map(s => s.id)).toEqual(['TPL_MATERIAL_经典蓝', 'TPL_MATERIAL_醒目红'])
    expect(materials[0]?.variables.map(v => v.key)).toEqual(['$序号', '$标题', '$项目名称', '$规格'])

    const texts = await listStyleGroups(libPath, STYLE_PREFIX_TEXT)
    expect(texts.map(s => s.id)).toEqual(['TPL_TEXT_标准黑体', 'TPL_TEXT_醒目红标', 'TPL_TEXT_标注蓝字'])
  })

  it('losslessly clones alignment, images, and omits hidden variables, and builds in-place update scripts', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'lf-td-lossless-'))
    roots.push(dir)
    const libPath = path.join(dir, 'style-library.tdraw')
    await ensureDefaultStyleLibrary(libPath)

    const doc = await readTdrawDocument(libPath)
    const redGroup = doc.pages![0]!.layers![0]!.shapes!.find(s => s.name === 'TPL_MATERIAL_醒目红')!
    const titleNode = redGroup.kind!.children!.find(c => c.name === '$标题')!
    ;(titleNode.kind as { align?: string }).align = 'right'
    titleNode.kind!.para!.vertical_align = 'center'
    redGroup.kind!.children!.push({
      id: 888,
      name: '自定义小元素',
      kind: { type: 'ellipse', rect: { x0: 10, y0: 10, x1: 20, y1: 20 } },
      fill: { fill: 'none' },
      stroke: null,
      locked: false,
      visible: true,
    })
    await fsp.writeFile(libPath, zlib.gzipSync(Buffer.from(JSON.stringify(doc), 'utf8')))

    const { buffer } = await buildLosslessTemplateDocument(libPath, 'TPL_MATERIAL_醒目红', {
      values: { $序号: '08', $标题: '右对齐居中标题', $项目名称: null, $规格: '雪弗板 | UV' },
      targetGroupName: 'LF_MATERIAL_FRAME',
    })
    const cloned = JSON.parse(zlib.gunzipSync(buffer).toString('utf8'))
    const clonedGroup = cloned.pages[0].layers[0].shapes[0]
    expect(clonedGroup.name).toBe('LF_MATERIAL_FRAME')
    const children = clonedGroup.kind.children as Array<{ name?: string; kind?: { align?: string; para?: { vertical_align?: string }; spans?: Array<{ text: string }> } }>
    expect(children.some(c => c.name === '$项目名称')).toBe(false)
    expect(children.some(c => c.name === '自定义小元素')).toBe(true)
    const clonedTitle = children.find(c => c.name === '$标题')!
    expect(clonedTitle.kind?.align).toBe('right')
    expect(clonedTitle.kind?.para?.vertical_align).toBe('center')
    expect(clonedTitle.kind?.spans?.[0]?.text).toBe('右对齐居中标题')

    // In-place script updates nested group text without touching structure
    const targetTitle = { Name: '$标题', Type: 'Text', Text: 'old' }
    const targetGroup = {
      Name: 'LF_MATERIAL_FRAME',
      Type: 'Group',
      Children: [targetTitle],
    }
    const script = buildInPlaceTextUpdateScript('LF_MATERIAL_FRAME', { $标题: '原地改字' })
    vm.runInNewContext(script, {
      ActiveDocument: {},
      ActivePage: { Shapes: { All: [targetGroup] } },
      print() {},
    })
    expect(targetTitle.Text).toBe('原地改字')

    // Legacy compileStyleGroupToScript still works for append quick-text
    const textHit = await findStyleGroup(libPath, 'TPL_TEXT_醒目红标')
    const anchor = getStyleAnchor(textHit!.group)
    const shapes: Array<Record<string, unknown>> = []
    const make = (kind: string, args: unknown[]) => {
      const shape: Record<string, unknown> = {
        kind,
        args,
        Name: '',
        Bold: false,
        Italic: false,
        Fill: { ApplyNoFill() {}, ApplyUniformFill() {} },
        Outline: { SetNoOutline() {}, SetProperties() {} },
        CreateSelection() {},
        AddToSelection() {},
      }
      shapes.push(shape)
      return shape
    }
    vm.runInNewContext(
      compileStyleGroupToScript(textHit!.group, {
        replacements: { $文本: '追加文本' },
        targetGroupName: 'LF_QUICK_TEXT_1',
        offset: { x: 120 - anchor.x, y: 90 - anchor.y },
      }),
      {
        ActiveDocument: {},
        ActivePage: { Shapes: { All: [] } },
        ActiveLayer: {
          CreateRectangle: (...a: unknown[]) => make('rect', a),
          CreateEllipse: (...a: unknown[]) => make('ellipse', a),
          CreateArtisticText: (...a: unknown[]) => make('text', a),
          CreateParagraphText: (...a: unknown[]) => make('paragraph', a),
        },
        ActiveSelection: { Group: () => make('group', []) },
        Color: { RGB: () => ({}) },
        print() {},
      },
    )
    expect((shapes.find(s => s.Name === '$文本')?.args as unknown[])[2]).toBe('追加文本')
  })
})
