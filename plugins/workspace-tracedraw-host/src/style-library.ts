import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { FolioError } from '@folio/base-contract'
import type { MaterialFieldCategory } from '@folio/base-contract/materials'

export const STYLE_PREFIX_ALL = 'TPL_'
export const STYLE_PREFIX_MATERIAL = 'TPL_MATERIAL_'
export const STYLE_PREFIX_TEXT = 'TPL_TEXT_'

export interface TdrawColor {
  readonly fill?: string
  readonly model?: string
  readonly r?: number
  readonly g?: number
  readonly b?: number
  readonly c?: number
  readonly m?: number
  readonly y?: number
  readonly k?: number
  readonly gray?: number
}

export interface TdrawTextSpan {
  text?: string
  readonly font_family?: string
  readonly size_pt?: number
  readonly bold?: boolean
  readonly italic?: boolean
  readonly tracking_pct?: number
  readonly baseline_shift_pt?: number
  readonly offset_x_pct?: number
  readonly angle_deg?: number
  readonly underline?: boolean
  readonly strikethrough?: boolean
  readonly fill?: TdrawColor | null
  readonly features?: readonly unknown[]
}

export interface TdrawShape {
  readonly id?: number
  name?: string | null
  readonly uid?: string
  transform?: number[]
  readonly fill?: TdrawColor | null
  readonly stroke?: {
    readonly color?: TdrawColor | null
    readonly width?: number
  } | null
  readonly visible?: boolean
  readonly locked?: boolean
  readonly opacity?: number
  readonly shadow?: unknown
  readonly overprint_fill?: boolean
  readonly overprint_outline?: boolean
  readonly link?: unknown
  readonly data?: readonly unknown[]
  readonly effects?: readonly unknown[]
  readonly wrap_text?: boolean
  readonly kind?: {
    readonly type?: string
    readonly rect?: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }
    readonly radius?: number
    spans?: TdrawTextSpan[]
    readonly origin?: { readonly x: number; readonly y: number }
    readonly frame?: { readonly width: number; readonly height: number } | null
    readonly align?: string
    readonly para?: Record<string, unknown>
    readonly on_path?: unknown
    children?: TdrawShape[]
  }
}

export interface TdrawPage {
  readonly id?: number
  readonly name?: string
  readonly size?: { readonly width: number; readonly height: number }
  readonly guides?: readonly unknown[]
  readonly background?: unknown
  readonly layers?: readonly {
    readonly id?: number
    readonly name?: string
    readonly visible?: boolean
    readonly printable?: boolean
    readonly locked?: boolean
    readonly scope?: string
    shapes?: TdrawShape[]
  }[]
}

export interface TdrawDocument {
  title?: string
  readonly format_version?: number
  readonly ids?: { readonly next: number }
  readonly master?: readonly unknown[]
  readonly object_styles?: readonly unknown[]
  readonly defaults?: Record<string, unknown>
  readonly color_styles?: readonly unknown[]
  readonly symbols?: readonly unknown[]
  readonly metadata?: Record<string, unknown>
  readonly palette?: readonly unknown[]
  readonly blobs?: readonly unknown[]
  pages?: TdrawPage[]
}

export interface StyleVariableDef {
  readonly key: string
  readonly label: string
  readonly defaultValue: string
  readonly catalogCategory: MaterialFieldCategory | null
  readonly align: string
  readonly verticalAlign: string
  readonly fontFamily: string
  readonly sizePt: number
  readonly colorHex: string
}

export interface StyleStaticSummary {
  readonly rects: number
  readonly ellipses: number
  readonly images: number
  readonly curves: number
  readonly texts: number
  readonly others: number
}

export interface StyleGroupSummary {
  readonly id: string
  readonly category: 'material' | 'text' | 'other'
  readonly categoryId: string
  readonly categoryLabel: string
  readonly label: string
  readonly pageName: string
  readonly pageSizeMm: { readonly width: number; readonly height: number } | null
  readonly childCount: number
  readonly placeholders: readonly string[]
  readonly variables: readonly StyleVariableDef[]
  readonly staticSummary: StyleStaticSummary
  readonly previewColors: readonly string[]
  readonly sampleText: string
}

export interface CompileStyleOptions {
  readonly replacements: Readonly<Record<string, string | null | undefined>>
  readonly targetGroupName: string
  readonly replaceExisting?: boolean
  readonly offset?: { readonly x: number; readonly y: number }
}

export interface LosslessTemplateOptions {
  readonly values: Readonly<Record<string, string | null | undefined>>
  readonly targetGroupName: string
  readonly title?: string
  readonly offset?: { readonly x: number; readonly y: number }
}

const LEGACY_LF_LABELS: Readonly<Record<string, string>> = {
  LF_PAGE_NUMBER: '序号',
  LF_PAGE_TITLE: '标题',
  LF_PROJECT_NAME: '项目名称',
  LF_MATERIAL_SPEC: '规格',
  LF_FIELD_MATERIAL: '材质',
  LF_FIELD_CRAFT: '工艺',
  LF_FIELD_SIZE: '尺寸',
  LF_FIELD_QUANTITY: '数量',
  LF_FIELD_NOTE: '备注',
  LF_TEXT_CONTENT: '文本内容',
}

