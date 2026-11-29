import * as React from 'react'
import { Plus, RefreshCw, Settings2, ShieldCheck } from 'lucide-react'
import { useFolioTasks } from '@folio/base-tasks-ui/client'
import {
  FolioButton,
  FolioEmptyState,
  FolioInput,
  cn,
} from '@folio/base-ui-kit/client'
import type { FloatingPanelRenderProps, EnvItemCategory, EnvItemStatus, TaskSnapshot } from '@folio/base-contract'
import { EnvConfigDialog } from './components/EnvConfigDialog.js'
import { EnvCustomDialog } from './components/EnvCustomDialog.js'
import { EnvItemRow } from './components/EnvItemRow.js'
import { EnvSettingsBar } from './components/EnvSettingsBar.js'
import {
  ENV_CATEGORY_LABELS,
  ENV_STATE_META,
  customDraftFrom,
  emptyCustomDraft,
  stateNeedsAttention,
  useEnvCheckData,
  useEnvCheckOps,
  type EnvCustomDraft,
} from './env-check-state.js'

const CATEGORY_FILTERS: ReadonlyArray<{ readonly id: 'all' | EnvItemCategory; readonly label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'archive', label: ENV_CATEGORY_LABELS.archive },
  { id: 'search', label: ENV_CATEGORY_LABELS.search },
  { id: 'media', label: ENV_CATEGORY_LABELS.media },
  { id: 'material', label: ENV_CATEGORY_LABELS.material },
  { id: 'system', label: ENV_CATEGORY_LABELS.system },
  { id: 'custom', label: ENV_CATEGORY_LABELS.custom },
]

function taskPercent(task: TaskSnapshot): number | null {
  const { current, total } = task.progress
  if (total && total > 0) {
    return Math.max(0, Math.min(100, Math.round((current / total) * 100)))
  }
  return task.status === 'completed' ? 100 : null
}

function SummaryPill({
  label,
  value,
  state,
}: {
  readonly label: string
  readonly value: number
  readonly state: keyof typeof ENV_STATE_META
}): React.ReactElement {
  const meta = ENV_STATE_META[state]
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '1px 7px',
        borderRadius: 999,
        fontSize: 10,
        fontWeight: 600,
        color: value > 0 ? meta.color : 'var(--dsw-alias-label-tertiary, #81858c)',
        background: value > 0 ? meta.background : 'transparent',
        border: `1px solid ${value > 0 ? meta.border : 'var(--dsw-alias-border-l3, rgba(15,23,42,0.12))'}`,
      }}
    >
      {label} {value}
    </span>
  )
}

