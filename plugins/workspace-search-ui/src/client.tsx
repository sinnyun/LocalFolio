import * as React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { rpcCall } from '@folio/base-contract/rpc'
import type {
  SearchHit,
  SearchKind,
  SearchQueryResult,
  SearchSettings,
  SearchStatusResult,
  WorkspaceUiContribution,
} from '@folio/base-contract'
import {
  FileCategoryIcon,
  FolioButton,
  FolioEmptyState,
  FolioIconSearch,
  FolioIconSettings,
  FolioIconExternal,
  FolioIconRefresh,
  FolioInput,
  cn,
  formatBytes,
  formatDateTime,
} from '@folio/base-ui-kit/client'

/** 输入停顿多久才发一次查询：es.exe 通道单次约 130–175ms，太短只会堆积请求。 */
const DEBOUNCE_MS = 260

const KIND_LABELS: ReadonlyArray<{ readonly id: SearchKind; readonly label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'files', label: '文件' },
  { id: 'folders', label: '文件夹' },
]

const PROVIDER_LABELS: Readonly<Record<string, string>> = {
  'everything-http': 'Everything HTTP',
  'everything-es': 'es.exe',
}

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const cast = error as { message?: unknown; code?: unknown }
    if (typeof cast.message === 'string' && cast.message) return cast.message
    if (typeof cast.code === 'string') return cast.code
  }
  return String(error)
}

function isAbort(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      ((error as { name?: unknown }).name === 'AbortError' ||
        (error as { code?: unknown }).code === 'abort'),
  )
}

function parentDir(filePath: string): string {
  const cut = filePath.lastIndexOf('\\')
  return cut > 0 ? filePath.slice(0, cut) : filePath
}

