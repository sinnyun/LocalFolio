import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import type { ProjectCanvasFilePreview } from '@folio/base-contract/project-canvas'
import {
  FolioButton, FolioDialog, FolioDialogContent, FolioDialogDescription, FolioDialogFooter,
  FolioDialogHeader, FolioDialogTitle,
} from '@folio/base-ui-kit/client'
import { useProjectCanvas } from './context.js'
import { basename } from './model.js'

export function CanvasPreview({ relPath, onClose }: { readonly relPath: string; readonly onClose: () => void }) {
  const { rootPath, file } = useProjectCanvas()
  const [result, setResult] = React.useState<ProjectCanvasFilePreview | null>(null)
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    const controller = new AbortController()
    void rpcCall<ProjectCanvasFilePreview>('projectCanvas.file', { rootPath, relPath, operation: 'inspect' }, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setResult(value) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [relPath, rootPath])

  const name = basename(relPath)
  return <FolioDialog open onOpenChange={open => { if (!open) onClose() }}>
    <FolioDialogContent className="sm:max-w-3xl">
      <FolioDialogHeader>
        <FolioDialogTitle>{name}</FolioDialogTitle>
        <FolioDialogDescription>{relPath}</FolioDialogDescription>
      </FolioDialogHeader>
      <div className="pc-preview">
        {!result && !failed ? <p role="status">正在读取预览…</p> :
          result?.mediaUrl && result.category === 'image' ? <img src={result.mediaUrl} alt={name} /> :
          result?.mediaUrl && result.category === 'video' ? <video controls preload="metadata" src={result.mediaUrl} /> :
          result?.mediaUrl && result.category === 'audio' ? <audio controls preload="metadata" src={result.mediaUrl} /> :
          result?.textPreview != null ? <pre>{result.textPreview || '空文件'}</pre> :
          result?.thumbnailUrl ? <img src={result.thumbnailUrl} alt={name} /> :
          <p>{failed ? '无法读取文件预览' : '此文件暂无内置预览'}</p>}
      </div>
      <FolioDialogFooter>
        <FolioButton variant="outline" onClick={() => void file(relPath, 'preview')}>使用 Quick Look</FolioButton>
        <FolioButton onClick={() => void file(relPath, 'open')}>打开文件</FolioButton>
      </FolioDialogFooter>
    </FolioDialogContent>
  </FolioDialog>
}

