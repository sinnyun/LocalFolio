import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '@folio/base-ui-kit/client'
import type { FileEntry, FileInspectResult } from '../types.js'

export function FileQuickPreview({
  entry,
  onClose,
  onStep,
  onSystemPreview,
  returnFocus,
}: {
  readonly entry: FileEntry
  readonly onClose: () => void
  readonly onStep: (offset: number) => void
  readonly onSystemPreview: () => void
  readonly returnFocus: () => void
}): React.ReactElement {
  const [result, setResult] = React.useState<FileInspectResult | null>(null)
  const [failedPath, setFailedPath] = React.useState<string | null>(null)
  const inspect = result?.entry.path === entry.path ? result : null

  React.useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void rpcCall<FileInspectResult>('files.inspect', { path: entry.path }, { signal: controller.signal })
        .then(value => {
          if (!controller.signal.aborted) setResult(value)
        })
        .catch(() => {
          if (!controller.signal.aborted) setFailedPath(entry.path)
        })
    }, 80)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [entry.path])

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent
        className="flex max-h-[85vh] flex-col sm:max-w-4xl"
        data-lf-files-quick-preview=""
        onCloseAutoFocus={event => {
          event.preventDefault()
          returnFocus()
        }}
        onKeyDown={event => {
          if (event.target instanceof HTMLElement && event.target.closest('video, audio, button')) return
          const offset = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1
            : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : 0
          if (offset) {
            event.preventDefault()
            onStep(offset)
          }
        }}
        onOpenAutoFocus={event => {
          event.preventDefault()
          const target = event.target
          if (target instanceof HTMLElement) target.focus()
        }}
        tabIndex={-1}
      >
        <DialogTitle className="truncate pr-8">{entry.name}</DialogTitle>
        <DialogDescription className="truncate">{entry.path}</DialogDescription>
        <div className="flex min-h-40 items-center justify-center overflow-auto rounded-md bg-muted/40 p-3">
          {!inspect && failedPath !== entry.path ? (
            <p role="status" className="text-sm text-muted-foreground">正在加载预览…</p>
          ) : inspect?.mediaUrl && entry.category === 'image' ? (
            <img key={entry.path} src={inspect.mediaUrl} alt={entry.name} className="max-h-[58vh] max-w-full object-contain" />
          ) : inspect?.mediaUrl && entry.category === 'video' ? (
            <video key={entry.path} controls preload="metadata" src={inspect.mediaUrl} className="max-h-[58vh] max-w-full" />
          ) : inspect?.mediaUrl && entry.category === 'audio' ? (
            <audio key={entry.path} controls preload="metadata" src={inspect.mediaUrl} />
          ) : inspect?.textPreview != null ? (
            <pre className="max-h-[58vh] w-full overflow-auto whitespace-pre-wrap break-all text-sm">{inspect.textPreview || '（空文件）'}</pre>
          ) : inspect?.thumbUrl ? (
            <img key={entry.path} src={inspect.thumbUrl} alt={entry.name} className="max-h-[58vh] max-w-full object-contain" />
          ) : (
            <p className="text-sm text-muted-foreground">此文件暂无内置预览</p>
          )}
        </div>
        <Button variant="outline" className="self-end" onClick={onSystemPreview}>用系统 Quick Look 打开</Button>
      </DialogContent>
    </Dialog>
  )
}
