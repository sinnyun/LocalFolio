import * as React from 'react'
import type { FrameViewProps } from '@folio/base-contract'
import { Badge, Button, Input } from '@folio/base-ui-kit/client'
import { useTraceDrawContext } from '../context.js'
import { QUICK_TEXT_TAB_ID } from '../types.js'
import { QuickTextPluginView } from './QuickTextPluginView.js'
import { TemplatePluginView } from './TemplatePluginView.js'

export function TraceDrawMain(_props: FrameViewProps): React.ReactElement {
  const {
    activeTab,
    categories,
    status,
    executable,
    setExecutable,
    engineOpen,
    setEngineOpen,
    windowStatus,
    error,
    message,
    busy,
    fire,
    connect,
    detectExecutable,
    pickExecutable,
    refreshWindow,
    newBlankTab,
  } = useTraceDrawContext()

  const isQuickText = activeTab === QUICK_TEXT_TAB_ID
  const catMeta = categories.find(c => c.id === activeTab)
  const heading = isQuickText ? '右键添加文本' : catMeta?.label ?? activeTab
  const subDesc = isQuickText
    ? '画布右键坐标快速插入样式文本'
    : catMeta?.shortDesc ?? '由 .tdraw 样式库自动生成变量表单'

  const ready = status.connection.state === 'connected'
  const doc = windowStatus.doc
  const windowBadge = !ready
    ? { label: '未连接窗口', variant: 'secondary' as const }
    : !doc
      ? { label: '无活动图稿', variant: 'secondary' as const }
      : doc.isSafeScratch
        ? { label: '可原地更新（空白页）', variant: 'default' as const }
        : { label: '项目文件保护中', variant: 'secondary' as const }

  return (
    <section className="flex h-full min-h-0 flex-col bg-background" data-lf-tracedraw="">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
        <div>
          <h1 className="text-base font-semibold">TraceDraw · {heading}</h1>
          <p className="text-xs text-muted-foreground">{subDesc}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={ready ? 'default' : 'secondary'}>
            {ready ? '窗口已连接' : busy ? '处理中…' : '窗口未连接'}
          </Badge>
          <Badge variant={windowBadge.variant}>{windowBadge.label}</Badge>
        </div>
      </header>

      {error ? (
        <p role="alert" className="border-b bg-destructive/10 px-5 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        <details
          open={engineOpen}
          onToggle={e => setEngineOpen(e.currentTarget.open)}
          className="rounded-lg border p-4"
        >
          <summary className="cursor-pointer text-sm font-medium">TraceDraw 窗口连接</summary>
          <p className="my-2 text-xs text-muted-foreground">
            通过 <code className="rounded bg-muted px-1">--mcp-window</code> 直连运行中的 TraceDraw 窗口。首次使用请在 TraceDraw
            内开启：<strong>选项 → 全局 → 常规 → 允许本机 AI 代理编辑当前打开的图稿</strong>。
          </p>
          <div className="flex flex-wrap gap-2">
            <Input
              aria-label="TraceDraw 程序路径"
              className="min-w-64 flex-1"
              placeholder="tracedraw.exe 的完整路径"
              value={executable}
              onChange={e => setExecutable(e.target.value)}
            />
            <Button variant="outline" disabled={busy} onClick={() => fire(detectExecutable)}>
              自动检测
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => fire(pickExecutable)}>
              选择程序
            </Button>
            <Button disabled={busy || !executable.trim()} onClick={() => fire(() => connect(executable.trim()))}>
              连接窗口
            </Button>
          </div>
          {status.connection.lastError ? (
            <p className="mt-2 text-xs text-muted-foreground">{status.connection.lastError}</p>
          ) : null}
        </details>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs">
          <span className="break-all text-muted-foreground">
            {doc
              ? `当前活动页：${doc.title || '未命名'}${doc.file ? (doc.isSafeScratch ? ' · 临时克隆草稿' : ` · 已保存：${doc.file}（写入时自动新建空白页）`) : ' · 未保存空白页'}${doc.pageSizeMm ? ` · ${doc.pageSizeMm.width}×${doc.pageSizeMm.height} mm` : ''}`
              : '写入前自动检测当前窗口；已保存项目文件绝不会被原地修改。'}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={busy || !ready} onClick={() => fire(refreshWindow)}>
              刷新窗口状态
            </Button>
            <Button variant="outline" size="sm" disabled={busy || !executable.trim()} onClick={() => fire(newBlankTab)}>
              新建空白 A3 页
            </Button>
          </div>
        </div>

        {isQuickText ? <QuickTextPluginView /> : <TemplatePluginView categoryId={activeTab} />}

        {message ? (
          <p role="status" className="text-sm text-primary">
            {message}
          </p>
        ) : null}
      </div>
    </section>
  )
}
