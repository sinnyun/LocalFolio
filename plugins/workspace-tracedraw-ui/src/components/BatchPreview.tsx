import * as React from 'react'

export interface BatchLayoutPreview {
  revision: string
  width: number
  height: number
  frameWidth: number
  frameHeight: number
  positions: Array<{ x: number; y: number }>
}

export function BatchPreview({ layout, rowNumbers, onSelect }: {
  layout: BatchLayoutPreview
  rowNumbers: number[]
  onSelect(index: number): void
}) {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const scale = Math.min(760 / layout.width, 340 / layout.height)
  const width = Math.max(1, Math.ceil(layout.width * scale))
  const height = Math.max(1, Math.ceil(layout.height * scale))

  React.useEffect(() => {
    const element = canvas.current
    const ctx = element?.getContext('2d')
    if (!element || !ctx) return
    const palette = getComputedStyle(element)
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = palette.color
    ctx.strokeStyle = palette.color
    ctx.font = '12px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const w = layout.frameWidth * scale
    const h = layout.frameHeight * scale
    for (const [index, p] of layout.positions.entries()) {
      const x = p.x * scale
      const y = p.y * scale
      ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1))
      if (w >= 28 && h >= 16) ctx.fillText(String(rowNumbers[index]), x + w / 2, y + h / 2)
    }
  }, [height, layout, rowNumbers, scale, width])

  const size = (mm: number) => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(mm)

  return (
    <figure className="space-y-2 rounded-lg border p-3">
      <figcaption className="text-sm">
        单页 {size(layout.width)} × {size(layout.height)} mm · {layout.positions.length} 组 ·
        组框 {size(layout.frameWidth)} × {size(layout.frameHeight)} mm
      </figcaption>
      <div className="overflow-auto rounded-md bg-muted p-3">
        <canvas ref={canvas} width={width} height={height} className="block max-w-full cursor-pointer bg-background text-primary"
          role="img" aria-label="单页组框排版预览，框内数字为表格行号"
          onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect()
            const x = (event.clientX - rect.left) * width / rect.width / scale
            const y = (event.clientY - rect.top) * height / rect.height / scale
            const index = layout.positions.findIndex(p =>
              x >= p.x && y >= p.y && x <= p.x + layout.frameWidth && y <= p.y + layout.frameHeight)
            if (index >= 0) onSelect(index)
          }}
        />
      </div>
    </figure>
  )
}