const LABEL_TO_CATALOG_CATEGORY: Readonly<Record<string, MaterialFieldCategory>> = {
  标题: 'title',
  物料标题: 'title',
  材质: 'material',
  工艺: 'craft',
  尺寸: 'size',
  数量: 'quantity',
  备注: 'note',
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)))
}

function colorToRgb(color: TdrawColor | null | undefined): [number, number, number] | null {
  if (!color || color.fill === 'none') return null
  if (typeof color.r === 'number' && typeof color.g === 'number' && typeof color.b === 'number') {
    return [clampByte(color.r * 255), clampByte(color.g * 255), clampByte(color.b * 255)]
  }
  if (
    typeof color.c === 'number' &&
    typeof color.m === 'number' &&
    typeof color.y === 'number' &&
    typeof color.k === 'number'
  ) {
    const r = 255 * (1 - color.c) * (1 - color.k)
    const g = 255 * (1 - color.m) * (1 - color.k)
    const b = 255 * (1 - color.y) * (1 - color.k)
    return [clampByte(r), clampByte(g), clampByte(b)]
  }
  if (typeof color.gray === 'number') {
    const v = clampByte(color.gray * 255)
    return [v, v, v]
  }
  return null
}

function rgbToHex(rgb: [number, number, number]): string {
  return '#' + rgb.map(n => n.toString(16).padStart(2, '0')).join('')
}

export function makeUid(): string {
  return crypto.randomUUID().replace(/-/g, '')
}

function rgbColorObj(r255: number, g255: number, b255: number): TdrawColor {
  return {
    fill: 'solid',
    model: 'rgb',
    r: Number((r255 / 255).toFixed(6)),
    g: Number((g255 / 255).toFixed(6)),
    b: Number((b255 / 255).toFixed(6)),
  }
}

function makeStroke(r255: number, g255: number, b255: number, width = 0.25) {
  return {
    color: {
      model: 'rgb',
      r: Number((r255 / 255).toFixed(6)),
      g: Number((g255 / 255).toFixed(6)),
      b: Number((b255 / 255).toFixed(6)),
    },
    width,
    cap: 'butt',
    join: 'miter',
    dash: [],
    scale_with_object: false,
    behind_fill: false,
    start_arrow: 'none',
    end_arrow: 'none',
    stretch: 1,
    nib_angle: 0,
    miter_limit: 45,
  }
}

const DEFAULT_PARA = {
  leading_pct: 100,
  leading_unit: 'percent_char_height',
  char_spacing_pct: 0,
  word_spacing_pct: 100,
  space_before: 0,
  space_after: 0,
  first_line_indent: 0,
  left_indent: 0,
  right_indent: 0,
  columns: 1,
  gutter: 5,
  bullets: false,
  bullet_char: '•',
  bullet_indent: 5,
  drop_cap_lines: 0,
  tabs: [],
  hyphenate: false,
  fit_to_frame: false,
  baseline_grid_mm: 0,
  vertical_align: 'top',
}

function shapeCommonFields() {
  return {
    visible: true,
    locked: false,
    opacity: 1,
    shadow: null,
    overprint_fill: false,
    overprint_outline: false,
    link: null,
    data: [],
    effects: [],
    wrap_text: false,
    uid: makeUid(),
  }
}

function makeRectShape(
  id: number,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: {
    fill?: TdrawColor
    stroke?: ReturnType<typeof makeStroke> | null
    radius?: number
  } = {},
): TdrawShape {
  return {
    id,
    name,
    kind: {
      type: 'rect',
      rect: { x0: x, y0: y, x1: x + w, y1: y + h },
      radius: opts.radius ?? 0,
    },
    transform: [1, 0, 0, 1, 0, 0],
    fill: opts.fill ?? { fill: 'none' },
    stroke: opts.stroke === undefined ? makeStroke(148, 163, 184, 0.25) : opts.stroke,
    ...shapeCommonFields(),
  }
}

function makeTextShape(
  id: number,
  name: string,
  x: number,
  y: number,
  text: string,
  opts: {
    font?: string
    sizePt?: number
    bold?: boolean
    italic?: boolean
    color?: [number, number, number]
    frame?: { width: number; height: number } | null
  } = {},
): TdrawShape {
  const [r, g, b] = opts.color ?? [15, 23, 42]
  return {
    id,
    name,
    kind: {
      type: 'text',
      spans: [
        {
          text,
          font_family: opts.font ?? 'Microsoft YaHei',
          size_pt: opts.sizePt ?? 12,
          bold: Boolean(opts.bold),
          italic: Boolean(opts.italic),
          tracking_pct: 0,
          baseline_shift_pt: 0,
          offset_x_pct: 0,
          angle_deg: 0,
          underline: false,
          strikethrough: false,
          fill: null,
          features: [],
        },
      ],
      origin: { x, y },
      frame: opts.frame ?? null,
      align: 'left',
      para: { ...DEFAULT_PARA },
      on_path: null,
    },
    transform: [1, 0, 0, 1, 0, 0],
    fill: rgbColorObj(r, g, b),
    stroke: null,
    ...shapeCommonFields(),
  }
}

