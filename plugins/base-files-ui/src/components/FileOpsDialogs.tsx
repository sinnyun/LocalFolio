import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  cn,
} from '@folio/base-ui-kit/client'
import { Loader2, ShieldAlert } from 'lucide-react'
import { useFilesOps } from '../context.js'
import type { FilesOpsDialog } from '../hooks/use-files-ops.js'
import { categoryLabel, formatBytes, formatDateTime } from '../format.js'
import type { ConflictPolicy, FileEntry, TransferPlan } from '../types.js'

interface PropertiesResult {
  readonly entry: FileEntry
  readonly resolvedPath: string
  readonly readonly: boolean
  readonly folderStats: {
    readonly bytes: number
    readonly files: number
    readonly folders: number
    readonly truncated: boolean
  } | null
}

function fileNameOf(targetPath: string): string {
  const index = Math.max(targetPath.lastIndexOf('\\'), targetPath.lastIndexOf('/'))
  return index >= 0 ? targetPath.slice(index + 1) : targetPath
}

function splitName(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return { stem: name, ext: '' }
  return { stem: name.slice(0, dot), ext: name.slice(dot) }
}

function previewBatchName(pattern: string, targetPath: string, index: number): string {
  const baseName = fileNameOf(targetPath)
  const { stem, ext } = splitName(baseName)
  const parent = fileNameOf(targetPath.slice(0, targetPath.length - baseName.length - 1))
  const now = new Date()
  return pattern
    .replaceAll('{name}', stem)
    .replaceAll('{ext}', ext.startsWith('.') ? ext.slice(1) : ext)
    .replaceAll('{parent}', parent)
    .replaceAll(
      '{date}',
      `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`,
    )
    .replaceAll('{nnn}', String(index).padStart(3, '0'))
    .replaceAll('{nn}', String(index).padStart(2, '0'))
    .replaceAll('{n}', String(index))
}

