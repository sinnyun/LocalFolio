import { BaseEdge, type EdgeProps } from '@xyflow/react'
import type { CanvasEdge } from './canvas-graph.js'

interface Point {
  readonly x: number
  readonly y: number
}

const FORK_GUTTER_OFFSETS = [0, -6, 6, -10]

/**
 * 将正交折线点集转换为带小圆角的 SVG 路径，避免尖锐直角。
 */
function buildRoundedOrthogonalPath(points: readonly Point[], radius = 6): string {
  if (points.length === 0) return ''
  if (points.length === 1) return `M ${points[0]!.x} ${points[0]!.y}`
  const parts: string[] = [`M ${points[0]!.x} ${points[0]!.y}`]
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!
    const curr = points[i]!
    const next = points[i + 1]!
    const d1x = curr.x - prev.x
    const d1y = curr.y - prev.y
    const d2x = next.x - curr.x
    const d2y = next.y - curr.y
    const len1 = Math.hypot(d1x, d1y)
    const len2 = Math.hypot(d2x, d2y)
    const r = Math.min(radius, len1 / 2, len2 / 2)
    if (r < 0.5 || len1 === 0 || len2 === 0) {
      parts.push(`L ${curr.x} ${curr.y}`)
      continue
    }
    const startX = curr.x - (d1x / len1) * r
    const startY = curr.y - (d1y / len1) * r
    const endX = curr.x + (d2x / len2) * r
    const endY = curr.y + (d2y / len2) * r
    parts.push(`L ${startX} ${startY}`, `Q ${curr.x} ${curr.y} ${endX} ${endY}`)
  }
  const last = points[points.length - 1]!
  parts.push(`L ${last.x} ${last.y}`)
  return parts.join(' ')
}

/**
 * 计算分支派生连接线（`fork:<branchId>`）的路径：
 * - 当目标阶段位于源阶段右侧列时，直接从源阶段右侧引出，沿列间空白通道（`gutterX`）垂直穿过后进入目标阶段左侧；
 * - 当目标阶段位于同列或更左侧时，先沿源阶段右侧间隙下穿至目标泳道上方的水平间隙通道（`corridorY`），再从目标阶段左侧进入。
 */
export function buildForkPath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  forkIndex = 0,
  targetLaneTopY?: number,
): string {
  const stagger = FORK_GUTTER_OFFSETS[forkIndex % FORK_GUTTER_OFFSETS.length] ?? 0
  if (targetX > sourceX + 12) {
    const minX = sourceX + 12
    const maxX = Math.max(minX, targetX - 12)
    const gutterX = Math.max(minX, Math.min(maxX, sourceX + 22 + stagger))
    return buildRoundedOrthogonalPath([
      { x: sourceX, y: sourceY },
      { x: gutterX, y: sourceY },
      { x: gutterX, y: targetY },
      { x: targetX, y: targetY },
    ])
  }

  const gutterX = Math.max(sourceX + 12, Math.min(sourceX + 34, sourceX + 22 + stagger))
  const corridorY = targetLaneTopY !== undefined ? targetLaneTopY - 16 : targetY - 120
  const entryX = targetX - 22
  return buildRoundedOrthogonalPath([
    { x: sourceX, y: sourceY },
    { x: gutterX, y: sourceY },
    { x: gutterX, y: corridorY },
    { x: entryX, y: corridorY },
    { x: entryX, y: targetY },
    { x: targetX, y: targetY },
  ])
}

/**
 * 渲染分支派生连接线，沿阶段与泳道间隙绕行，避免遮挡或穿过中间分支的阶段卡片。
 */
export function ForkEdge({ id, sourceX, sourceY, targetX, targetY, markerEnd, style, data }: EdgeProps<CanvasEdge>) {
  const path = buildForkPath(sourceX, sourceY, targetX, targetY, data?.forkIndex ?? 0, data?.targetLaneTopY)
  return <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
}