function buildMaterialStyleGroup(
  baseId: number,
  name: string,
  palette: {
    frameStroke: [number, number, number]
    bandFill: [number, number, number]
    bandStroke: [number, number, number]
    numberColor: [number, number, number]
    titleColor: [number, number, number]
    projectColor: [number, number, number]
    specColor: [number, number, number]
  },
): TdrawShape {
  return {
    id: baseId,
    name,
    kind: {
      type: 'group',
      children: [
        makeRectShape(baseId + 1, 'LF_A3_FRAME', 0, 0, 420, 297, {
          fill: { fill: 'none' },
          stroke: makeStroke(...palette.frameStroke, 0.25),
        }),
        makeRectShape(baseId + 2, 'LF_MATERIAL_BAND', 5, 274, 410, 18, {
          fill: rgbColorObj(...palette.bandFill),
          stroke: makeStroke(...palette.bandStroke, 0.25),
        }),
        makeTextShape(baseId + 3, '$序号', 9, 281, '01', {
          sizePt: 12,
          bold: true,
          color: palette.numberColor,
        }),
        makeTextShape(baseId + 4, '$标题', 25, 279, '物料标题', {
          sizePt: 16,
          bold: true,
          color: palette.titleColor,
          frame: { width: 150, height: 11 },
        }),
        makeTextShape(baseId + 5, '$项目名称', 25, 276, '项目名称', {
          sizePt: 9,
          color: palette.projectColor,
        }),
        makeTextShape(baseId + 6, '$规格', 180, 276, '材质 | 工艺 | 尺寸 | 数量 | 备注', {
          sizePt: 11,
          color: palette.specColor,
          frame: { width: 230, height: 14 },
        }),
      ],
    },
    transform: [1, 0, 0, 1, 0, 0],
    fill: { fill: 'none' },
    stroke: null,
    ...shapeCommonFields(),
  }
}

function buildTextStyleGroup(
  baseId: number,
  name: string,
  opts: { sizePt: number; bold?: boolean; italic?: boolean; color: [number, number, number]; sample: string },
): TdrawShape {
  return {
    id: baseId,
    name,
    kind: {
      type: 'group',
      children: [
        makeTextShape(baseId + 1, '$文本', 20, 250, opts.sample, {
          sizePt: opts.sizePt,
          bold: opts.bold,
          italic: opts.italic,
          color: opts.color,
        }),
      ],
    },
    transform: [1, 0, 0, 1, 0, 0],
    fill: { fill: 'none' },
    stroke: null,
    ...shapeCommonFields(),
  }
}

export function createDefaultStyleLibraryDocument(): TdrawDocument {
  return {
    title: 'LocalFolio TraceDraw 样式库',
    format_version: 2,
    ids: { next: 100 },
    master: [],
    object_styles: [],
    defaults: {
      graphic: {
        fill: { fill: 'none' },
        stroke: {
          color: { model: 'cmyk', c: 0, m: 0, y: 0, k: 1 },
          width: 0.2,
          cap: 'butt',
          join: 'miter',
          dash: [],
          scale_with_object: false,
          behind_fill: false,
          start_arrow: 'none',
          end_arrow: 'none',
          stretch: 1,
          nib_angle: 0,
          miter_limit: 45,
        },
        follow: { fill: false, outline: true },
      },
      artistic_text: {
        fill: { fill: 'solid', model: 'cmyk', c: 0, m: 0, y: 0, k: 1 },
        stroke: null,
        follow: { fill: true, outline: false },
      },
      paragraph_text: {
        fill: { fill: 'solid', model: 'cmyk', c: 0, m: 0, y: 0, k: 1 },
        stroke: null,
        follow: { fill: true, outline: false },
      },
      paragraph: { ...DEFAULT_PARA },
    },
    color_styles: [],
    symbols: [],
    metadata: {
      language: '',
      author: '',
      subject: '',
      keywords: '',
      copyright: '',
      notes: '',
      rating: 0,
      resolution_dpi: 300,
      bleed: 0,
      rgb_profile: '',
      cmyk_profile: '',
      gray_profile: '',
      rendering_intent: '',
      primary_color_mode: 'Cmyk',
      grid: {
        spacing_x: 10,
        spacing_y: 10,
        display: 'lines',
        baseline_spacing: 4.938888888888888,
        baseline_start: 12.7,
        baseline_color: { model: 'rgb', r: 0.56078434, g: 0.78039217, b: 0.9411765 },
        pixel_color: { model: 'rgb', r: 0.8509804, g: 0.8509804, b: 0.8509804 },
        pixel_opacity: 1,
      },
      rulers: {
        origin_x: 0,
        origin_y: 0,
        tick_divisions: 10,
        scale_page: 1,
        scale_world: 1,
        scale_page_units: '',
        scale_world_units: '',
      },
      guides: {
        color: { model: 'rgb', r: 0, g: 0, b: 1 },
        preset_color: { model: 'rgb', r: 0, g: 0.6, b: 1 },
      },
      fill_open_curves: false,
      no_auto_inflate: false,
    },
    palette: [],
    blobs: [],
    pages: [
      {
        id: 1,
        name: '物料模板样式',
        size: { width: 420, height: 297 },
        guides: [],
        background: null,
        layers: [
          {
            id: 2,
            name: '图层 1',
            visible: true,
            printable: true,
            locked: false,
            scope: 'all',
            shapes: [
              buildMaterialStyleGroup(10, `${STYLE_PREFIX_MATERIAL}经典蓝`, {
                frameStroke: [148, 163, 184],
                bandFill: [238, 244, 253],
                bandStroke: [148, 163, 184],
                numberColor: [30, 64, 175],
                titleColor: [15, 23, 42],
                projectColor: [71, 85, 105],
                specColor: [15, 23, 42],
              }),
              buildMaterialStyleGroup(20, `${STYLE_PREFIX_MATERIAL}醒目红`, {
                frameStroke: [220, 38, 38],
                bandFill: [254, 242, 242],
                bandStroke: [248, 113, 113],
                numberColor: [185, 28, 28],
                titleColor: [220, 38, 38],
                projectColor: [127, 29, 29],
                specColor: [69, 10, 10],
              }),
            ],
          },
        ],
      },
      {
        id: 3,
        name: '文本标注样式',
        size: { width: 420, height: 297 },
        guides: [],
        background: null,
        layers: [
          {
            id: 4,
            name: '图层 1',
            visible: true,
            printable: true,
            locked: false,
            scope: 'all',
            shapes: [
              buildTextStyleGroup(30, `${STYLE_PREFIX_TEXT}标准黑体`, {
                sizePt: 14,
                bold: false,
                color: [15, 23, 42],
                sample: '标准黑体文本',
              }),
              buildTextStyleGroup(40, `${STYLE_PREFIX_TEXT}醒目红标`, {
                sizePt: 18,
                bold: true,
                color: [220, 38, 38],
                sample: '醒目红标文本',
              }),
              buildTextStyleGroup(50, `${STYLE_PREFIX_TEXT}标注蓝字`, {
                sizePt: 11,
                bold: false,
                color: [37, 99, 235],
                sample: '工艺标注蓝字',
              }),
            ],
          },
        ],
      },
    ],
  }
}

