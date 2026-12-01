import * as React from 'react'
import { ExternalLink, Palette, RefreshCw } from 'lucide-react'
import { Badge, Button, cn } from '@folio/base-ui-kit/client'
import { useTraceDrawContext } from '../context.js'

export function StylePickerBar({
  tabKey,
  categoryId,
}: {
  readonly tabKey: string
  readonly categoryId: string
}): React.ReactElement {
  const { styles, selectedStyles, selectStyle, busy, fire, openStyleLibrary, refreshStyles } = useTraceDrawContext()
  const matching = React.useMemo(
    () => styles.groups.filter(g => g.categoryId === categoryId),
    [styles.groups, categoryId],
  )
  const selectedId = selectedStyles[tabKey] ?? ''

  return (
    <div className="space-y-3 rounded-lg border p-4" data-lf-tracedraw-style-picker={tabKey}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Palette size={15} className="text-muted-foreground" />
          <span className="text-sm font-medium">样式库模板</span>
          <Badge variant="secondary">{matching.length} 个样式</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => fire(openStyleLibrary)}>
            <ExternalLink size={13} className="mr-1" />
            在 TraceDraw 编辑
          </Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => fire(refreshStyles)}>
            <RefreshCw size={13} className="mr-1" />
            刷新样式
          </Button>
        </div>
      </div>

      {matching.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          当前样式库中未找到该分类的样式编组；请在样式库中创建以 <code className="rounded bg-muted px-1">TPL_{categoryId}_</code> 开头的编组后点击「刷新样式」。
        </p>
      ) : (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="选择样式组">
          {matching.map(style => {
            const active = style.id === selectedId
            return (
              <button
                key={style.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={busy}
                onClick={() => selectStyle(tabKey, style.id)}
                className={cn(
                  'flex items-center gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors',
                  active
                    ? 'border-primary bg-primary/10 font-medium text-foreground'
                    : 'border-border bg-background text-muted-foreground hover:border-primary/50 hover:text-foreground',
                )}
              >
                <span className="flex items-center gap-1" aria-hidden="true">
                  {(style.previewColors.length > 0 ? style.previewColors : ['#64748b']).map(hex => (
                    <span
                      key={hex}
                      className="inline-block size-2.5 rounded-full border border-black/15"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </span>
                <span>{style.label}</span>
                <span className="text-[11px] opacity-70">({style.variables.length} 变量)</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
