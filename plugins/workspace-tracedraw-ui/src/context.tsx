import * as React from 'react'
import type { FolioTableEditorService } from '@folio/base-contract'
import { rpcCall } from '@folio/base-contract/rpc'
import { MaterialFieldsSchema, type FolioMaterialFormsService, type MaterialCatalogBinding, type MaterialCatalogData } from '@folio/base-contract/material-forms'
import {
  QUICK_TEXT_TAB_ID,
  type SidebarCategoryItem,
  type StyleGroupSummary,
  type StyleLibraryState,
  type TraceDrawStatus,
  type WindowSessionStatus,
  type WindowWriteMode,
  type WindowWriteResult,
} from './types.js'

const emptyCatalog: MaterialCatalogData = {
  defaultOptions: [],
  defaultTemplates: [],
  projectOptions: [],
  projectTemplates: [],
}

const emptyWindowStatus: WindowSessionStatus = {
  connected: false,
  doc: null,
  lastFields: MaterialFieldsSchema.parse({}),
  lastNumber: '01',
  lastStyleId: null,
  lastHiddenKeys: [],
  lastValues: {},
  updatedAt: null,
}

const emptyStyles: StyleLibraryState = {
  libraryPath: '',
  isCustomPath: false,
  groups: [],
}

export interface TraceDrawContextValue {
  readonly forms: FolioMaterialFormsService
  readonly tableEditor?: FolioTableEditorService
  readonly activeTab: string
  readonly setActiveTab: (id: string) => void
  readonly categories: readonly SidebarCategoryItem[]
  readonly status: TraceDrawStatus
  readonly executable: string
  readonly setExecutable: (path: string) => void
  readonly engineOpen: boolean
  readonly setEngineOpen: (open: boolean) => void
  readonly windowStatus: WindowSessionStatus
  readonly catalog: MaterialCatalogData
  readonly styles: StyleLibraryState
  readonly selectedStyles: Readonly<Record<string, string>>
  readonly selectStyle: (tabKey: string, styleId: string) => void
  readonly activeStyle: StyleGroupSummary | null
  readonly variableValues: Readonly<Record<string, string>>
  readonly setVariableValue: (label: string, value: string) => void
  readonly setManyVariableValues: (patch: Readonly<Record<string, string>>) => void
  readonly hiddenVariables: Readonly<Record<string, boolean>>
  readonly setVariableHidden: (key: string, hidden: boolean) => void
  readonly error: string
  readonly message: string
  readonly setMessage: (msg: string) => void
  readonly busy: boolean
  readonly fire: (work: () => Promise<unknown>) => void
  readonly perform: <T>(operation: () => Promise<T>) => Promise<T>
  readonly connect: (exePath: string) => Promise<void>
  readonly detectExecutable: () => Promise<void>
  readonly pickExecutable: () => Promise<void>
  readonly refreshWindow: () => Promise<WindowSessionStatus>
  readonly newBlankTab: () => Promise<void>
  readonly writeStyleTemplate: (
    mode: WindowWriteMode,
    styleId: string,
    values: Readonly<Record<string, string | null>>,
    targetGroupName?: string,
  ) => Promise<WindowWriteResult>
  readonly insertQuickText: (input: {
    readonly mode: 'new' | 'append'
    readonly text: string
    readonly xMm: number
    readonly yMm: number
  }) => Promise<WindowWriteResult>
  readonly refreshStyles: () => Promise<StyleLibraryState>
  readonly openStyleLibrary: () => Promise<void>
  readonly pickStyleLibrary: () => Promise<void>
  readonly resetStyleLibrary: () => Promise<void>
  readonly catalogActions: Pick<
    MaterialCatalogBinding,
    'upsertOption' | 'deleteOptions' | 'copyOption' | 'upsertTemplate' | 'deleteTemplates' | 'copyTemplate' | 'resetCatalogDefaults'
  >
}

const TraceDrawContext = React.createContext<TraceDrawContextValue | null>(null)