export async function ensureDefaultStyleLibrary(filePath: string): Promise<void> {
  try {
    const stat = await fsp.stat(filePath)
    if (stat.isFile() && stat.size > 0) {
      const doc = await readTdrawDocument(filePath)
      const firstShape = doc.pages?.[0]?.layers?.[0]?.shapes?.[0]
      if (typeof doc.format_version === 'number' && (!firstShape || typeof firstShape.locked === 'boolean')) {
        return
      }
    }
  } catch {
    // create or repair default file below
  }
  await writeDefaultStyleLibrary(filePath)
}

export async function writeDefaultStyleLibrary(filePath: string): Promise<void> {
  await fsp.mkdir(path.dirname(filePath), { recursive: true })
  const doc = createDefaultStyleLibraryDocument()
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(doc, null, 2), 'utf8'))
  await fsp.writeFile(filePath, gz)
}

export async function readTdrawDocument(filePath: string): Promise<TdrawDocument> {
  let raw: Buffer
  try {
    raw = await fsp.readFile(filePath)
  } catch (error) {
    throw new FolioError(
      'style_library_missing',
      `无法读取样式库文件：${filePath}（${error instanceof Error ? error.message : String(error)}）`,
      404,
    )
  }
  try {
    const text = raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8')
    const parsed = JSON.parse(text) as TdrawDocument
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.pages)) {
      throw new Error('缺少 pages 结构')
    }
    return parsed
  } catch (error) {
    throw new FolioError(
      'style_library_corrupt',
      `样式库文件解析失败（请确认是 TraceDraw 0.47+ 保存的 .tdraw 文件）：${error instanceof Error ? error.message : String(error)}`,
      422,
    )
  }
}

export function resolveVariableDef(shape: TdrawShape): StyleVariableDef | null {
  if (shape.kind?.type !== 'text') return null
  const name = typeof shape.name === 'string' ? shape.name.trim() : ''
  if (!name) return null

  let label = ''
  if (name.startsWith('$')) {
    label = name.slice(1).trim() || name
  } else if (name in LEGACY_LF_LABELS) {
    label = LEGACY_LF_LABELS[name]!
  } else {
    return null
  }

  const spans = shape.kind.spans ?? []
  const firstSpan = spans[0]
  const defaultValue = spans.map(s => s.text ?? '').join('')
  const rgb = colorToRgb(firstSpan?.fill) ?? colorToRgb(shape.fill) ?? [15, 23, 42]
  const verticalAlign =
    typeof shape.kind.para?.vertical_align === 'string' ? shape.kind.para.vertical_align : 'top'

  return {
    key: name,
    label,
    defaultValue,
    catalogCategory: LABEL_TO_CATALOG_CATEGORY[label] ?? null,
    align: shape.kind.align ?? 'left',
    verticalAlign,
    fontFamily: firstSpan?.font_family ?? 'Microsoft YaHei',
    sizePt: typeof firstSpan?.size_pt === 'number' ? firstSpan.size_pt : 12,
    colorHex: rgbToHex(rgb),
  }
}

