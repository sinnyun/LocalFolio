import * as React from 'react'
import { MousePointerClick } from 'lucide-react'
import { Button, Input } from '@folio/base-ui-kit/client'
import { useTraceDrawContext } from '../context.js'
import { QUICK_TEXT_TAB_ID } from '../types.js'
import { StylePickerBar } from './StylePickerBar.js'

const PAGE_W = 420
const PAGE_H = 297

export function QuickTextPluginView(): React.ReactElement {
  const { executable, busy, fire, insertQuickText } = useTraceDrawContext()
  const [text, setText] = React.useState('现场施工注意事项')
  const [mode, setMode] = React.useState<'append' | 'new'>('append')
  const [coords, setCoords] = React.useState({ x: 30, y: 240 })

  const handleRightClick = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (busy || !executable.trim() || !text.trim()) return

    const rect = event.currentTarget.getBoundingClientRect()
    const xMm =
      rect.width > 0
        ? Number(Math.max(0, Math.min(PAGE_W, ((event.clientX - rect.left) / rect.width) * PAGE_W)).toFixed(1))
        : coords.x
    const yMm =
      rect.height > 0
        ? Number(Math.max(0, Math.min(PAGE_H, ((event.clientY - rect.top) / rect.height) * PAGE_H)).toFixed(1))
        : coords.y

    setCoords({ x: xMm, y: yMm })
    fire(() => insertQuickText({ mode, text: text.trim(), xMm, yMm }))
  }

  return (
    <div className="space-y-4" data-lf-tracedraw-plugin="quick-text">
      <StylePickerBar tabKey={QUICK_TEXT_TAB_ID} categoryId="text" />

      <div className="space-y-4 rounded-lg border p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-64 flex-1 space-y-1 text-xs">
            要插入的文本内容
            <Input
              aria-label="快捷文本内容"
              placeholder="输入要添加到 TraceDraw 的文字"
              value={text}
              onChange={e => setText(e.target.value)}
              disabled={busy}
            />
          </label>
          <label className="space-y-1 text-xs">
            X (mm)
            <Input
              aria-label="文本 X 坐标"
              type="number"
              className="w-24"
              value={coords.x}
              onChange={e => setCoords(c => ({ ...c, x: Number(e.target.value) || 0 }))}
              disabled={busy}
            />
          </label>
          <label className="space-y-1 text-xs">
            Y (mm)
            <Input
              aria-label="文本 Y 坐标"
              type="number"
              className="w-24"
              value={coords.y}
              onChange={e => setCoords(c => ({ ...c, y: Number(e.target.value) || 0 }))}
              disabled={busy}
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">写入方式：</span>
            <Button
              type="button"
              size="sm"
              variant={mode === 'append' ? 'default' : 'outline'}
              disabled={busy}
              onClick={() => setMode('append')}
            >
              追加到当前空白页
            </Button>
            <Button
              type="button"
              size="sm"
              variant={mode === 'new' ? 'default' : 'outline'}
              disabled={busy}
              onClick={() => setMode('new')}
            >
              新建空白页写入
            </Button>
          </div>

          <Button
            disabled={busy || !executable.trim() || !text.trim()}
            onClick={() => fire(() => insertQuickText({ mode, text: text.trim(), xMm: coords.x, yMm: coords.y }))}
          >
            在当前坐标写入
          </Button>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <MousePointerClick size={14} />
            A3 定位画布（420 × 297 mm）：在下方画布任意位置<strong>点击鼠标右键</strong>即可按该坐标直接写入 TraceDraw
          </span>
          <span>
            当前落点：{coords.x.toFixed(1)}, {coords.y.toFixed(1)} mm
          </span>
        </div>

        <div
          role="region"
          aria-label="右键定位画布"
          onContextMenu={handleRightClick}
          className="relative aspect-[420/297] w-full max-w-2xl cursor-crosshair select-none overflow-hidden rounded-lg border border-dashed bg-muted/20"
        >
          <div className="pointer-events-none absolute inset-x-[1.2%] top-[92.2%] h-[6%] rounded-xs border border-border/60 bg-muted/40" />
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
            style={{
              left: `${(coords.x / PAGE_W) * 100}%`,
              top: `${(coords.y / PAGE_H) * 100}%`,
            }}
          >
            <span className="block size-3 rounded-full border-2 border-background bg-primary shadow" />
          </div>
          <span className="pointer-events-none absolute bottom-2 right-3 text-[11px] text-muted-foreground">
            右键点击任意位置写入 · {text.trim() || '（空文本）'}
          </span>
        </div>
      </div>
    </div>
  )
}