export function TraceDrawProvider({
  forms,
  tableEditor,
  children,
}: {
  readonly forms: FolioMaterialFormsService
  readonly tableEditor?: FolioTableEditorService
  readonly children: React.ReactNode
}): React.ReactElement {
  const [activeTab, setActiveTabState] = React.useState<string>('material')
  const [status, setStatus] = React.useState<TraceDrawStatus>({ executable: '', connection: { state: 'disconnected' } })
  const [executable, setExecutable] = React.useState('')
  const [engineOpen, setEngineOpen] = React.useState(true)
  const [windowStatus, setWindowStatus] = React.useState<WindowSessionStatus>(emptyWindowStatus)
  const [catalog, setCatalog] = React.useState<MaterialCatalogData>(emptyCatalog)
  const [styles, setStyles] = React.useState<StyleLibraryState>(emptyStyles)
  const [selectedStyles, setSelectedStyles] = React.useState<Record<string, string>>({})
  const [variableValues, setVariableValues] = React.useState<Record<string, string>>({})
  const [hiddenVariables, setHiddenVariables] = React.useState<Record<string, boolean>>({})
  const [error, setError] = React.useState('')
  const [message, setMessage] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [catalogRevision, setCatalogRevision] = React.useState(0)
  const hydratedFromWindow = React.useRef(false)

  const ready = status.connection.state === 'connected'

  React.useEffect(() => {
    setExecutable(status.executable)
  }, [status.executable])

  React.useEffect(() => {
    if (ready) setEngineOpen(false)
  }, [ready])

  React.useEffect(() => {
    if (!hydratedFromWindow.current && windowStatus.updatedAt !== null) {
      hydratedFromWindow.current = true
      if (windowStatus.lastValues && Object.keys(windowStatus.lastValues).length > 0) {
        const mapped: Record<string, string> = {}
        for (const [key, val] of Object.entries(windowStatus.lastValues)) {
          const label = key.startsWith('$') ? key.slice(1) : key
          mapped[label] = val
        }
        setVariableValues(prev => ({ ...mapped, ...prev }))
      }
      if (windowStatus.lastHiddenKeys && windowStatus.lastHiddenKeys.length > 0) {
        const hidden: Record<string, boolean> = {}
        for (const k of windowStatus.lastHiddenKeys) hidden[k] = true
        setHiddenVariables(prev => ({ ...hidden, ...prev }))
      }
    }
  }, [windowStatus.updatedAt, windowStatus.lastValues, windowStatus.lastHiddenKeys])

  const categories = React.useMemo<SidebarCategoryItem[]>(() => {
    const map = new Map<string, SidebarCategoryItem>()
    map.set('material', {
      id: 'material',
      label: '物料模板',
      shortDesc: '动态变量物料栏与共享词库筛选',
      styleCount: 0,
    })

    for (const g of styles.groups) {
      if (g.categoryId === 'text') continue
      const existing = map.get(g.categoryId)
      if (existing) {
        map.set(g.categoryId, { ...existing, styleCount: existing.styleCount + 1 })
      } else {
        map.set(g.categoryId, {
          id: g.categoryId,
          label: g.categoryLabel,
          shortDesc: '自定义样式组 · 自动提取 $变量',
          styleCount: 1,
        })
      }
    }
    return [...map.values()]
  }, [styles.groups])

  const refreshStatus = React.useCallback(async (signal?: AbortSignal) => {
    const next = await rpcCall<TraceDrawStatus>('tracedraw.status', {}, signal ? { signal } : {})
    if (!signal?.aborted) setStatus(next)
    return next
  }, [])

  const refreshWindow = React.useCallback(async (signal?: AbortSignal) => {
    const next = await rpcCall<WindowSessionStatus>('tracedraw.window.status', {}, signal ? { signal } : {})
    if (!signal?.aborted) setWindowStatus(next)
    return next
  }, [])

  const applyStyleState = React.useCallback((next: StyleLibraryState) => {
    setStyles(next)
    setSelectedStyles(prev => {
      const updated = { ...prev }
      const byCategory = new Map<string, StyleGroupSummary[]>()
      for (const g of next.groups) {
        const arr = byCategory.get(g.categoryId) ?? []
        arr.push(g)
        byCategory.set(g.categoryId, arr)
      }
      for (const [catId, list] of byCategory) {
        const tabKey = catId === 'text' ? QUICK_TEXT_TAB_ID : catId
        if (!list.some(g => g.id === updated[tabKey])) {
          updated[tabKey] = list[0]?.id ?? ''
        }
      }
      return updated
    })
  }, [])

  const refreshStyles = React.useCallback(
    async (signal?: AbortSignal) => {
      const next = await rpcCall<StyleLibraryState>('tracedraw.styles.list', {}, signal ? { signal } : {})
      if (!signal?.aborted) applyStyleState(next)
      return next
    },
    [applyStyleState],
  )

  React.useEffect(() => {
    const controller = new AbortController()
    const poll = () => {
      void refreshStatus(controller.signal).catch(e => {
        if (!controller.signal.aborted) setError(String(e instanceof Error ? e.message : e))
      })
      void refreshWindow(controller.signal).catch(e => {
        if (!controller.signal.aborted) setError(String(e instanceof Error ? e.message : e))
      })
    }
    poll()
    void refreshStyles(controller.signal).catch(e => {
      if (!controller.signal.aborted) setError(String(e instanceof Error ? e.message : e))
    })
    const timer = setInterval(poll, 8000)
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [refreshStatus, refreshWindow, refreshStyles])

  React.useEffect(() => {
    const controller = new AbortController()
    void rpcCall<MaterialCatalogData>('tracedraw.catalog.get', {}, { signal: controller.signal })
      .then(value => {
        if (!controller.signal.aborted) setCatalog(value)
      })
      .catch(e => {
        if (!controller.signal.aborted) setError(String(e instanceof Error ? e.message : e))
      })
    return () => controller.abort()
  }, [catalogRevision])

  React.useEffect(() => {
    const invalidate = (event: Event) => {
      const scope = (event as CustomEvent<{ scope?: string }>).detail?.scope
      if (scope === 'material-forms' || scope === '*') setCatalogRevision(r => r + 1)
    }
    window.addEventListener('folio:invalidate', invalidate)
    return () => window.removeEventListener('folio:invalidate', invalidate)
  }, [])

  async function perform<T>(operation: () => Promise<T>): Promise<T> {
    setBusy(true)
    setError('')
    try {
      return await operation()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      throw e
    } finally {
      setBusy(false)
    }
  }

  const fire = (work: () => Promise<unknown>) => {
    void perform(work).catch(() => {})
  }

  async function mutate(action: string, input: Record<string, unknown>): Promise<void> {
    const result = await rpcCall<MaterialCatalogData>(`tracedraw.catalog.${action}`, input)
    setCatalog(result)
  }

  const catalogActions: TraceDrawContextValue['catalogActions'] = {
    upsertOption: input => mutate('option.upsert', { ...input }),
    deleteOptions: (scope, ids) => mutate('option.delete', { scope, ids }),
    copyOption: (id, fromScope, toScope) => mutate('option.copy', { id, fromScope, toScope }),
    upsertTemplate: input => mutate('template.upsert', { ...input }),
    deleteTemplates: (scope, ids) => mutate('template.delete', { scope, ids }),
    copyTemplate: (id, fromScope, toScope) => mutate('template.copy', { id, fromScope, toScope }),
    resetCatalogDefaults: () => mutate('resetDefaults', {}),
  }

  async function ensureConnectedBeforeWrite() {
    if (executable.trim() && executable.trim() !== status.executable) {
      await rpcCall('tracedraw.connect', { executable: executable.trim() })
      await refreshStatus()
    }
  }

  const activeStyleId = selectedStyles[activeTab] ?? ''
  const activeStyle = styles.groups.find(g => g.id === activeStyleId) ?? null

  const value: TraceDrawContextValue = {
    forms,
    tableEditor,
    activeTab,
    setActiveTab: id => {
      setActiveTabState(id)
      setMessage('')
    },
    categories,
    status,
    executable,
    setExecutable,
    engineOpen,
    setEngineOpen,
    windowStatus,
    catalog,
    styles,
    selectedStyles,
    selectStyle: (tabKey, styleId) => {
      setSelectedStyles(prev => ({ ...prev, [tabKey]: styleId }))
    },
    activeStyle,
    variableValues,
    setVariableValue: (label, val) => {
      setVariableValues(prev => ({ ...prev, [label]: val }))
    },
    setManyVariableValues: patch => {
      setVariableValues(prev => ({ ...prev, ...patch }))
    },
    hiddenVariables,
    setVariableHidden: (key, hidden) => {
      setHiddenVariables(prev => ({ ...prev, [key]: hidden }))
    },
    error,
    message,
    setMessage,
    busy,
    fire,
    perform,
    async connect(exePath: string) {
      await rpcCall('tracedraw.connect', { executable: exePath })
      await Promise.all([refreshStatus(), refreshWindow().catch(() => {})])
    },
    async detectExecutable() {
      const r = await rpcCall<{ executable: string }>('tracedraw.detect', {})
      setExecutable(r.executable)
      if (!r.executable) throw new Error('未检测到运行中的 TraceDraw，请手动选择程序')
    },
    async pickExecutable() {
      const r = await rpcCall<{ paths: string[]; cancelled: boolean }>('tracedraw.pickExecutable', {})
      if (!r.cancelled && r.paths[0]) setExecutable(r.paths[0])
    },
    refreshWindow: () => refreshWindow(),
    async newBlankTab() {
      setMessage('')
      await ensureConnectedBeforeWrite()
      const next = await rpcCall<WindowSessionStatus>('tracedraw.window.newBlank', {}, { idempotencyKey: crypto.randomUUID() })
      setWindowStatus(next)
      await refreshStatus().catch(() => {})
      setMessage('已在 TraceDraw 窗口新建空白 A3 页。')
    },
    async writeStyleTemplate(mode, styleId, values, targetGroupName) {
      setMessage('')
      await ensureConnectedBeforeWrite()
      const result = await rpcCall<WindowWriteResult>(
        'tracedraw.template.write',
        { mode, styleId, values, ...(targetGroupName ? { targetGroupName } : {}) },
        { idempotencyKey: crypto.randomUUID() },
      )
      setWindowStatus(result.status)
      await refreshStatus().catch(() => {})
      if (result.method === 'in-place') {
        setMessage('已原地无损更新当前草稿页中的变量文字，对齐方式与自定义图形完整保留（支持 Ctrl+Z 撤销）。')
      } else {
        setMessage('已 100% 无损克隆样式组并在 TraceDraw 新标签页打开（对齐、图片与自定义元素全部保留）。')
      }
      return result
    },
    async insertQuickText(input) {
      setMessage('')
      await ensureConnectedBeforeWrite()
      const styleId = selectedStyles[QUICK_TEXT_TAB_ID] || undefined
      const result = await rpcCall<WindowWriteResult>(
        'tracedraw.text.insert',
        { ...input, ...(styleId ? { styleId } : {}) },
        { idempotencyKey: crypto.randomUUID() },
      )
      setWindowStatus(result.status)
      await refreshStatus().catch(() => {})
      setMessage(
        result.createdNewTab
          ? `已无损打开空白页并在 (${input.xMm.toFixed(1)}, ${input.yMm.toFixed(1)}) mm 写入文本。`
          : `已在当前空白页 (${input.xMm.toFixed(1)}, ${input.yMm.toFixed(1)}) mm 追加文本。`,
      )
      return result
    },
    refreshStyles: () => refreshStyles(),
    async openStyleLibrary() {
      await rpcCall('tracedraw.styles.openLibrary', {})
      setMessage('已在 TraceDraw 窗口中打开样式库文件；修改并保存后点击“刷新样式”即可生效。')
    },
    async pickStyleLibrary() {
      const r = await rpcCall<{ paths: string[]; cancelled: boolean }>('tracedraw.styles.pickLibrary', {})
      if (r.cancelled || !r.paths[0]) return
      const next = await rpcCall<StyleLibraryState>('tracedraw.styles.setPath', { libraryPath: r.paths[0] })
      applyStyleState(next)
      setMessage(`已切换样式库：${next.libraryPath}`)
    },
    async resetStyleLibrary() {
      const next = await rpcCall<StyleLibraryState>('tracedraw.styles.resetDefault', {})
      applyStyleState(next)
      setMessage('已恢复内置默认样式库。')
    },
    catalogActions,
  }

  return <TraceDrawContext.Provider value={value}>{children}</TraceDrawContext.Provider>
}

export function useTraceDrawContext(): TraceDrawContextValue {
  const ctx = React.useContext(TraceDrawContext)
  if (!ctx) throw new Error('useTraceDrawContext must be used inside TraceDrawProvider')
  return ctx
}