export function classifyStyle(name: string): {
  category: StyleGroupSummary['category']
  categoryId: string
  categoryLabel: string
  label: string
} {
  if (name.startsWith(STYLE_PREFIX_MATERIAL)) {
    return {
      category: 'material',
      categoryId: 'material',
      categoryLabel: '物料',
      label: name.slice(STYLE_PREFIX_MATERIAL.length) || name,
    }
  }
  if (name.startsWith('TPL_物料_')) {
    return {
      category: 'material',
      categoryId: 'material',
      categoryLabel: '物料',
      label: name.slice('TPL_物料_'.length) || name,
    }
  }
  if (name.startsWith(STYLE_PREFIX_TEXT)) {
    return {
      category: 'text',
      categoryId: 'text',
      categoryLabel: '文本',
      label: name.slice(STYLE_PREFIX_TEXT.length) || name,
    }
  }
  if (name.startsWith('TPL_文本_')) {
    return {
      category: 'text',
      categoryId: 'text',
      categoryLabel: '文本',
      label: name.slice('TPL_文本_'.length) || name,
    }
  }
  const rest = name.startsWith(STYLE_PREFIX_ALL) ? name.slice(STYLE_PREFIX_ALL.length) : name
  const sep = rest.indexOf('_')
  if (sep > 0) {
    const cat = rest.slice(0, sep).trim()
    const label = rest.slice(sep + 1).trim() || cat
    return {
      category: 'other',
      categoryId: cat,
      categoryLabel: cat,
      label,
    }
  }
  return {
    category: 'other',
    categoryId: 'other',
    categoryLabel: '其他模板',
    label: rest || name,
  }
}

function collectGroupMeta(shape: TdrawShape): {
  childCount: number
  placeholders: string[]
  variables: StyleVariableDef[]
  staticSummary: StyleStaticSummary
  colors: string[]
  sampleText: string
} {
  const placeholders = new Set<string>()
  const variables: StyleVariableDef[] = []
  const seenVarKeys = new Set<string>()
  const colors = new Set<string>()
  const counts = { rects: 0, ellipses: 0, images: 0, curves: 0, texts: 0, others: 0 }
  let childCount = 0
  let sampleText = ''

  function visit(node: TdrawShape) {
    if (node.visible === false) return
    const fillRgb = colorToRgb(node.fill)
    if (fillRgb) colors.add(rgbToHex(fillRgb))
    const strokeRgb = colorToRgb(node.stroke?.color)
    if (strokeRgb) colors.add(rgbToHex(strokeRgb))

    const type = node.kind?.type
    if (type === 'group') {
      for (const child of node.kind?.children ?? []) {
        childCount += 1
        visit(child)
      }
      return
    }

    const variable = resolveVariableDef(node)
    if (variable) {
      placeholders.add(variable.key)
      if (!seenVarKeys.has(variable.key)) {
        seenVarKeys.add(variable.key)
        variables.push(variable)
      }
    } else if (type === 'rect') {
      counts.rects += 1
    } else if (type === 'ellipse') {
      counts.ellipses += 1
    } else if (type === 'image' || type === 'bitmap' || type === 'raster') {
      counts.images += 1
    } else if (type === 'curve' || type === 'path') {
      counts.curves += 1
    } else if (type === 'text') {
      counts.texts += 1
    } else {
      counts.others += 1
    }

    if (type === 'text') {
      const span = node.kind?.spans?.[0]
      const spanRgb = colorToRgb(span?.fill)
      if (spanRgb) colors.add(rgbToHex(spanRgb))
      if (!sampleText && span?.text) sampleText = span.text
    }
  }

  visit(shape)
  return {
    childCount,
    placeholders: [...placeholders],
    variables,
    staticSummary: counts,
    colors: [...colors].slice(0, 4),
    sampleText,
  }
}

export async function listStyleGroups(filePath: string, prefix = STYLE_PREFIX_ALL): Promise<StyleGroupSummary[]> {
  const doc = await readTdrawDocument(filePath)
  const items: StyleGroupSummary[] = []
  const seen = new Set<string>()

  for (const page of doc.pages ?? []) {
    const pageName = page.name ?? '未命名页'
    const pageSizeMm = page.size ? { width: page.size.width, height: page.size.height } : null
    for (const layer of page.layers ?? []) {
      for (const shape of layer.shapes ?? []) {
        if (shape.kind?.type !== 'group') continue
        const name = typeof shape.name === 'string' ? shape.name : ''
        if (!name.startsWith(prefix) || seen.has(name)) continue
        seen.add(name)
        const classified = classifyStyle(name)
        const meta = collectGroupMeta(shape)
        items.push({
          id: name,
          ...classified,
          pageName,
          pageSizeMm,
          childCount: meta.childCount,
          placeholders: meta.placeholders,
          variables: meta.variables,
          staticSummary: meta.staticSummary,
          previewColors: meta.colors,
          sampleText: meta.sampleText,
        })
      }
    }
  }
  return items
}

