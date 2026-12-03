import * as React from 'react'
import {
  Background, Controls, ReactFlow, useNodesState,
  type Connection, type ReactFlowInstance, type Viewport,
} from '@xyflow/react'
import { Archive, Eye, History, Link2, RefreshCw, Undo2, Workflow } from 'lucide-react'
import { FolioButton } from '@folio/base-ui-kit/client'
import type {
  ProjectCanvasDocument,
  ProjectCanvasFreshness,
  ProjectCanvasRelationEndpoint,
} from '@folio/base-contract/project-canvas'
import { useCanvasEntries } from './cards.js'
import { CanvasPreview } from './preview.js'
import { useProjectCanvas } from './context.js'
import { CARD_TRANSFER, readDrag } from './model.js'
import { EdgeDialog } from './link-dialog.js'
import { ArchiveDialog } from './stage-dialog.js'
import { CreateFileDialog, type CreateFileTarget } from './create-file-dialog.js'
import { HistoryDrawer } from './history-drawer.js'
import { StackTray } from './stack-tray.js'
import { FolderTray } from './folder-tray.js'
import { FloatingToolbar } from './floating-toolbar.js'
import { dropTargetAt, pointerPosition, type DropTarget } from './canvas-geometry.js'
import { createDropStore } from './drop-store.js'
import { CARD_SIZE_PRESETS, type CanvasCardSize } from './stage-layout.js'
import { canvasNodeTypes, StageLayoutContext, type FolderTrayTarget } from './canvas-nodes.js'
import { ForkEdge } from './fork-edge.js'

const edgeTypes = { fork: ForkEdge }
import {
  buildProjectCanvasGraph,
  type CanvasEdge,
  type CanvasNode,
  type ReferenceNode,
  type StackNode,
} from './canvas-graph.js'
import flowCss from '@xyflow/react/dist/style.css'
import canvasCss from './project-canvas.css'

export { buildProjectCanvasGraph } from './canvas-graph.js'

const initialZoom = 0.8
const OVERVIEW_ZOOM_THRESHOLD = 0.42
const CARD_SIZE_KEY = 'folio.project-canvas.card-size'

function readCardSize(): CanvasCardSize {
  try {
    const raw = localStorage.getItem(CARD_SIZE_KEY)
    if (raw === 'sm' || raw === 'md' || raw === 'lg') return raw
  } catch {
    // Ignore storage failures
  }
  return 'md'
}

function saveCardSize(size: CanvasCardSize): void {
  try {
    localStorage.setItem(CARD_SIZE_KEY, size)
  } catch {
    // Ignore storage failures
  }
}