function DialogShell({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  marker,
  wide,
}: {
  readonly open: boolean
  readonly onClose: () => void
  readonly title: string
  readonly description?: React.ReactNode
  readonly children: React.ReactNode
  readonly footer: React.ReactNode
  readonly marker: string
  readonly wide?: boolean
}): React.ReactElement {
  return (
    <Dialog open={open} onOpenChange={value => (!value ? onClose() : undefined)}>
      <DialogContent
        data-lf-file-ops-dialog={marker}
        className={cn(wide ? 'sm:max-w-2xl' : 'sm:max-w-md')}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {children}
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function NameDialog({
  dialog,
  onClose,
}: {
  readonly dialog: Extract<FilesOpsDialog, { kind: 'name' }>
  readonly onClose: () => void
}): React.ReactElement {
  const ops = useFilesOps()
  const [name, setName] = React.useState(dialog.initialName)
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const title =
    dialog.mode === 'new-folder'
      ? '新建文件夹'
      : dialog.mode === 'new-file'
        ? '新建文件'
        : '重命名'
  const submitting = React.useRef(false)

  const submit = async (): Promise<void> => {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setError(null)
    try {
      await ops.submitName(name)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <DialogShell
      open
      onClose={onClose}
      title={title}
      description={
        dialog.mode === 'rename'
          ? `原名称：${fileNameOf(dialog.targetPath ?? '')}`
          : `位置：${dialog.dirPath}`
      }
      marker="name"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button
            data-lf-ops-name-submit=""
            onClick={() => void submit()}
            disabled={busy || !name.trim()}
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : null}
            {dialog.mode === 'rename' ? '重命名' : '创建'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-2"
        onSubmit={event => {
          event.preventDefault()
          void submit()
        }}
      >
        <Input
          data-lf-ops-name-input=""
          autoFocus
          value={name}
          onFocus={event => event.currentTarget.select()}
          onChange={event => setName(event.target.value)}
          aria-label="名称"
        />
        {error ? (
          <p data-lf-ops-name-error="" className="text-xs text-destructive">
            {error}
          </p>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            名称不能包含 &lt; &gt; : &quot; / \ | ? *，也不能是系统保留名。
          </p>
        )}
      </form>
    </DialogShell>
  )
}

function DeleteDialog({
  dialog,
  onClose,
}: {
  readonly dialog: Extract<FilesOpsDialog, { kind: 'delete' }>
  readonly onClose: () => void
}): React.ReactElement {
  const ops = useFilesOps()
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const names = dialog.paths.map(fileNameOf)

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await ops.confirmDelete()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogShell
      open
      onClose={onClose}
      title={dialog.permanent ? '永久删除' : '移到回收站'}
      description={
        dialog.permanent
          ? '永久删除无法撤销，文件不会进入系统回收站。'
          : '删除后可随时从系统回收站还原。'
      }
      marker="delete"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button
            variant={dialog.permanent ? 'destructive' : 'default'}
            data-lf-ops-delete-confirm=""
            onClick={() => void submit()}
            disabled={busy}
          >
            <ShieldAlert size={13} />
            {dialog.permanent ? '永久删除' : '移到回收站'}
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-xs">
        <p className="font-medium text-foreground">
          将处理 {dialog.paths.length} 项：
        </p>
        <ul className="max-h-40 space-y-1 overflow-y-auto rounded border border-border bg-muted/30 p-2">
          {names.slice(0, 12).map((name, index) => (
            <li key={`${name}-${index}`} className="truncate font-mono text-[11px]">
              {name}
            </li>
          ))}
          {names.length > 12 ? (
            <li className="text-muted-foreground">… 以及另外 {names.length - 12} 项</li>
          ) : null}
        </ul>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </div>
    </DialogShell>
  )
}

function TransferDialog({
  plan,
  onClose,
}: {
  readonly plan: TransferPlan
  readonly onClose: () => void
}): React.ReactElement {
  const ops = useFilesOps()
  const [policy, setPolicy] = React.useState<ConflictPolicy>('rename')
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const actionLabel = plan.mode === 'copy' ? '复制' : '移动'

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await ops.submitTransfer(policy)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogShell
      open
      onClose={onClose}
      wide
      title={`${actionLabel}时遇到同名项`}
      description={`${plan.collisions.length} 项与目标文件夹中的已有内容同名，请选择处理方式。`}
      marker="transfer"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button data-lf-ops-transfer-confirm="" onClick={() => void submit()} disabled={busy}>
            {actionLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{plan.items.length} 项</Badge>
          <Badge variant="secondary">{plan.complete ? formatBytes(plan.totalBytes) : '大小将在任务中统计'}</Badge>
          <Badge variant="secondary">{plan.totalFiles} 个文件</Badge>
          <Badge variant="secondary">目标：{plan.destDir}</Badge>
        </div>
        <ul className="max-h-40 space-y-1 overflow-y-auto rounded border border-border bg-muted/30 p-2">
          {plan.collisions.slice(0, 12).map(item => (
            <li key={item.sourcePath} className="truncate font-mono text-[11px]">
              {fileNameOf(item.sourcePath)}
            </li>
          ))}
          {plan.collisions.length > 12 ? (
            <li className="text-muted-foreground">… 以及另外 {plan.collisions.length - 12} 项</li>
          ) : null}
        </ul>
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-muted-foreground">同名项处理</span>
          <Select value={policy} onValueChange={value => setPolicy(value as ConflictPolicy)}>
            <SelectTrigger size="sm" className="h-8 flex-1" data-lf-ops-conflict-policy="">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="pointer-events-auto">
              <SelectItem value="rename">保留两者（自动改名）</SelectItem>
              <SelectItem value="skip">跳过同名项</SelectItem>
              <SelectItem value="overwrite">覆盖并替换同名项</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {policy === 'overwrite' ? (
          <p className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive">
            覆盖会先删除目标位置的同名文件或文件夹，无法撤销。
          </p>
        ) : null}
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </div>
    </DialogShell>
  )
}

function BatchRenameDialog({
  paths,
  onClose,
}: {
  readonly paths: readonly string[]
  readonly onClose: () => void
}): React.ReactElement {
  const ops = useFilesOps()
  const [pattern, setPattern] = React.useState('{name} ({nn})')
  const [startIndex, setStartIndex] = React.useState(1)
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)

  const previews = React.useMemo(
    () =>
      paths.slice(0, 6).map((targetPath, index) => ({
        from: fileNameOf(targetPath),
        to: previewBatchName(pattern, targetPath, startIndex + index),
      })),
    [paths, pattern, startIndex],
  )

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await ops.submitBatchRename(pattern, startIndex)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogShell
      open
      onClose={onClose}
      wide
      title={`批量重命名 ${paths.length} 项`}
      description="占位符：{name} 原主名、{ext} 扩展名、{n}/{nn}/{nnn} 序号、{date} 日期、{parent} 上级目录名。"
      marker="batch-rename"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button
            data-lf-ops-batch-rename-submit=""
            onClick={() => void submit()}
            disabled={busy || !pattern.trim()}
          >
            重命名
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        <div className="flex items-center gap-2">
          <Input
            data-lf-ops-batch-pattern=""
            value={pattern}
            onChange={event => setPattern(event.target.value)}
            aria-label="重命名模板"
            className="h-8 font-mono"
          />
          <Input
            type="number"
            min={1}
            value={startIndex}
            onChange={event => setStartIndex(Math.max(1, Number(event.target.value) || 1))}
            aria-label="起始序号"
            className="h-8 w-20"
          />
        </div>
        <div className="rounded border border-border bg-muted/30 p-2">
          <div className="mb-1 text-[11px] font-medium text-muted-foreground">预览</div>
          <ul className="space-y-0.5">
            {previews.map(item => (
              <li key={item.from} className="truncate font-mono text-[11px]">
                {item.from} → {item.to || '（空）'}
              </li>
            ))}
          </ul>
        </div>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </div>
    </DialogShell>
  )
}