export async function findStyleGroup(
  filePath: string,
  groupId: string,
): Promise<{
  doc: TdrawDocument
  page: TdrawPage
  layer: NonNullable<TdrawPage['layers']>[number]
  group: TdrawShape
  pageSizeMm: { width: number; height: number }
} | null> {
  const doc = await readTdrawDocument(filePath)
  for (const page of doc.pages ?? []) {
    const pageSizeMm = page.size ? { width: page.size.width, height: page.size.height } : { width: 420, height: 297 }
    for (const layer of page.layers ?? []) {
      for (const shape of layer.shapes ?? []) {
        if (shape.kind?.type === 'group' && shape.name === groupId) {
          return { doc, page, layer, group: shape, pageSizeMm }
        }
      }
    }
  }
  return null
}

/** 计算组内某个代表性原点（优先取文本 origin，否则取首个几何外框左上角）用于偏移对齐 */
export function getStyleAnchor(group: TdrawShape): { x: number; y: number } {
  let firstRect: { x: number; y: number } | null = null
  function scan(node: TdrawShape, dx: number, dy: number): { x: number; y: number } | null {
    if (node.visible === false) return null
    const tx = dx + (typeof node.transform?.[4] === 'number' ? node.transform[4] : 0)
    const ty = dy + (typeof node.transform?.[5] === 'number' ? node.transform[5] : 0)
    if (node.kind?.type === 'group') {
      for (const child of node.kind.children ?? []) {
        const hit = scan(child, tx, ty)
        if (hit) return hit
      }
      return null
    }
    if (node.kind?.type === 'text' && node.kind.origin) {
      return { x: node.kind.origin.x + tx, y: node.kind.origin.y + ty }
    }
    if (!firstRect && node.kind?.rect) {
      firstRect = {
        x: Math.min(node.kind.rect.x0, node.kind.rect.x1) + tx,
        y: Math.min(node.kind.rect.y0, node.kind.rect.y1) + ty,
      }
    }
    return null
  }
  return scan(group, 0, 0) ?? firstRect ?? { x: 0, y: 0 }
}

export function applyValuesToClonedGroup(
  node: TdrawShape,
  values: Readonly<Record<string, string | null | undefined>>,
): TdrawShape | null {
  const type = node.kind?.type
  if (type === 'group' && Array.isArray(node.kind?.children)) {
    const nextChildren: TdrawShape[] = []
    for (const child of node.kind.children) {
      const updated = applyValuesToClonedGroup(child, values)
      if (updated) nextChildren.push(updated)
    }
    node.kind.children = nextChildren
    return node
  }

  const shapeName = typeof node.name === 'string' ? node.name.trim() : ''
  if (type === 'text' && shapeName && shapeName in values) {
    const val = values[shapeName]
    if (val === null) return null
    if (typeof val === 'string' && Array.isArray(node.kind?.spans) && node.kind.spans.length > 0) {
      const firstSpan = { ...node.kind.spans[0]!, text: val }
      node.kind.spans = [firstSpan]
    }
  }
  return node
}

/**
 * 100% 无损克隆样式组生成单页 `.tdraw` gzip Buffer：
 * 保留对齐方式、垂直居中、行距、字体、曲线、图片 blobs 与所有自定义子图层。
 */
export async function buildLosslessTemplateDocument(
  libraryPath: string,
  groupId: string,
  options: LosslessTemplateOptions,
): Promise<{ readonly buffer: Buffer; readonly pageSizeMm: { readonly width: number; readonly height: number } }> {
  const hit = await findStyleGroup(libraryPath, groupId)
  if (!hit) {
    throw new FolioError('style_not_found', `样式库中未找到样式组：${groupId}`, 404)
  }

  const clonedDoc = JSON.parse(JSON.stringify(hit.doc)) as TdrawDocument
  const clonedGroup = JSON.parse(JSON.stringify(hit.group)) as TdrawShape
  clonedGroup.name = options.targetGroupName

  if (options.offset) {
    const t = Array.isArray(clonedGroup.transform) && clonedGroup.transform.length === 6
      ? [...clonedGroup.transform]
      : [1, 0, 0, 1, 0, 0]
    t[4] = Number(((t[4] ?? 0) + options.offset.x).toFixed(3))
    t[5] = Number(((t[5] ?? 0) + options.offset.y).toFixed(3))
    clonedGroup.transform = t
  }

  applyValuesToClonedGroup(clonedGroup, options.values)

  const clonedPage = JSON.parse(JSON.stringify(hit.page)) as TdrawPage
  const clonedLayer = JSON.parse(JSON.stringify(hit.layer)) as NonNullable<TdrawPage['layers']>[number]
  clonedLayer.shapes = [clonedGroup]
  clonedDoc.title = options.title ?? 'LocalFolio 模板草稿'
  clonedDoc.pages = [
    {
      ...clonedPage,
      layers: [clonedLayer],
    },
  ]

  const buffer = zlib.gzipSync(Buffer.from(JSON.stringify(clonedDoc), 'utf8'))
  return { buffer, pageSizeMm: hit.pageSizeMm }
}

