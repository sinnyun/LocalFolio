import * as React from 'react'
import type { FrameViewProps } from '@folio/base-contract'
import { useTraceDrawContext } from '../context.js'
import { QUICK_TEXT_TAB_ID } from '../types.js'

export function TraceDrawStatusBar(_props: FrameViewProps): React.ReactElement {
  const { activeTab, categories, status, styles } = useTraceDrawContext()
  const label =
    activeTab === QUICK_TEXT_TAB_ID
      ? '右键添加文本'
      : categories.find(c => c.id === activeTab)?.label ?? activeTab
  const ready = status.connection.state === 'connected'

  return (
    <span className="text-xs text-muted-foreground" data-lf-tracedraw-status="">
      TraceDraw · {label} · {ready ? '窗口已连接' : '窗口未连接'} · 样式库 {styles.groups.length} 组
    </span>
  )
}
