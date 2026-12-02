import { FolioError } from '@folio/base-contract'
import type { TdrawShape } from './style-library.js'

type Matrix = readonly number[]
const identity = [1, 0, 0, 1, 0, 0]

export interface BatchFrame {
  x: number
  y: number
  width: number
  height: number
}

export interface BatchLayoutOptions {
  columns: number
  gapX: number
  gapY: number
  margin: number
}

function compose(parent: Matrix, local: Matrix): Matrix {
  const [a, b, c, d, x, y] = parent
  const [e, f, g, h, u, v] = local
  return [
    a * e + c * f, b * e + d * f,
    a * g + c * h, b * g + d * h,
    a * u + c * v + x, b * u + d * v + y,
  ]
}

function transformedFrame(rect: { x0: number; y0: number; x1: number; y1: number }, matrix: Matrix): BatchFrame {
  const [a, b, c, d, x, y] = matrix
  const points = [rect.x0, rect.x1].flatMap(u => [rect.y0, rect.y1].map(v => [a * u + c * v + x, b * u + d * v + y]))
  const left = Math.min(...points.map(p => p[0]))
  const top = Math.min(...points.map(p => p[1]))
  return { x: left, y: top, width: Math.max(...points.map(p => p[0])) - left, height: Math.max(...points.map(p => p[1])) - top }
}

export function getBatchFrame(group: TdrawShape): BatchFrame {
  const frames: BatchFrame[] = []
  let namedFrame: BatchFrame | undefined
  function scan(shape: TdrawShape, parent: Matrix): void {
    if (shape.visible === false || shape.kind?.type === 'text') return
    const matrix = compose(parent, shape.transform?.length === 6 ? shape.transform : identity)
    const rect = shape.kind?.rect
    const size = shape.kind?.frame
    const bounds = rect ?? (size && shape === group ? { x0: 0, y0: 0, x1: size.width, y1: size.height } : null)
    if (bounds) {
      const frame = transformedFrame(bounds, matrix)
      if (Number.isFinite(frame.width) && Number.isFinite(frame.height) && frame.width > 0 && frame.height > 0) {
        if (shape === group || shape.name === 'LF_A3_FRAME' || shape.name === 'LF_BATCH_FRAME') namedFrame ??= frame
        frames.push(frame)
      }
    }
    for (const child of shape.kind?.children ?? []) scan(child, matrix)
  }

  scan(group, identity)
  if (namedFrame) return namedFrame
  if (!frames.length) throw new FolioError('batch_frame_missing', '所选组没有可用于排版的框架。请在样式组中添加成品矩形框。', 422)

  const x = Math.min(...frames.map(frame => frame.x))
  const y = Math.min(...frames.map(frame => frame.y))
  return {
    x, y,
    width: Math.max(...frames.map(frame => frame.x + frame.width)) - x,
    height: Math.max(...frames.map(frame => frame.y + frame.height)) - y,
  }
}

export function planBatchLayout(frame: BatchFrame, options: BatchLayoutOptions, count: number) {
  const { gapX, gapY, margin } = options
  const columns = Math.min(count, options.columns)
  const rows = Math.ceil(count / columns)
  return {
    width: margin * 2 + columns * frame.width + (columns - 1) * gapX,
    height: margin * 2 + rows * frame.height + (rows - 1) * gapY,
    frameWidth: frame.width,
    frameHeight: frame.height,
    positions: Array.from({ length: count }, (_, index) => ({
      x: margin + (index % columns) * (frame.width + gapX),
      y: margin + Math.floor(index / columns) * (frame.height + gapY),
    })),
  }
}