/**
 * 原地无损更新 TraceDraw 当前页面中指定编组内的具名文本对象（保留右对齐、垂直居中、图片与自定义元素）。
 */
export function buildInPlaceTextUpdateScript(
  targetGroupName: string,
  values: Readonly<Record<string, string>>,
): string {
  return [
    `(() => {`,
    `if (!ActiveDocument) throw new Error('请先在 TraceDraw 中打开图稿');`,
    `if (!ActivePage) throw new Error('没有可写的活动页面');`,
    `const values = ${JSON.stringify(values)};`,
    `let updated = 0;`,
    `function walk(shape) {`,
    `  if (shape.Name && Object.prototype.hasOwnProperty.call(values, shape.Name)) {`,
    `    shape.Text = String(values[shape.Name]);`,
    `    updated += 1;`,
    `  }`,
    `  if (shape.Type === 'Group' && shape.Children) {`,
    `    const list = Array.isArray(shape.Children) ? shape.Children : (shape.Children.All || []);`,
    `    if (list.length > 0) {`,
    `      for (const child of list) walk(child);`,
    `    } else if (typeof shape.Children.Count === 'number' && typeof shape.Children.Item === 'function') {`,
    `      for (let i = 0; i < shape.Children.Count; i++) walk(shape.Children.Item(i));`,
    `    }`,
    `  }`,
    `}`,
    `ActivePage.Shapes.All.forEach(s => {`,
    `  if (s.Name === ${JSON.stringify(targetGroupName)} && s.Type === 'Group') walk(s);`,
    `});`,
    `if (Object.keys(values).length > 0 && updated === 0) {`,
    `  throw new Error('当前页未找到可更新的变量图层，请使用「新建空白页并写入」重新生成。');`,
    `}`,
    `print(JSON.stringify({ name: ${JSON.stringify(targetGroupName)}, updated }));`,
    `})();`,
  ].join('\n')
}

