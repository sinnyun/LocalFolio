import * as React from 'react'
import { History, RotateCcw, Undo2, X } from 'lucide-react'
import type { ProjectCanvasDocument } from '@folio/base-contract/project-canvas'
import { useProjectCanvas } from './context.js'
import { basename, stageLabel } from './model.js'

export function HistoryDrawer({ document, onClose }: {
  readonly document: ProjectCanvasDocument
  readonly onClose: () => void
}) {
  const { run, saving } = useProjectCanvas()
  const assets = React.useMemo(() => new Map(document.assets.map(asset => [asset.id, asset])), [document.assets])

  const hiddenRefs = document.references.filter(ref => !ref.visible)
  const historyRefs = document.references.filter(ref => ref.visible && !ref.current)
  const recentEvents = [...document.history].reverse().slice(0, 60)

  return <aside className="pc-drawer nodrag nowheel" aria-label="历史与已收回">
    <header className="pc-drawer-header">
      <div className="pc-drawer-title"><History size={15} aria-hidden /><h3>历史与已收回</h3></div>
      <button type="button" className="pc-icon" aria-label="关闭历史面板" onClick={onClose}><X size={15} /></button>
    </header>
    <div className="pc-drawer-body">
      <section className="pc-drawer-section">
        <h4>已从画布收回 <span>{hiddenRefs.length}</span></h4>
        {hiddenRefs.length === 0 ? <p className="pc-drawer-empty">暂无已收回文件</p> : (
          <ul className="pc-drawer-list">
            {hiddenRefs.map(ref => {
              const asset = assets.get(ref.assetId)
              if (!asset) return null
              return <li key={ref.id} className="pc-drawer-item">
                <div className="pc-drawer-item-info">
                  <strong title={asset.relPath}>{basename(asset.relPath)}</strong>
                  <small>{stageLabel(document, ref.stageId)}</small>
                </div>
                <button type="button" className="pc-text-button" disabled={saving}
                  onClick={() => void run({ type: 'visible', referenceId: ref.id, visible: true })}>
                  <Undo2 size={13} aria-hidden /> 恢复到画布
                </button>
              </li>
            })}
          </ul>
        )}
      </section>

      <section className="pc-drawer-section">
        <h4>历史阶段留档 <span>{historyRefs.length}</span></h4>
        {historyRefs.length === 0 ? <p className="pc-drawer-empty">暂无历史流转留档</p> : (
          <ul className="pc-drawer-list">
            {historyRefs.map(ref => {
              const asset = assets.get(ref.assetId)
              if (!asset) return null
              return <li key={ref.id} className="pc-drawer-item">
                <div className="pc-drawer-item-info">
                  <strong title={asset.relPath}>{basename(asset.relPath)}</strong>
                  <small>
                    {stageLabel(document, ref.stageId)}
                    {ref.status === 'ordered' ? ' · 曾下单' : ref.status === 'approved' ? ' · 曾定稿' : ''}
                  </small>
                </div>
                <button type="button" className="pc-text-button" disabled={saving}
                  onClick={() => void run({ type: 'setCurrent', referenceId: ref.id, current: true })}>
                  <RotateCcw size={13} aria-hidden /> 切回此阶段
                </button>
              </li>
            })}
          </ul>
        )}
      </section>

      <section className="pc-drawer-section">
        <h4>流转记录 <span>{recentEvents.length}</span></h4>
        {recentEvents.length === 0 ? <p className="pc-drawer-empty">暂无流转记录</p> : (
          <ul className="pc-drawer-list">
            {recentEvents.map((event, idx) => {
              const asset = assets.get(event.assetId)
              const time = new Date(event.timestamp).toLocaleTimeString('zh-CN', { hour12: false })
              return <li key={event.timestamp + '-' + idx} className="pc-drawer-item">
                <div className="pc-drawer-item-info">
                  <strong>{asset ? basename(asset.relPath) : '文件'}</strong>
                  <small>
                    {event.type === 'remove' ? '移除引用' : event.type === 'undo' ? '撤销流转' : '阶段流转'}
                    {' · '}
                    {stageLabel(document, event.fromStageId)} → {stageLabel(document, event.toStageId)}
                    {' · '}
                    {time}
                  </small>
                </div>
              </li>
            })}
          </ul>
        )}
      </section>
    </div>
  </aside>
}