function ProjectCanvasFlow({
  document,
  freshness,
  showCancelled,
  showAllLinks,
  cardSize,
  viewport,
  saveViewport,
  openStackId,
  setOpenStackId,
}: {
  readonly document: ProjectCanvasDocument
  readonly freshness?: Readonly<Record<string, ProjectCanvasFreshness>>
  readonly showCancelled: boolean
  readonly showAllLinks: boolean
  readonly cardSize: CanvasCardSize
  readonly viewport?: Viewport
  readonly saveViewport: (viewport: Viewport) => void
  readonly openStackId: string | null
  readonly setOpenStackId: (id: string | null) => void
}) {
  const { view, highlightedStage, run, saving, locatedAsset, file } = useProjectCanvas()
  const entries = useCanvasEntries()
  const entriesByPath = React.useMemo(() => new Map(entries.map(entry => [entry.relPath, entry])), [entries])
  const [instance, setInstance] = React.useState<ReactFlowInstance<CanvasNode, CanvasEdge> | null>(null)
  const [initialViewport] = React.useState(viewport)
  const [foldedStages, setFoldedStages] = React.useState<ReadonlySet<string>>(() => new Set())
  const [expandedStages, setExpandedStages] = React.useState<ReadonlySet<string>>(() => new Set())
  const [overviewMode, setOverviewMode] = React.useState(() => Boolean(viewport && viewport.zoom < OVERVIEW_ZOOM_THRESHOLD))
  const [focusedNodeId, setFocusedNodeId] = React.useState<string>()
  const [selectedEdgeId, setSelectedEdgeId] = React.useState<string>()
  const [editingEdge, setEditingEdge] = React.useState(false)
  const dropStore = React.useMemo(() => createDropStore(), [])
  const [fitRequest, setFitRequest] = React.useState(0)
  const [pendingFocus, setPendingFocus] = React.useState<{ readonly assetId: string; readonly branchId: string }>()
  const [linkingFrom, setLinkingFrom] = React.useState<{
    readonly branchId: string
    readonly endpoint: ProjectCanvasRelationEndpoint
    readonly label: string
  }>()
  const [createFileTarget, setCreateFileTarget] = React.useState<CreateFileTarget | null>(null)
  const [openFolderTarget, setOpenFolderTarget] = React.useState<FolderTrayTarget | null>(null)
  const canvasRef = React.useRef<HTMLDivElement>(null)
  const dragNodeRef = React.useRef<{ readonly id: string; readonly position: { x: number; y: number } }>()

  const graph = React.useMemo(() => buildProjectCanvasGraph(document, {
    foldedStages, expandedStages, showCancelled, overviewMode, cardSize,
  }), [cardSize, document, expandedStages, foldedStages, overviewMode, showCancelled])

  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>(graph.nodes)
  React.useLayoutEffect(() => {
    setNodes(current => {
      const selectedIds = new Set(current.filter(node => node.selected).map(node => node.id))
      return graph.nodes.map(node => selectedIds.has(node.id) ? { ...node, selected: true } : node)
    })
  }, [graph.nodes, setNodes])

  const toggleStage = React.useCallback((id: string) => {
    setFoldedStages(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const expandStage = React.useCallback((id: string) => {
    setExpandedStages(previous => {
      if (previous.has(id)) return previous
      const next = new Set(previous)
      next.add(id)
      return next
    })
  }, [])

  const zoomToDetail = React.useCallback(() => {
    setOverviewMode(false)
    if (instance) void instance.zoomTo(0.8, { duration: 180 })
  }, [instance])

  const openTray = React.useCallback((stackId: string) => {
    setOpenFolderTarget(null)
    setOpenStackId(stackId)
  }, [setOpenStackId])

  const openFolderTray = React.useCallback((target: FolderTrayTarget) => {
    setOpenStackId(null)
    setOpenFolderTarget(target)
  }, [setOpenStackId])

  const focusCard = React.useCallback((target: { readonly kind: 'asset' | 'stack'; readonly id: string; readonly branchId: string }) => {
    const match = graph.nodes.find(node => {
      if (target.kind === 'stack') return node.type === 'stack' && node.data.stack.id === target.id
      if (node.type === 'reference') return node.data.branchId === target.branchId && node.data.asset.id === target.id
      if (node.type === 'stack') {
        return node.data.branchId === target.branchId && node.data.members.some(m => m.asset.id === target.id)
      }
      return false
    })
    setFocusedNodeId(match?.id)
  }, [graph.nodes])

  const completeLink = React.useCallback((targetBranchId: string, endpoint: ProjectCanvasRelationEndpoint) => {
    if (!linkingFrom) return
    const source = linkingFrom.endpoint
    const linkBranch = linkingFrom.branchId
    setLinkingFrom(undefined)
    if (linkBranch === targetBranchId && source.kind === endpoint.kind && source.id === endpoint.id) return
    void run({
      type: 'linkNodes',
      branchId: linkBranch,
      ...(targetBranchId !== linkBranch ? { targetBranchId } : {}),
      source,
      targets: [endpoint],
    })
  }, [linkingFrom, run])

  const lastLocation = React.useRef<typeof locatedAsset>()
  React.useEffect(() => {
    if (!locatedAsset || lastLocation.current === locatedAsset) return
    lastLocation.current = locatedAsset
    const branchId = locatedAsset.branchId ?? document.activeBranchId
    const stackMatch = (document.stacks ?? []).find(stack =>
      stack.branchId === branchId
      && stack.memberRefIds.some(refId => document.references.find(r => r.id === refId)?.assetId === locatedAsset.id))
    const refMatch = document.references.find(r => r.assetId === locatedAsset.id && r.current && r.visible)
    const stageToOpen = stackMatch?.stageId ?? refMatch?.stageId
    if (stageToOpen && foldedStages.has(stageToOpen)) {
      setFoldedStages(previous => {
        const next = new Set(previous)
        next.delete(stageToOpen)
        return next
      })
    }
    focusCard({ kind: 'asset', id: locatedAsset.id, branchId })
    setPendingFocus({ assetId: locatedAsset.id, branchId })
  }, [document, focusCard, foldedStages, locatedAsset])

  React.useEffect(() => {
    if (!instance || !pendingFocus) return
    const match = nodes.find(node =>
      (node.type === 'reference' && node.data.branchId === pendingFocus.branchId && node.data.asset.id === pendingFocus.assetId)
      || (node.type === 'stack' && node.data.branchId === pendingFocus.branchId && node.data.members.some(m => m.asset.id === pendingFocus.assetId)),
    )
    if (!match) return
    const internal = instance.getInternalNode(match.id)
    const pos = internal?.internals.positionAbsolute ?? match.position
    void instance.setCenter(pos.x + (match.width ?? 176) / 2, pos.y + (match.height ?? 164) / 2, {
      zoom: Math.max(.82, instance.getZoom()), duration: 180,
    })
    setPendingFocus(undefined)
  }, [instance, nodes, pendingFocus])

  const initialFocus = React.useRef<string | undefined>()
  const branchCount = React.useRef(document.branches.length)
  React.useEffect(() => {
    if (document.branches.length > branchCount.current) setFitRequest(request => request + 1)
    branchCount.current = document.branches.length
  }, [document.branches.length])

  React.useEffect(() => {
    const id = highlightedStage
    if (!instance || !id || initialFocus.current === id) return
    const internal = instance.getInternalNode(id)
    const frame = instance.getNode(id)
    if (!frame) return
    initialFocus.current = id
    const pos = internal?.internals.positionAbsolute ?? frame.position
    void instance.setCenter(pos.x + (frame.width ?? 390) / 2, pos.y + 140, { zoom: initialZoom, duration: 140 })
  }, [highlightedStage, instance, nodes])

  React.useEffect(() => {
    if (!instance || !fitRequest) return
    const frame = requestAnimationFrame(() => {
      void instance.fitView({ padding: .08, maxZoom: .92, duration: 160 })
    })
    return () => cancelAnimationFrame(frame)
  }, [fitRequest, instance])

  const updateDrop = React.useCallback((next: DropTarget | null) => {
    dropStore.set(next)
  }, [dropStore])

  const startDrag = React.useCallback((_event: MouseEvent | TouchEvent, node: CanvasNode) => {
    if (node.type !== 'reference' && node.type !== 'stack') return
    dragNodeRef.current = { id: node.id, position: node.position }
  }, [])

  const trackDrag = React.useCallback((event: MouseEvent | TouchEvent, node: CanvasNode) => {
    if (node.type !== 'reference' && node.type !== 'stack') return
    const pointer = pointerPosition(event)
    if (!pointer) return
    updateDrop(dropTargetAt(pointer, event.target, new Set([node.id])))
  }, [updateDrop])

  const finishDrag = React.useCallback((event: MouseEvent | TouchEvent, node: CanvasNode) => {
    const started = dragNodeRef.current
    dragNodeRef.current = undefined
    updateDrop(null)
    if ((node.type !== 'reference' && node.type !== 'stack') || !started || started.id !== node.id) return

    const pointer = pointerPosition(event)
    const bounds = canvasRef.current?.getBoundingClientRect()
    const target = pointer && bounds && pointer.x >= bounds.left && pointer.x <= bounds.right
      && pointer.y >= bounds.top && pointer.y <= bounds.bottom
      ? dropTargetAt(pointer, event.target, new Set([node.id]))
      : null

    setNodes(graph.nodes)
    if (!target) return

    if (target.kind === 'merge') {
      const incoming = node.type === 'reference'
        ? [{ referenceId: node.data.reference.id }]
        : node.data.stack.memberRefIds.map(referenceId => ({ referenceId }))
      void run({
        type: 'mergeStack',
        branchId: target.branchId,
        stageId: target.stageId,
        target: { kind: target.mergeKind, id: target.mergeId },
        incoming,
        makePrimary: true,
      })
      return
    }

    const fromBranch = node.data.branchId
    const fromStage = node.data.stage?.id ?? null
    const targetBranch = target.branchId || fromBranch
    if (fromBranch === targetBranch && fromStage === target.stageId) return

    if (node.type === 'stack') {
      void run({
        type: 'advanceStack',
        stackId: node.data.stack.id,
        targetBranchId: targetBranch,
        targetStageId: target.stageId,
      })
      return
    }

    void run({
      type: 'dropFiles',
      branchId: targetBranch,
      stageId: target.stageId,
      files: [{ referenceId: node.data.reference.id }],
    })
  }, [graph.nodes, run, setNodes, updateDrop])

  function transfer(event: React.DragEvent) {
    updateDrop(null)
    const card = readDrag(event.dataTransfer)
    if (!card || saving) return
    event.preventDefault()
    const target = dropTargetAt({ x: event.clientX, y: event.clientY }, event.target)
    const branchId = (target?.branchId || undefined) ?? document.activeBranchId
    const stageId = target?.stageId ?? null

    if (target?.kind === 'merge') {
      const incoming = card.kind === 'references'
        ? card.ids.slice(0, 500).map(referenceId => ({ referenceId }))
        : [{ kind: card.kind, relPath: card.relPath }]
      if (!incoming.length) return
      void run({
        type: 'mergeStack',
        branchId,
        stageId,
        target: { kind: target.mergeKind, id: target.mergeId },
        incoming,
        makePrimary: true,
      })
      return
    }

    const files = card.kind === 'references'
      ? card.ids.slice(0, 500).map(referenceId => ({ referenceId }))
      : [{ kind: card.kind, relPath: card.relPath }]
    if (!files.length) return
    void run({ type: 'dropFiles', branchId, stageId, files })
  }

  const selectedCards = React.useMemo(
    () => nodes.filter((node): node is ReferenceNode | StackNode =>
      Boolean(node.selected) && (node.type === 'reference' || node.type === 'stack')),
    [nodes],
  )
  const selectedCardIds = React.useMemo(() => new Set(selectedCards.map(node => node.id)), [selectedCards])
  const selectedEdge = graph.edges.find(item => item.id === selectedEdgeId && item.data?.kind === 'link')

  // Automatically expand StackTray or FolderTray when a stack or folder card is selected
  const prevSelectedKeyRef = React.useRef('')
  React.useEffect(() => {
    if (selectedCards.length !== 1) {
      if (prevSelectedKeyRef.current) {
        prevSelectedKeyRef.current = ''
        setOpenStackId(null)
        setOpenFolderTarget(null)
      }
      return
    }
    const single = selectedCards[0]!
    if (single.id === prevSelectedKeyRef.current) return
    prevSelectedKeyRef.current = single.id
    if (single.type === 'stack') {
      setOpenStackId(single.data.stack.id)
      setOpenFolderTarget(null)
    } else if (single.data.asset.kind === 'folder') {
      setOpenFolderTarget({
        folderRef: single.data.reference,
        folderAsset: single.data.asset,
        branchId: single.data.branchId,
        stageId: single.data.stage?.id ?? null,
      })
      setOpenStackId(null)
    } else {
      setOpenStackId(null)
      setOpenFolderTarget(null)
    }
  }, [selectedCards, setOpenStackId])

  // Space key triggers QuickLook preview on the currently selected card/stack
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || selectedCards.length !== 1) return
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT', 'OPTION'].includes(target.tagName)) return
      if (target?.isContentEditable || globalThis.document.querySelector('[role="dialog"]')) return
      const single = selectedCards[0]!
      const relPath = single.type === 'stack'
        ? (single.data.primaryAsset.kind === 'file' ? single.data.primaryAsset.relPath : '')
        : (single.data.asset.kind === 'file' ? single.data.asset.relPath : '')
      if (!relPath) return
      event.preventDefault()
      void file(relPath, 'preview')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [file, selectedCards])

  const displayedEdges = React.useMemo(() => graph.edges.map(line => {
    if (line.data?.kind !== 'link') return line
    const active = selectedEdgeId === line.id
      || Boolean(focusedNodeId && (line.source === focusedNodeId || line.target === focusedNodeId))
      || selectedCardIds.has(line.source)
      || selectedCardIds.has(line.target)
    const visibleClass = active ? ' pc-edge--active' : showAllLinks ? ' pc-edge--visible' : ' pc-edge--subtle'
    return { ...line, selected: selectedEdgeId === line.id, className: (line.className ?? '') + visibleClass }
  }), [focusedNodeId, graph.edges, selectedCardIds, selectedEdgeId, showAllLinks])

  const removeEdge = async (edgeToRemove = selectedEdge) => {
    const data = edgeToRemove?.data
    if (!data?.linkId || data.kind !== 'link') return
    const ok = data.legacy
      ? await run({ type: 'disconnect', kind: 'related', id: data.linkId, branchId: data.branchId })
      : await run({ type: 'unlinkNode', id: data.linkId, branchId: data.branchId ?? document.activeBranchId })
    if (ok) {
      setSelectedEdgeId(undefined)
      setEditingEdge(false)
    }
  }

  const handleConnect = (connection: Connection) => {
    const from = instance?.getNode(connection.source)
    const to = instance?.getNode(connection.target)
    if (!from || !to || from.id === to.id) return
    if ((from.type !== 'reference' && from.type !== 'stack') || (to.type !== 'reference' && to.type !== 'stack')) return
    const source: ProjectCanvasRelationEndpoint = from.type === 'stack'
      ? { kind: 'stack', id: from.data.stack.id }
      : { kind: 'asset', id: from.data.asset.id }
    const target: ProjectCanvasRelationEndpoint = to.type === 'stack'
      ? { kind: 'stack', id: to.data.stack.id }
      : { kind: 'asset', id: to.data.asset.id }
    void run({
      type: 'linkNodes',
      branchId: from.data.branchId,
      ...(to.data.branchId !== from.data.branchId ? { targetBranchId: to.data.branchId } : {}),
      source,
      targets: [target],
    })
  }

  const layoutCtx = React.useMemo(() => ({
    toggleStage, expandStage, zoomToDetail, openTray, openFolderTray, focusCard, focusedNodeId, dropStore,
    entries, entriesByPath, freshness, linkingFrom, completeLink, openCreateFile: setCreateFileTarget,
  }), [completeLink, dropStore, entries, entriesByPath, expandStage, focusCard, focusedNodeId,
    freshness, linkingFrom, openFolderTray, openTray, toggleStage, zoomToDetail])

  const activeTrayStack = openStackId ? document.stacks?.find(stack => stack.id === openStackId) : undefined

  return <StageLayoutContext.Provider value={layoutCtx}>
    <div
      className="pc-canvas"
      ref={canvasRef}
      data-card-size={cardSize}
      data-linking={Boolean(linkingFrom) || undefined}
      onDragOver={event => {
        if (saving || !Array.from(event.dataTransfer.types).includes(CARD_TRANSFER)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        updateDrop(dropTargetAt({ x: event.clientX, y: event.clientY }, event.target))
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Element && event.currentTarget.contains(event.relatedTarget))) updateDrop(null)
      }}
      onDragEnd={() => updateDrop(null)}
      onDrop={transfer}
    >
      <ReactFlow<CanvasNode, CanvasEdge>
        nodes={nodes}
        edges={displayedEdges}
        nodeTypes={canvasNodeTypes}
        edgeTypes={edgeTypes}
        onInit={setInstance}
        onNodesChange={onNodesChange}
        onNodeDragStart={startDrag}
        onNodeDrag={trackDrag}
        onNodeDragStop={finishDrag}
        onConnect={handleConnect}
        onEdgeClick={(_event, line) => {
          if (line.data?.kind === 'link') {
            setSelectedEdgeId(line.id)
            setFocusedNodeId(undefined)
          }
        }}
        onBeforeDelete={async ({ edges, nodes: deletedNodes }) => {
          if (edges[0]) {
            await removeEdge(edges[0])
            return false
          }
          const refIds = deletedNodes.flatMap(node =>
            node.type === 'reference' ? [node.data.reference.id] : [])
          if (refIds.length) {
            await run({ type: 'visibleMany', referenceIds: refIds, visible: false })
          }
          return false
        }}
        onPaneClick={() => {
          setFocusedNodeId(undefined)
          setSelectedEdgeId(undefined)
          setLinkingFrom(undefined)
        }}
        fitView={!initialViewport}
        fitViewOptions={{ padding: .08, maxZoom: .92 }}
        defaultViewport={initialViewport}
        onMoveEnd={(_event, next) => {
          saveViewport(next)
          const shouldOverview = next.zoom < OVERVIEW_ZOOM_THRESHOLD
          setOverviewMode(prev => prev === shouldOverview ? prev : shouldOverview)
        }}
        nodesDraggable={!saving}
        nodesConnectable={!saving}
        zIndexMode="manual"
        onlyRenderVisibleElements
        multiSelectionKeyCode="Shift"
        deleteKeyCode="Delete"
        minZoom={.05}
        maxZoom={1.65}
        zoomOnDoubleClick={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background color="var(--pc-grid)" gap={22} size={1} />
        <Controls showInteractive={false} />
      </ReactFlow>

      <FloatingToolbar
        selectedCards={selectedCards}
        selectedEdge={selectedEdge}
        freshness={freshness}
        linkingFrom={linkingFrom}
        onStartLink={(branchId, endpoint, label) => setLinkingFrom({ branchId, endpoint, label })}
        onCancelLink={() => setLinkingFrom(undefined)}
        onOpenTray={openTray}
        onCreateFile={setCreateFileTarget}
        onEditEdge={() => setEditingEdge(true)}
        onDeleteEdge={() => void removeEdge()}
      />

      {activeTrayStack && view && (
        <StackTray
          stack={activeTrayStack}
          view={view}
          entriesByPath={entriesByPath}
          freshness={freshness?.['stack:' + activeTrayStack.id]}
          onClose={() => setOpenStackId(null)}
        />
      )}

      {!activeTrayStack && openFolderTarget && view && (
        <FolderTray
          folderRef={openFolderTarget.folderRef}
          folderAsset={openFolderTarget.folderAsset}
          branchId={openFolderTarget.branchId}
          stageId={openFolderTarget.stageId}
          view={view}
          entries={entries}
          onClose={() => setOpenFolderTarget(null)}
        />
      )}

      {overviewMode && (
        <div className="pc-overview-banner nodrag" role="status">
          <span>概览模式 · 放大自动显示卡片详情</span>
          <button type="button" className="pc-text-button" onClick={zoomToDetail}>恢复详情</button>
        </div>
      )}

      <div className="pc-legend" aria-label="连线图例">
        <span>阶段推进</span>
        <span>分支派生</span>
        <span>文件关联</span>
      </div>
    </div>
    {editingEdge && selectedEdge && (
      <EdgeDialog edge={selectedEdge} document={document} close={() => setEditingEdge(false)} />
    )}
    {createFileTarget && (
      <CreateFileDialog target={createFileTarget} document={document} close={() => setCreateFileTarget(null)} />
    )}
  </StageLayoutContext.Provider>
}

export function ProjectCanvasMain() {
  const { view, rootPath, loading, error, saving, run, refresh, previewPath, setPreviewPath } = useProjectCanvas()
  const [archive, setArchive] = React.useState(false)
  const [showCancelled, setShowCancelled] = React.useState(true)
  const [showAllLinks, setShowAllLinks] = React.useState(false)
  const [historyOpen, setHistoryOpen] = React.useState(false)
  const [openStackId, setOpenStackId] = React.useState<string | null>(null)
  const [cardSize, setCardSize] = React.useState<CanvasCardSize>(() => readCardSize())
  const [fitNonce, setFitNonce] = React.useState(0)
  const viewports = React.useRef(new Map<string, Viewport>())
  const document = view?.document
  const branch = document?.branches.find(item => item.id === document.activeBranchId)

  const changeCardSize = (next: CanvasCardSize) => {
    setCardSize(next)
    saveCardSize(next)
  }

  return <div className="pc-main">
    <style data-lf-project-canvas-style="">{flowCss + '\n' + canvasCss}</style>
    {view && rootPath && document && branch ? <>
      <header className="pc-toolbar">
        <div className="pc-toolbar-title">
          <Workflow size={16} aria-hidden />
          <h2>{branch.name}</h2>
        </div>
        <div className="pc-toolbar-actions">
          <div className="pc-size-group" role="group" aria-label="卡片尺寸">
            {(['sm', 'md', 'lg'] as const).map(size => (
              <button key={size} type="button" className="pc-text-button" aria-pressed={cardSize === size}
                onClick={() => changeCardSize(size)}>
                {CARD_SIZE_PRESETS[size].label}
              </button>
            ))}
          </div>
          <button type="button" className="pc-text-button" onClick={() => setFitNonce(n => n + 1)}>
            查看全部
          </button>
          <button type="button" className="pc-text-button" aria-pressed={showAllLinks}
            onClick={() => setShowAllLinks(value => !value)}>
            <Link2 size={13} aria-hidden /> 关联线
          </button>
          <button type="button" className="pc-text-button" aria-pressed={showCancelled}
            onClick={() => setShowCancelled(value => !value)}>
            <Eye size={13} aria-hidden /> 已取消
          </button>
          <button type="button" className="pc-text-button" aria-pressed={historyOpen}
            onClick={() => setHistoryOpen(value => !value)}>
            <History size={13} aria-hidden /> 历史与已收回
          </button>
          <button type="button" className="pc-icon" title="刷新项目文件" aria-label="刷新项目文件" disabled={loading || saving}
            onClick={() => void refresh()}><RefreshCw size={15} aria-hidden /></button>
          <button type="button" className="pc-icon" title="撤销上次流转" aria-label="撤销上次流转" disabled={saving || !document.lastMove}
            onClick={() => void run({ type: 'undo' })}><Undo2 size={16} aria-hidden /></button>
          <FolioButton variant="outline" size="sm" disabled={saving || loading} onClick={() => setArchive(true)}>
            <Archive size={15} aria-hidden />
            {view.archived ? '追加归档' : '入库并打包'}
          </FolioButton>
        </div>
      </header>
      <div className="pc-workspace-body">
        <ProjectCanvasFlow
          key={rootPath + ':' + fitNonce}
          document={document}
          freshness={view.freshness}
          showCancelled={showCancelled}
          showAllLinks={showAllLinks}
          cardSize={cardSize}
          viewport={fitNonce ? undefined : viewports.current.get(rootPath)}
          saveViewport={next => viewports.current.set(rootPath, next)}
          openStackId={openStackId}
          setOpenStackId={setOpenStackId}
        />
        {historyOpen && <HistoryDrawer document={document} onClose={() => setHistoryOpen(false)} />}
      </div>
      {archive && <ArchiveDialog close={() => setArchive(false)} />}
      {previewPath && <CanvasPreview key={previewPath} relPath={previewPath} onClose={() => setPreviewPath('')} />}
    </> : <div className="pc-empty">
      <Workflow size={28} aria-hidden />
      <p>{loading ? '正在打开项目画布…' : error ? '项目画布暂不可用' : '从「进行中项目」选择一个项目'}</p>
    </div>}
  </div>
}
