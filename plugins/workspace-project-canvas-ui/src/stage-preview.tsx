import * as React from 'react'
import { Maximize2 } from 'lucide-react'
import { basename, type BrowseEntry } from './model.js'
import type { StageNode } from './canvas-graph.js'

const previewWidth = 220
const previewHeight = 108
const padding = 10
const thumbnailLimit = 24

export const StagePreview = React.memo(function StagePreview({ name, items: previewItems, entries, open }: {
  readonly name: string
  readonly items: StageNode['data']['preview']
  readonly entries: ReadonlyMap<string, BrowseEntry>
  readonly open: () => void
}) {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  React.useEffect(() => {
    const element = canvas.current
    const ctx = element?.getContext('2d')
    if (!element || !ctx || !previewItems.length) return

    let left = 0, top = 0, right = 400, bottom = 200
    for (const { position, width, height } of previewItems) {
      left = Math.min(left, position.x)
      top = Math.min(top, position.y)
      right = Math.max(right, position.x + width)
      bottom = Math.max(bottom, position.y + height)
    }
    const scale = Math.min((previewWidth - padding * 2) / (right - left), (previewHeight - padding * 2) / (bottom - top))
    const offsetX = (previewWidth - (right - left) * scale) / 2
    const offsetY = (previewHeight - (bottom - top) * scale) / 2
    const muted = getComputedStyle(element).color
    const items = previewItems.map(({ position, width, height, relPath }) => ({
      x: offsetX + (position.x - left) * scale,
      y: offsetY + (position.y - top) * scale,
      width: Math.max(2, width * scale),
      height: Math.max(2, (height - 20) * scale),
      path: relPath,
    }))
    const images = new Map<string, HTMLImageElement>()
    const draw = () => {
      ctx.clearRect(0, 0, previewWidth, previewHeight)
      ctx.font = '10px system-ui, sans-serif'
      for (const { x, y, width, height, path } of items) {
        const image = images.get(path)
        if (image?.complete && image.naturalWidth > 0) {
          const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight)
          const w = image.naturalWidth * fit, h = image.naturalHeight * fit
          ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h)
        } else {
          ctx.globalAlpha = .2
          ctx.fillStyle = muted
          ctx.fillRect(x, y, width, height)
          ctx.globalAlpha = 1
        }
        if (width >= 48 && height >= 20) {
          ctx.fillStyle = muted
          ctx.fillText(basename(path), x, y + height + 10, width)
        }
      }
    }
    let frame = 0
    for (const { path, width, height } of items) {
      if (images.size >= thumbnailLimit) break
      const url = entries.get(path)?.thumbnailUrl
      if (!url || width < 10 || height < 8 || images.has(path)) continue
      const image = new Image()
      image.onload = () => {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(draw)
      }
      images.set(path, image)
      image.src = url
    }
    draw()
    return () => {
      cancelAnimationFrame(frame)
      for (const image of images.values()) image.onload = null
    }
  }, [entries, previewItems])

  return <button className="pc-stage-preview nodrag" aria-label={'展开 ' + name + ' 的缩略图'} onClick={open}>
    <canvas ref={canvas} width={previewWidth} height={previewHeight} aria-hidden />
    {previewItems.length === 0 && <span className="pc-stage-preview-empty">暂无文件</span>}
    <span className="pc-stage-preview-open" aria-hidden><Maximize2 size={14} /></span>
  </button>
})