export function EnvCheckPanel(_props: FloatingPanelRenderProps): React.ReactElement {
  const { scan, customItems, loading, error, reload } = useEnvCheckData()
  const ops = useEnvCheckOps(reload)
  const { tasks, activeTask, recentFinishedTask, cancelTask } = useFolioTasks({ scopes: ['envcheck'] })

  const [query, setQuery] = React.useState('')
  const [category, setCategory] = React.useState<'all' | EnvItemCategory>('all')
  const [onlyAttention, setOnlyAttention] = React.useState(false)
  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [draft, setDraft] = React.useState<EnvCustomDraft>(emptyCustomDraft())
  const [configTarget, setConfigTarget] = React.useState<EnvItemStatus | null>(null)
  const [configValues, setConfigValues] = React.useState<Record<string, string>>({})

  const items = React.useMemo(() => scan?.items ?? [], [scan])
  const visibleItems = React.useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const filtered = items.filter(item => {
      if (category !== 'all' && item.category !== category) return false
      if (onlyAttention && !stateNeedsAttention(item.state)) return false
      if (!keyword) return true
      return (
        item.name.toLowerCase().includes(keyword) ||
        item.description.toLowerCase().includes(keyword) ||
        (item.binaryPath ?? '').toLowerCase().includes(keyword) ||
        item.requirements.some(requirement => requirement.label.toLowerCase().includes(keyword))
      )
    })
    // 需要处理的排前面，其余按名称；这样「缺什么」一眼能看到。
    return filtered.sort((a, b) => {
      const rank = (item: typeof a): number => (item.state === 'ok' ? 1 : 0)
      if (rank(a) !== rank(b)) return rank(a) - rank(b)
      return a.name.localeCompare(b.name, 'zh-CN')
    })
  }, [items, category, onlyAttention, query])

  const summary = scan?.summary
  const customById = React.useMemo(
    () => new Map(customItems.map(item => [item.id, item])),
    [customItems],
  )

  const openCreate = (): void => {
    setDraft(emptyCustomDraft())
    setDialogOpen(true)
  }

  const openEdit = (record: { readonly id: string }): void => {
    const found = customItems.find(item => item.id === record.id)
    if (!found) return
    setDraft(customDraftFrom(found))
    setDialogOpen(true)
  }

  const submitDraft = async (next: EnvCustomDraft): Promise<void> => {
    const ok = await ops.saveCustom(next)
    if (ok) setDialogOpen(false)
  }

  const openConfig = (item: EnvItemStatus): void => {
    if (!item.config) return
    const values: Record<string, string> = {}
    for (const field of item.config.fields) {
      values[field.id] = field.value ?? ''
    }
    setConfigValues(values)
    setConfigTarget(item)
  }

  const submitConfig = async (): Promise<void> => {
    if (!configTarget) return
    const ok = await ops.configure(configTarget, configValues)
    if (ok) setConfigTarget(null)
  }

  const activeTaskPreview = activeTask
    ? taskPercent(activeTask)
    : null
  const finishedCount = tasks.filter(task => task.status === 'completed').length
  /** 只提示最近 10 分钟内失败的任务，避免历史账本里的旧失败一直挂在底部。 */
  const recentFailure =
    !activeTask &&
    recentFinishedTask?.scope === 'envcheck' &&
    recentFinishedTask.status === 'failed' &&
    recentFinishedTask.finishedAt !== null &&
    Date.now() - recentFinishedTask.finishedAt < 10 * 60_000
      ? recentFinishedTask
      : null

  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground" data-lf-env-check-panel="">
      <div className="shrink-0 border-b border-border px-3 pb-2 pt-2.5">
        <div className="flex items-center gap-2">
          <ShieldCheck size={15} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="text-[13px] font-semibold">本地依赖检测</span>
          {loading ? (
            <span className="text-[10px] text-muted-foreground">扫描中…</span>
          ) : (
            <span className="text-[10px] text-muted-foreground">
              {summary ? `已检查 ${summary.total} 项` : '尚未扫描'}
            </span>
          )}
          <span className="flex-1" />
          <FolioButton
            size="icon"
            variant="ghost"
            aria-label="重新扫描"
            title="重新扫描（忽略缓存）"
            disabled={loading}
            icon={<RefreshCw size={13} className={loading ? 'animate-spin' : undefined} />}
            onClick={() => void reload(true)}
          />
          <FolioButton
            size="icon"
            variant="ghost"
            aria-label="面板设置"
            title="面板设置"
            icon={<Settings2 size={13} />}
            onClick={() => setSettingsOpen(open => !open)}
          />
          <FolioButton
            size="sm"
            variant="ghost"
            icon={<Plus size={12} />}
            title="添加自定义检测项"
            onClick={openCreate}
          >
            自定义
          </FolioButton>
        </div>

        {summary ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <SummaryPill label="可用" value={summary.ok} state="ok" />
            <SummaryPill label="未安装" value={summary.missing} state="missing" />
            <SummaryPill label="版本过低" value={summary.outdated} state="outdated" />
            <SummaryPill label="版本未知" value={summary.unknown} state="unknown" />
            {summary.error > 0 ? <SummaryPill label="探测失败" value={summary.error} state="error" /> : null}
            {finishedCount > 0 ? (
              <span className="text-[10px] text-muted-foreground">本次会话完成 {finishedCount} 个安装任务</span>
            ) : null}
          </div>
        ) : null}

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <div className="min-w-[140px] flex-1">
            <FolioInput
              size="sm"
              value={query}
              placeholder="按名称、路径或影响的功能过滤"
              spellCheck={false}
              onChange={event => setQuery(event.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center rounded-md border border-border p-0.5">
            {CATEGORY_FILTERS.map(entry => (
              <button
                key={entry.id}
                type="button"
                className={cn(
                  'rounded px-1.5 py-0.5 text-[11px]',
                  category === entry.id ? 'bg-muted font-medium' : 'text-muted-foreground',
                )}
                onClick={() => setCategory(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <input
              type="checkbox"
              checked={onlyAttention}
              onChange={event => setOnlyAttention(event.target.checked)}
            />
            只看待处理
          </label>
        </div>
      </div>

      {settingsOpen && scan ? (
        <EnvSettingsBar
          settings={scan.settings}
          saving={ops.busyId === 'settings'}
          onSave={patch => void ops.saveSettings(patch)}
        />
      ) : null}

      {ops.notice ? (
        <div className="flex shrink-0 items-start gap-2 border-b border-border bg-muted/50 px-3 py-1.5 text-[11px]">
          <span className="min-w-0 flex-1 break-words">{ops.notice}</span>
          <button
            type="button"
            className="shrink-0 text-muted-foreground hover:text-foreground"
            aria-label="关闭提示"
            onClick={ops.clearNotice}
          >
            ×
          </button>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-auto">
        {!scan && loading ? (
          <div className="space-y-2 p-3" aria-label="正在扫描本地依赖">
            {[0, 1, 2, 3].map(index => (
              <div key={index} className="h-12 animate-pulse rounded-md bg-muted/60" />
            ))}
          </div>
        ) : error && !scan ? (
          <div className="flex h-full items-center justify-center p-4">
            <FolioEmptyState
              title="扫描失败"
              description={error}
              action={
                <FolioButton size="sm" onClick={() => void reload(true)}>
                  重试
                </FolioButton>
              }
            />
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="flex h-full items-center justify-center p-4">
            <FolioEmptyState
              title="没有匹配的检测项"
              description={
                items.length === 0
                  ? '当前没有可检测的软件，可添加自定义检测项。'
                  : '清空过滤条件，或换个关键词。'
              }
            />
          </div>
        ) : (
          <ul role="list" aria-label="本地依赖检测结果">
            {visibleItems.map(item => (
              <EnvItemRow
                key={item.id}
                item={item}
                busy={ops.busyId === item.id}
                customRecord={customById.get(item.id) ?? null}
                onInstall={next => void ops.install(next)}
                onImportLocal={next => void ops.importLocal(next)}
                onConfigure={openConfig}
                onReveal={next => void ops.reveal(next)}
                onOpenHomepage={next => void ops.openHomepage(next)}
                onEditCustom={openEdit}
                onRemoveCustom={record => void ops.removeCustom(record.id)}
              />
            ))}
          </ul>
        )}
      </div>

      {activeTask ? (
        <div className="shrink-0 border-t border-border px-3 py-2" data-lf-env-task={activeTask.id}>
          <div className="flex items-center gap-2 text-[11px]">
            <span className="min-w-0 flex-1 truncate font-medium">{activeTask.title}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {activeTaskPreview === null ? '进行中' : `${activeTaskPreview}%`}
            </span>
            {activeTask.cancellable ? (
              <FolioButton
                size="sm"
                variant="ghost"
                onClick={() => void cancelTask(activeTask.id)}
              >
                取消
              </FolioButton>
            ) : null}
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
            <div
              className={cn('h-full bg-primary transition-[width]', activeTaskPreview === null && 'w-1/3 animate-pulse')}
              style={activeTaskPreview === null ? undefined : { width: `${activeTaskPreview}%` }}
            />
          </div>
          {activeTask.progress.message ? (
            <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
              {activeTask.progress.message}
            </div>
          ) : null}
        </div>
      ) : null}

      {recentFailure ? (
        <div
          className="shrink-0 border-t border-border bg-muted/50 px-3 py-1.5 text-[11px]"
          data-lf-env-task-failed={recentFailure.id}
        >
          <span style={{ color: 'var(--dsw-alias-danger-primary, #d92d20)' }}>上次安装失败：</span>
          <span className="break-words">
            {recentFailure.error ?? recentFailure.progress.message ?? '未知错误'}
          </span>
        </div>
      ) : null}

      <EnvConfigDialog
        open={configTarget !== null}
        itemName={configTarget?.name ?? ''}
        fields={configTarget?.config?.fields ?? []}
        values={configValues}
        saving={configTarget !== null && ops.busyId === configTarget.id}
        onChange={(fieldId, value) =>
          setConfigValues(current => ({ ...current, [fieldId]: value }))
        }
        onClose={() => setConfigTarget(null)}
        onSubmit={() => void submitConfig()}
      />

      <EnvCustomDialog
        open={dialogOpen}
        draft={draft}
        saving={ops.busyId === (draft.id ?? 'custom:new')}
        onDraftChange={setDraft}
        onClose={() => setDialogOpen(false)}
        onSubmit={next => void submitDraft(next)}
      />
    </div>
  )
}
