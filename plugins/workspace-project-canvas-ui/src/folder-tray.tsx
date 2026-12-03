import * as React from 'react'
import { ArrowLeft, Eye, File, Folder, FolderOpen, Plus, X } from 'lucide-react'
import type {
  ProjectCanvasAsset,
  ProjectCanvasReference,
  ProjectCanvasView,
} from '@folio/base-contract/project-canvas'
import { useProjectCanvas } from './context.js'
import { FileThumbnail } from './cards.js'
import { basename, stageLabel, writeDrag, type BrowseEntry } from './model.js'

export function FolderTray({
  folderAsset,
  branchId,
  stageId,
  view,
  entries,
  onClose,
}: {
  readonly folderRef: ProjectCanvasReference
  readonly folderAsset: ProjectCanvasAsset
  readonly branchId: string
  readonly stageId: string | null
  readonly view: ProjectCanvasView
  readonly entries: readonly BrowseEntry[]
  readonly onClose: () => void
}) {
  const { run, saving, file } = useProjectCanvas()
  const [currentDir, setCurrentDir] = React.useState(folderAsset.relPath)

  React.useEffect(() => {
    setCurrentDir(folderAsset.relPath)
  }, [folderAsset.relPath])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const activeDir = currentDir === folderAsset.relPath || currentDir.startsWith(folderAsset.relPath + '/')
    ? currentDir
    : folderAsset.relPath

  const children = React.useMemo(() => {
    const prefix = activeDir + '/'
    return entries.filter(entry =>
      entry.relPath.startsWith(prefix) && !entry.relPath.slice(prefix.length).includes('/'))
  }, [activeDir, entries])

  const canGoUp = activeDir !== folderAsset.relPath
  const stageName = stageLabel(view.document, stageId)

  return <aside className="pc-tray nodrag nowheel" aria-label="文件夹整理托盘">
    <header className="pc-tray-header">
      <div className="pc-tray-title">
        <FolderOpen size={15} aria-hidden />
        <strong className="pc-tray-name" title={activeDir}>{basename(activeDir)}</strong>
      </div>
      <div className="pc-tray-head-right">
        <button type="button" className="pc-text-button" disabled={saving}
          onClick={() => void file(activeDir, 'open')}>
          打开目录
        </button>
        <button type="button" className="pc-icon" aria-label="关闭文件夹托盘" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
    </header>

    {canGoUp && (
      <div className="pc-tray-alert">
        <button type="button" className="pc-text-button"
          onClick={() => setCurrentDir(activeDir.slice(0, activeDir.lastIndexOf('/')))}>
          <ArrowLeft size={13} aria-hidden /> 返回上一级
        </button>
        <span>{children.length} 项</span>
      </div>
    )}

    <div className="pc-tray-body">
      <section className="pc-tray-section">
        <h4>目录内容（可拖入画布） <span>{children.length}</span></h4>
        {children.length === 0 ? (
          <p className="pc-drawer-empty">此文件夹内暂无文件</p>
        ) : (
          <ul className="pc-tray-list">
            {children.map(child => {
              const name = basename(child.relPath)
              return <li
                key={child.relPath}
                className="pc-tray-item"
                draggable={!saving}
                onDragStart={event => writeDrag(event.dataTransfer, { kind: child.kind, relPath: child.relPath })}
              >
                <div className="pc-tray-thumb">
                  {child.kind === 'folder'
                    ? <span className="pc-thumbnail pc-folder"><Folder size={16} aria-hidden /></span>
                    : <FileThumbnail entry={child} view={view} />}
                </div>
                <button
                  type="button"
                  className="pc-tray-info pc-tray-nav"
                  title={child.relPath}
                  onClick={() => child.kind === 'folder' ? setCurrentDir(child.relPath) : void file(child.relPath, 'preview')}
                >
                  <strong>{name}</strong>
                  <small>{child.kind === 'folder' ? '点击进入子文件夹 · 可拖入画布' : '点击预览 · 可拖入画布'}</small>
                </button>
                <div className="pc-tray-actions">
                  {child.kind === 'file' && (
                    <button type="button" className="pc-icon" title="QuickLook 预览" aria-label={'预览 ' + name}
                      onClick={() => void file(child.relPath, 'preview')}>
                      <Eye size={13} />
                    </button>
                  )}
                  <button type="button" className="pc-icon" title={'加入 ' + stageName} aria-label={'加入 ' + name}
                    disabled={saving}
                    onClick={() => void run({
                      type: 'dropFiles',
                      branchId,
                      stageId,
                      files: [{ kind: child.kind, relPath: child.relPath }],
                    })}>
                    <Plus size={13} />
                  </button>
                </div>
              </li>
            })}
          </ul>
        )}
      </section>
    </div>
  </aside>
}