export function compileStyleGroupToScript(groupShape: TdrawShape, options: CompileStyleOptions): string {
  const ox = options.offset?.x ?? 0
  const oy = options.offset?.y ?? 0
  const lines: string[] = [
    `(() => {`,
    `if (!ActiveDocument) throw new Error('请先在 TraceDraw 中打开图稿');`,
    `if (!ActiveLayer) throw new Error('没有可写的活动图层');`,
    `const items = [];`,
    `const oldGroups = [];`,
  ]
  if (options.replaceExisting) {
    lines.push(
      `ActivePage.Shapes.All.forEach(s => { if (s.Name === ${JSON.stringify(options.targetGroupName)} && s.Type === 'Group') oldGroups.push(s); });`,
    )
  }

  let seq = 0
  function emitShape(node: TdrawShape, dx: number, dy: number, targetVar: string): void {
    if (node.visible === false) return
    const tx = dx + (typeof node.transform?.[4] === 'number' ? node.transform[4] : 0)
    const ty = dy + (typeof node.transform?.[5] === 'number' ? node.transform[5] : 0)
    const kind = node.kind
    if (!kind?.type) return

    if (kind.type === 'group') {
      const subItemsVar = `sub_${++seq}`
      lines.push(`{ const ${subItemsVar} = [];`)
      for (const child of kind.children ?? []) {
        emitShape(child, tx, ty, subItemsVar)
      }
      lines.push(`if (${subItemsVar}.length > 0) {`)
      lines.push(`  ${subItemsVar}[0].CreateSelection();`)
      lines.push(`  for (let i = 1; i < ${subItemsVar}.length; i++) ${subItemsVar}[i].AddToSelection();`)
      lines.push(`  const subGrp = ActiveSelection.Group();`)
      if (node.name) lines.push(`  subGrp.Name = ${JSON.stringify(node.name)};`)
      lines.push(`  ${targetVar}.push(subGrp);`)
      lines.push(`} }`)
      return
    }

    const shapeName = typeof node.name === 'string' ? node.name : ''
    if (shapeName && shapeName in options.replacements) {
      const override = options.replacements[shapeName]
      if (override === null || override === undefined || override === '') return
    }

    if (kind.type === 'rect' && kind.rect) {
      const x = Number((Math.min(kind.rect.x0, kind.rect.x1) + tx).toFixed(3))
      const y = Number((Math.min(kind.rect.y0, kind.rect.y1) + ty).toFixed(3))
      const w = Number(Math.abs(kind.rect.x1 - kind.rect.x0).toFixed(3))
      const h = Number(Math.abs(kind.rect.y1 - kind.rect.y0).toFixed(3))
      const radius = typeof kind.radius === 'number' && kind.radius > 0 ? `, ${Number(kind.radius.toFixed(3))}` : ''
      const v = `s_${++seq}`
      lines.push(`const ${v} = ActiveLayer.CreateRectangle(${x}, ${y}, ${w}, ${h}${radius});`)
      emitPaint(v, node)
      if (shapeName) lines.push(`${v}.Name = ${JSON.stringify(shapeName)};`)
      lines.push(`${targetVar}.push(${v});`)
      return
    }

    if (kind.type === 'ellipse' && kind.rect) {
      const x = Number((Math.min(kind.rect.x0, kind.rect.x1) + tx).toFixed(3))
      const y = Number((Math.min(kind.rect.y0, kind.rect.y1) + ty).toFixed(3))
      const w = Number(Math.abs(kind.rect.x1 - kind.rect.x0).toFixed(3))
      const h = Number(Math.abs(kind.rect.y1 - kind.rect.y0).toFixed(3))
      const v = `s_${++seq}`
      lines.push(`const ${v} = ActiveLayer.CreateEllipse(${x}, ${y}, ${w}, ${h});`)
      emitPaint(v, node)
      if (shapeName) lines.push(`${v}.Name = ${JSON.stringify(shapeName)};`)
      lines.push(`${targetVar}.push(${v});`)
      return
    }

    if (kind.type === 'text' && kind.origin) {
      const span = kind.spans?.[0]
      const rawText = span?.text ?? ''
      const textValue =
        shapeName && shapeName in options.replacements
          ? String(options.replacements[shapeName] ?? '')
          : rawText
      const x = Number((kind.origin.x + tx).toFixed(3))
      const y = Number((kind.origin.y + ty).toFixed(3))
      const font = span?.font_family || 'Microsoft YaHei'
      const sizePt = typeof span?.size_pt === 'number' && span.size_pt > 0 ? span.size_pt : 12
      const v = `s_${++seq}`
      if (kind.frame && kind.frame.width > 0 && kind.frame.height > 0) {
        lines.push(
          `const ${v} = ActiveLayer.CreateParagraphText(${x}, ${y}, ${Number(kind.frame.width.toFixed(3))}, ${Number(kind.frame.height.toFixed(3))}, ${JSON.stringify(textValue)}, ${JSON.stringify(font)}, ${sizePt});`,
        )
      } else {
        lines.push(
          `const ${v} = ActiveLayer.CreateArtisticText(${x}, ${y}, ${JSON.stringify(textValue)}, ${JSON.stringify(font)}, ${sizePt});`,
        )
      }
      if (span?.bold) lines.push(`${v}.Bold = true;`)
      if (span?.italic) lines.push(`${v}.Italic = true;`)
      const textRgb = colorToRgb(span?.fill) ?? colorToRgb(node.fill) ?? [15, 23, 42]
      lines.push(`${v}.Fill.ApplyUniformFill(Color.RGB(${textRgb[0]}, ${textRgb[1]}, ${textRgb[2]}));`)
      const strokeRgb = colorToRgb(node.stroke?.color)
      if (strokeRgb && typeof node.stroke?.width === 'number' && node.stroke.width > 0) {
        lines.push(
          `${v}.Outline.SetProperties(${Number(node.stroke.width.toFixed(3))}, Color.RGB(${strokeRgb[0]}, ${strokeRgb[1]}, ${strokeRgb[2]}));`,
        )
      }
      if (shapeName) lines.push(`${v}.Name = ${JSON.stringify(shapeName)};`)
      lines.push(`${targetVar}.push(${v});`)
    }
  }

  function emitPaint(varName: string, node: TdrawShape): void {
    const fillRgb = colorToRgb(node.fill)
    if (fillRgb) {
      lines.push(`${varName}.Fill.ApplyUniformFill(Color.RGB(${fillRgb[0]}, ${fillRgb[1]}, ${fillRgb[2]}));`)
    } else {
      lines.push(`${varName}.Fill.ApplyNoFill();`)
    }
    const strokeRgb = colorToRgb(node.stroke?.color)
    if (strokeRgb && typeof node.stroke?.width === 'number' && node.stroke.width > 0) {
      lines.push(
        `${varName}.Outline.SetProperties(${Number(node.stroke.width.toFixed(3))}, Color.RGB(${strokeRgb[0]}, ${strokeRgb[1]}, ${strokeRgb[2]}));`,
      )
    } else {
      lines.push(`${varName}.Outline.SetNoOutline();`)
    }
  }

  const rootTx = ox + (typeof groupShape.transform?.[4] === 'number' ? groupShape.transform[4] : 0)
  const rootTy = oy + (typeof groupShape.transform?.[5] === 'number' ? groupShape.transform[5] : 0)
  for (const child of groupShape.kind?.children ?? []) {
    emitShape(child, rootTx, rootTy, 'items')
  }

  lines.push(
    `if (items.length === 0) throw new Error('所选样式组中没有可写入的对象');`,
    `items[0].CreateSelection();`,
    `for (let i = 1; i < items.length; i++) items[i].AddToSelection();`,
    `const group = ActiveSelection.Group();`,
    `group.Name = ${JSON.stringify(options.targetGroupName)};`,
    `for (const old of oldGroups) old.Delete();`,
    `group.CreateSelection();`,
    `print(JSON.stringify({ name: group.Name, count: items.length }));`,
    `})();`,
  )
  return lines.join('\n')
}