export function SearchView(): React.ReactElement {
  const [query, setQuery] = React.useState('')
  const [kind, setKind] = React.useState<SearchKind>('all')
  const [status, setStatus] = React.useState<SearchStatusResult | null>(null)
  const [result, setResult] = React.useState<SearchQueryResult | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [activeIndex, setActiveIndex] = React.useState(0)
  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const [draft, setDraft] = React.useState<SearchSettings | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [notice, setNotice] = React.useState<string | null>(null)

  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const listRef = React.useRef<HTMLDivElement | null>(null)

  const refreshStatus = React.useCallback(async () => {
    try {
      const next = await rpcCall<SearchStatusResult>('search.status', {})
      setStatus(next)
      setDraft(current => current ?? next.settings)
    } catch (error_) {
      setError(errorMessage(error_))
    }
  }, [])

  React.useEffect(() => {
    void refreshStatus()
    inputRef.current?.focus()
  }, [refreshStatus])

  React.useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      setResult(null)
      setError(null)
      setLoading(false)
      return
    }

    const controller = new AbortController()
    let cancelled = false
    setLoading(true)

    const timer = window.setTimeout(() => {
      rpcCall<SearchQueryResult>('search.query', { query: trimmed, kind }, { signal: controller.signal })
        .then(next => {
          if (cancelled) return
          setResult(next)
          setActiveIndex(0)
          setError(null)
        })
        .catch(error_ => {
          if (cancelled || isAbort(error_)) return
          setError(errorMessage(error_))
          setResult(null)
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, DEBOUNCE_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query, kind])

  const items: readonly SearchHit[] = result?.items ?? []

  React.useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>('[data-active="true"]')
    node?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, items])

  const reveal = React.useCallback(async (hit: SearchHit) => {
    try {
      await rpcCall('search.reveal', { path: hit.path })
    } catch (error_) {
      setNotice(errorMessage(error_))
    }
  }, [])

  const copyPath = React.useCallback(async (hit: SearchHit) => {
    try {
      await navigator.clipboard.writeText(hit.path)
      setNotice('已复制完整路径')
    } catch {
      setNotice('复制失败：剪贴板不可用')
    }
  }, [])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex(index => (items.length === 0 ? 0 : Math.min(index + 1, items.length - 1)))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex(index => Math.max(index - 1, 0))
      return
    }
    if (event.key === 'Enter') {
      const hit = items[activeIndex]
      if (hit) {
        event.preventDefault()
        void reveal(hit)
      }
      return
    }
    if (event.key === 'Escape') {
      setQuery('')
    }
  }

  const saveSettings = async (): Promise<void> => {
    if (!draft) return
    setSaving(true)
    try {
      const next = await rpcCall<SearchSettings>('search.settings.update', {
        esPath: draft.esPath,
        httpBaseUrl: draft.httpBaseUrl,
        prefer: draft.prefer,
        limit: draft.limit,
      })
      setDraft(next)
      await refreshStatus()
      setSettingsOpen(false)
      setNotice('设置已保存')
    } catch (error_) {
      setNotice(errorMessage(error_))
    } finally {
      setSaving(false)
    }
  }

  const activeProvider = status?.activeProvider ?? null
  const providerStatus = status?.providers.find(entry => entry.id === activeProvider)
  const showSetupHint = Boolean(status) && !activeProvider

  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <div className="shrink-0 border-b border-border px-4 pb-3 pt-4">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
              <FolioIconSearch size={15} />
            </span>
            <FolioInput
              ref={inputRef}
              className="pl-9"
              placeholder="输入文件名关键词，全盘搜索（Enter 定位，↑↓ 选择）"
              value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={handleKeyDown}
              spellCheck={false}
              autoComplete="off"
            />
          </div>
          <div className="flex items-center rounded-md border border-border p-0.5">
            {KIND_LABELS.map(entry => (
              <button
                key={entry.id}
                type="button"
                onClick={() => setKind(entry.id)}
                className={cn(
                  'rounded px-2 py-1 text-xs',
                  kind === entry.id ? 'bg-muted font-medium' : 'text-muted-foreground',
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>
          <FolioButton
            variant="ghost"
            size="icon"
            aria-label="刷新通道状态"
            title="刷新通道状态"
            icon={<FolioIconRefresh size={14} />}
            onClick={() => void refreshStatus()}
          />
          <FolioButton
            variant="ghost"
            size="icon"
            aria-label="搜索设置"
            title="搜索设置"
            icon={<FolioIconSettings size={14} />}
            onClick={() => setSettingsOpen(open => !open)}
          />
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{activeProvider ? `通道：${PROVIDER_LABELS[activeProvider] ?? activeProvider}` : '通道：未就绪'}</span>
          {providerStatus ? <span className="truncate">{providerStatus.detail}</span> : null}
          {result ? (
            <>
              <span>命中 {result.total}</span>
              <span>{result.tookMs} ms</span>
              {loading ? <span>查询中…</span> : null}
            </>
          ) : null}
          {notice ? <span className="text-foreground">{notice}</span> : null}
        </div>
      </div>

      {settingsOpen && draft ? (
        <div className="shrink-0 border-b border-border bg-muted/40 px-4 py-3">
          <div className="grid gap-2 md:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">es.exe 路径（留空自动探测 PATH 与安装目录）</span>
              <FolioInput
                size="sm"
                value={draft.esPath}
                placeholder="C:\\Program Files\\Everything\\es.exe"
                onChange={event => setDraft({ ...draft, esPath: event.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">Everything HTTP Server 地址（留空禁用该通道）</span>
              <FolioInput
                size="sm"
                value={draft.httpBaseUrl}
                placeholder="http://127.0.0.1/"
                onChange={event => setDraft({ ...draft, httpBaseUrl: event.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">优先通道</span>
              <select
                className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                value={draft.prefer}
                onChange={event =>
                  setDraft({ ...draft, prefer: event.target.value as SearchSettings['prefer'] })
                }
              >
                <option value="auto">自动（HTTP → es.exe）</option>
                <option value="everything-http">只用 HTTP</option>
                <option value="everything-es">只用 es.exe</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-muted-foreground">单次结果上限</span>
              <FolioInput
                size="sm"
                type="number"
                min={1}
                max={1000}
                value={draft.limit}
                onChange={event =>
                  setDraft({ ...draft, limit: Number(event.target.value) || draft.limit })
                }
              />
            </label>
          </div>
          <div className="mt-2 flex justify-end gap-2">
            <FolioButton size="sm" variant="ghost" onClick={() => setSettingsOpen(false)}>
              取消
            </FolioButton>
            <FolioButton size="sm" variant="primary" disabled={saving} onClick={() => void saveSettings()}>
              {saving ? '保存中…' : '保存'}
            </FolioButton>
          </div>
        </div>
      ) : null}

      {showSetupHint ? (
        <div className="shrink-0 border-b border-border bg-muted/40 px-4 py-3 text-xs">
          <div className="font-medium">没有检测到可用的 Everything 通道</div>
          <div className="mt-1 text-muted-foreground">
            二选一：在 Everything 里打开「工具 → 选项 → HTTP Server」并勾选启用（建议绑定 127.0.0.1），
            或者下载官方 es.exe 放进 PATH / 在上方设置里填绝对路径。
          </div>
          <div className="mt-2 flex gap-2">
            <FolioButton size="sm" onClick={() => setSettingsOpen(true)}>
              打开设置
            </FolioButton>
          </div>
        </div>
      ) : null}

      <div ref={listRef} className="min-h-0 flex-1 overflow-auto">
        {items.length > 0 ? (
          <ul className="divide-y divide-border" role="listbox" aria-label="全盘搜索结果">
            {items.map((hit, index) => (
              <li key={`${hit.path}-${index}`} role="option" aria-selected={index === activeIndex}>
                <div
                  data-active={index === activeIndex ? 'true' : 'false'}
                  className={cn(
                    'flex w-full cursor-default items-center gap-3 px-4 py-2 text-left',
                    index === activeIndex ? 'bg-muted' : 'hover:bg-muted/60',
                  )}
                  onMouseEnter={() => setActiveIndex(index)}
                  onDoubleClick={() => void reveal(hit)}
                  onClick={() => setActiveIndex(index)}
                >
                  <span className="shrink-0 text-muted-foreground">
                    <FileCategoryIcon category={hit.category} size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{hit.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {parentDir(hit.path)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                    <span className="block">{hit.isDirectory ? '—' : formatBytes(hit.sizeBytes ?? 0)}</span>
                    <span className="block">{hit.modifiedAt ? formatDateTime(hit.modifiedAt) : ''}</span>
                  </span>
                  <span className="flex shrink-0 gap-1">
                    <FolioButton
                      size="sm"
                      variant="ghost"
                      aria-label="复制路径"
                      title="复制完整路径"
                      onClick={event => {
                        event.stopPropagation()
                        void copyPath(hit)
                      }}
                    >
                      复制
                    </FolioButton>
                    <FolioButton
                      size="icon"
                      variant="ghost"
                      aria-label="在资源管理器中定位"
                      title="在资源管理器中定位"
                      icon={<FolioIconExternal size={13} />}
                      onClick={event => {
                        event.stopPropagation()
                        void reveal(hit)
                      }}
                    />
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex h-full items-center justify-center p-6">
            <FolioEmptyState
              title={error ? '搜索失败' : query.trim() ? '没有匹配结果' : '输入关键词开始全盘搜索'}
              description={
                error ??
                (query.trim()
                  ? '换个关键词，或确认 Everything 索引已包含该磁盘。'
                  : '结果来自 Everything 索引，点击文件名可定位到资源管理器。')
              }
            />
          </div>
        )}
      </div>
    </div>
  )
}

export const searchWorkspace: WorkspaceUiContribution = {
  id: 'search',
  title: '全盘搜索',
  order: 7,
  pluginId: '@folio/workspace-search-ui',
  icon: FolioIconSearch,
  MainView: SearchView,
}

export const name = 'workspace-search-ui'
export const inject = ['folioShell'] as const

export function apply(ctx: Context): void {
  ctx.effect(
    () => ctx.folioShell.registerWorkspace(searchWorkspace),
    'workspace-search-ui: register search workspace',
  )
}

export default { name, inject, apply }
