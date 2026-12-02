import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import { Button, toast } from '@folio/base-ui-kit/client'
import { GitCompareArrows, Layers, Pin, X } from 'lucide-react'
import { useFilesActions, useFilesLayout, useFilesOps, useFilesPane } from '../context.js'
import { isArchiveEntry, toPathKey } from '../format.js'
import type { FileEntry, PaneId } from '../types.js'
import { useFilesWorkspaceId } from '../workspace-id.js'

const MAX_PINNED_TABS = 12
const MAX_STAGED_FILES = 200

interface FileDifference {
  readonly label: string
  readonly entry: FileEntry
  readonly paneId: PaneId
}

function compareDirectoryEntries(
  left: readonly FileEntry[],
  right: readonly FileEntry[],
  caseInsensitive: boolean,
): FileDifference[] {
  const keyFor = (name: string) => caseInsensitive ? name.toLowerCase() : name
  const remaining = new Map(right.map(entry => [keyFor(entry.name), entry]))
  const differences: FileDifference[] = []
  for (const entry of left) {
    const key = keyFor(entry.name)
    const other = remaining.get(key)
    remaining.delete(key)
    if (!other) {
      differences.push({ label: '仅左栏', entry, paneId: 'left' })
    } else if (entry.isDir !== other.isDir || (!entry.isDir &&
      (entry.size !== other.size || Math.abs(entry.mtimeMs - other.mtimeMs) >= 2000))) {
      differences.push({ label: '属性不同', entry, paneId: 'left' })
    }
  }
  for (const entry of remaining.values()) {
    differences.push({ label: '仅右栏', entry, paneId: 'right' })
  }
  return differences
}

function usePinnedDirectories(workspaceId: string) {
  const [paths, setPaths] = React.useState<readonly string[]>([])
  const [ready, setReady] = React.useState(false)
  const saving = React.useRef(Promise.resolve())

  React.useEffect(() => {
    const controller = new AbortController()
    setReady(false)
    void rpcCall<readonly string[]>('files.prefs.tabs.get', { workspaceId }, { signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted && Array.isArray(result)) setPaths(result)
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setReady(true)
      })
    return () => controller.abort()
  }, [workspaceId])

  const save = (next: readonly string[]): void => {
    setPaths(next)
    saving.current = saving.current.then(async () => {
      try {
        await rpcCall('files.prefs.tabs.set', { workspaceId, paths: next })
      } catch {
        toast({ title: '固定标签保存失败', tone: 'danger' })
      }
    })
  }

  return { paths, ready, save }
}