function PropertiesDialog({
  targetPath,
  onClose,
}: {
  readonly targetPath: string
  readonly onClose: () => void
}): React.ReactElement {
  const [result, setResult] = React.useState<PropertiesResult | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [busyStats, setBusyStats] = React.useState(false)
  const [busyHash, setBusyHash] = React.useState(false)
  const [hash, setHash] = React.useState<string | null>(null)

  React.useEffect(() => {
    let cancelled = false
    setResult(null)
    setError(null)
    setHash(null)
    void rpcCall<PropertiesResult>('files.ops.properties', { path: targetPath })
      .then(value => {
        if (!cancelled) setResult(value)
      })
      .catch(err => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [targetPath])

  const loadFolderStats = async (): Promise<void> => {
    setBusyStats(true)
    try {
      const value = await rpcCall<PropertiesResult>('files.ops.properties', {
        path: targetPath,
        includeFolderStats: true,
      })
      setResult(value)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyStats(false)
    }
  }

  const loadHash = async (): Promise<void> => {
    setBusyHash(true)
    try {
      const value = await rpcCall<{ hash: string; algorithm: string }>('files.ops.hash', {
        path: targetPath,
        algorithm: 'sha256',
      })
      setHash(`${value.algorithm}: ${value.hash}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyHash(false)
    }
  }

  const entry = result?.entry

  return (
    <DialogShell
      open
      onClose={onClose}
      title="属性"
      description={fileNameOf(targetPath)}
      marker="properties"
      wide
      footer={
        <Button variant="ghost" onClick={onClose}>
          关闭
        </Button>
      }
    >
      {entry ? (
        <div className="space-y-3 text-xs">
          <dl className="grid grid-cols-[88px_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-muted-foreground">类型</dt>
            <dd>{categoryLabel(entry.category)} · {entry.mime}</dd>
            <dt className="text-muted-foreground">大小</dt>
            <dd className="tabular-nums">{formatBytes(entry.size)}（{entry.size.toLocaleString()} 字节）</dd>
            <dt className="text-muted-foreground">修改时间</dt>
            <dd className="tabular-nums">{formatDateTime(entry.mtimeMs)}</dd>
            <dt className="text-muted-foreground">创建时间</dt>
            <dd className="tabular-nums">{formatDateTime(entry.ctimeMs)}</dd>
            <dt className="text-muted-foreground">属性</dt>
            <dd className="flex flex-wrap gap-1">
              <Badge variant="outline">{result?.readonly ? '只读' : '可写'}</Badge>
              {entry.isHidden ? <Badge variant="secondary">隐藏</Badge> : null}
              {entry.isSymlink ? <Badge variant="secondary">符号链接</Badge> : null}
            </dd>
            <dt className="text-muted-foreground">完整路径</dt>
            <dd className="select-all break-all font-mono text-[11px]">
              {result?.resolvedPath ?? entry.path}
            </dd>
          </dl>

          {entry.isDir ? (
            <div className="space-y-2 rounded border border-border bg-muted/30 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-muted-foreground">文件夹用量</span>
                <Button
                  variant="outline"
                  size="xs"
                  data-lf-ops-folder-stats=""
                  onClick={() => void loadFolderStats()}
                  disabled={busyStats}
                >
                  {busyStats ? '计算中…' : result?.folderStats ? '重新计算' : '计算大小'}
                </Button>
              </div>
              {result?.folderStats ? (
                <p className="tabular-nums">
                  {formatBytes(result.folderStats.bytes)} · {result.folderStats.files} 个文件 ·{' '}
                  {result.folderStats.folders} 个文件夹
                  {result.folderStats.truncated ? '（扫描已截断）' : ''}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2 rounded border border-border bg-muted/30 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-muted-foreground">SHA-256 校验值</span>
                <Button
                  variant="outline"
                  size="xs"
                  data-lf-ops-hash=""
                  onClick={() => void loadHash()}
                  disabled={busyHash}
                >
                  {busyHash ? '计算中…' : '计算'}
                </Button>
              </div>
              {hash ? <p className="select-all break-all font-mono text-[10px]">{hash}</p> : null}
            </div>
          )}
          <Separator />
          <p className="text-[11px] text-muted-foreground">
            文件夹用量与文件校验值按需计算，大目录会在扫描上限处截断。
          </p>
        </div>
      ) : error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 size={14} className="animate-spin" />
          读取属性中…
        </div>
      )}
    </DialogShell>
  )
}

function SearchDialog({
  rootPath,
  initialQuery,
  onClose,
}: {
  readonly rootPath: string
  readonly initialQuery?: string
  readonly onClose: () => void
}): React.ReactElement {
  const ops = useFilesOps()
  const [query, setQuery] = React.useState(initialQuery ?? '')
  const [scope, setScope] = React.useState<'directory' | 'recursive'>('recursive')
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await ops.submitSearch(query, scope)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogShell
      open
      onClose={onClose}
      title="在文件夹中搜索"
      description={rootPath}
      marker="search"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button
            data-lf-ops-search-submit=""
            onClick={() => void submit()}
            disabled={busy || !query.trim()}
          >
            搜索
          </Button>
        </>
      }
    >
      <form
        className="space-y-2"
        onSubmit={event => {
          event.preventDefault()
          void submit()
        }}
      >
        <label className="flex items-center gap-2 text-sm">
          搜索范围
          <select
            className="rounded-md border border-border bg-background px-2 py-1"
            value={scope}
            onChange={event => setScope(event.target.value === 'directory' ? 'directory' : 'recursive')}
          >
            <option value="directory">本目录</option>
            <option value="recursive">含子目录</option>
          </select>
        </label>
        <Input
          data-lf-ops-search-input=""
          autoFocus
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder={scope === 'recursive' ? '文件名关键词；支持 * 与 ?，-词 表示排除' : '输入文件名关键词'}
          aria-label="搜索关键词"
        />
        <p className="text-[11px] text-muted-foreground">
          递归搜索当前文件夹；结果上限 400 条、扫描上限 4 万项、最长约 3.5 秒。
        </p>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </form>
    </DialogShell>
  )
}

export function FileOpsDialogs(): React.ReactElement | null {
  const ops = useFilesOps()
  const dialog = ops.dialog
  if (!dialog) return null

  switch (dialog.kind) {
    case 'name':
      return <NameDialog key={`${dialog.mode}:${dialog.targetPath ?? dialog.dirPath}`} dialog={dialog} onClose={ops.closeDialog} />
    case 'delete':
      return <DeleteDialog dialog={dialog} onClose={ops.closeDialog} />
    case 'transfer':
      return <TransferDialog plan={dialog.plan} onClose={ops.closeDialog} />
    case 'batch-rename':
      return <BatchRenameDialog paths={dialog.paths} onClose={ops.closeDialog} />
    case 'properties':
      return <PropertiesDialog targetPath={dialog.path} onClose={ops.closeDialog} />
    case 'search':
      return (
        <SearchDialog
          rootPath={dialog.rootPath}
          initialQuery={dialog.initialQuery}
          onClose={ops.closeDialog}
        />
      )
    default:
      return null
  }
}