export function FilesWorkspaceTools(): React.ReactElement {
  const workspaceId = useFilesWorkspaceId()
  const { activePaneId, dualPane } = useFilesLayout()
  const { navigatePane, selectEntry } = useFilesActions()
  const ops = useFilesOps()
  const left = useFilesPane('left')
  const right = useFilesPane('right')
  const active = activePaneId === 'left' ? left : right
  const [staged, setStaged] = React.useState<readonly FileEntry[]>([])
  const [showShelf, setShowShelf] = React.useState(false)
  const [showComparison, setShowComparison] = React.useState(false)
  const [transferring, setTransferring] = React.useState(false)
  const pinned = usePinnedDirectories(workspaceId)
  const activeKey = toPathKey(active.path)
  const activePinned = active.mode === 'directory' && pinned.paths.some(item => toPathKey(item) === activeKey)
  const canCompare = dualPane && left.mode === 'directory' && right.mode === 'directory' &&
    Boolean(left.path && right.path)
  const compareWhenReady = showComparison && canCompare && !left.loading && !right.loading &&
    !left.error && !right.error
  const differences = React.useMemo(
    () => compareWhenReady
      ? compareDirectoryEntries(left.entries, right.entries, left.path.includes('\\'))
      : [],
    [compareWhenReady, left.entries, left.path, right.entries],
  )

  const addStaged = (): void => {
    const entries = new Map(staged.map(entry => [toPathKey(entry.path), entry]))
    const selected = new Set(active.selectedPaths)
    for (const list of [active.entries, ...active.childGroups.map(group => group.entries)]) {
      for (const entry of list) {
        if (selected.has(entry.path)) entries.set(toPathKey(entry.path), entry)
      }
    }
    if (entries.size > MAX_STAGED_FILES) {
      toast({ title: '暂存区最多容纳 200 项', tone: 'neutral' })
      return
    }
    setStaged([...entries.values()])
    setShowShelf(true)
  }

  const transfer = async (mode: 'copy' | 'move'): Promise<void> => {
    if (transferring || active.mode !== 'directory' || active.archiveOnly || !active.path) return
    setTransferring(true)
    try {
      await ops.transferEntriesTo(staged, active.path, mode)
    } finally {
      setTransferring(false)
    }
  }

  return (
    <div className="shrink-0 border-b border-border">
      <div className="flex min-h-8 items-center gap-1 px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {pinned.paths.map(path => {
            const label = path.split(/[\\/]+/).filter(Boolean).at(-1) ?? path
            return (
              <div key={path} className="flex shrink-0 items-center rounded-md bg-muted/50">
                <Button
                  size="xs"
                  variant={active.mode === 'directory' && toPathKey(path) === activeKey ? 'secondary' : 'ghost'}
                  aria-current={active.mode === 'directory' && toPathKey(path) === activeKey ? 'location' : undefined}
                  title={path}
                  className="max-w-40 truncate"
                  onClick={() => void navigatePane(activePaneId, path)}
                >{label}</Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={'取消固定 ' + label}
                  title="取消固定"
                  onClick={() => pinned.save(pinned.paths.filter(item => item !== path))}
                ><X size={12} /></Button>
              </div>
            )
          })}
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={!pinned.ready || active.mode !== 'directory' || !active.path || active.loading ||
              activePinned || pinned.paths.length >= MAX_PINNED_TABS}
            aria-label="固定当前目录标签"
            title="固定当前目录标签"
            onClick={() => pinned.save([...pinned.paths, active.path])}
          ><Pin size={14} /></Button>
        </div>
        <Button size="xs" variant="ghost" disabled={active.selectedPaths.length === 0} onClick={addStaged}>
          加入暂存
        </Button>
        <Button size="xs" variant={showShelf ? 'secondary' : 'ghost'} aria-expanded={showShelf} onClick={() => setShowShelf(value => !value)}>
          <Layers size={14} /> 暂存{staged.length > 0 ? ' ' + staged.length : ''}
        </Button>
        {dualPane ? (
          <Button
            size="xs"
            variant={showComparison ? 'secondary' : 'ghost'}
            disabled={!canCompare}
            aria-expanded={showComparison && canCompare}
            onClick={() => setShowComparison(value => !value)}
          ><GitCompareArrows size={14} /> 对比</Button>
        ) : null}
      </div>
      {showShelf ? (
        <section className="border-t border-border px-3 py-2 text-xs" aria-label="跨目录暂存区">
          {staged.length === 0 ? <p className="text-muted-foreground">选中文件后点击「加入暂存」。</p> : (
            <>
              <ul className="flex max-h-24 flex-wrap gap-1 overflow-auto">
                {staged.map(entry => (
                  <li key={entry.path} title={entry.path} className="flex max-w-56 items-center gap-1 rounded bg-muted px-1.5">
                    <span className="truncate">{entry.name}</span>
                    <Button size="icon-xs" variant="ghost" aria-label={'移出暂存 ' + entry.name} onClick={() => setStaged(values => values.filter(value => value.path !== entry.path))}>
                      <X size={12} />
                    </Button>
                  </li>
                ))}
              </ul>
              <div className="mt-1 flex flex-wrap gap-1">
                <Button size="xs" variant="secondary" disabled={transferring || active.mode !== 'directory' || active.archiveOnly || !active.path} onClick={() => void transfer('copy')}>复制到当前目录</Button>
                <Button size="xs" variant="ghost" disabled={transferring || active.mode !== 'directory' || active.archiveOnly || !active.path || staged.some(isArchiveEntry)} onClick={() => void transfer('move')}>移动到当前目录</Button>
                <Button size="xs" variant="ghost" onClick={() => setStaged([])}>清空暂存</Button>
              </div>
            </>
          )}
        </section>
      ) : null}
      {showComparison && canCompare ? (
        <section className="max-h-40 overflow-auto border-t border-border px-3 py-2 text-xs" aria-label="双栏目录对比">
          {!compareWhenReady ? (
            <p className="text-muted-foreground">{left.error || right.error ? '无法读取目录以进行对比' : '正在加载两栏目录…'}</p>
          ) : (
            <>
              <p className="text-muted-foreground">
                当前层级按名称、类型、大小及修改时间对比 · {differences.length} 项差异
                {left.truncated || right.truncated ? '（仅覆盖已列出的条目）' : ''}
              </p>
              <ul className="mt-1 flex flex-wrap gap-1">
                {differences.slice(0, 80).map(({ label, entry, paneId }) => (
                  <li key={entry.path}>
                    <Button
                      size="xs"
                      variant="ghost"
                      title={entry.path}
                      onClick={() => selectEntry(paneId, entry)}
                    >{label} · {entry.name}</Button>
                  </li>
                ))}
              </ul>
              {differences.length > 80 ? <p className="text-muted-foreground">显示前 80 项差异</p> : null}
            </>
          )}
        </section>
      ) : null}
    </div>
  )
}
