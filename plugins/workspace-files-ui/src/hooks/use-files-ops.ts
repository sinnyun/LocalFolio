import * as React from 'react'
import { rpcCall, rpcCallWithConfirmation } from '@folio/base-contract/rpc'
import { toast } from '@folio/base-ui-kit/client'
import type { FilesState } from '../state/files-state.js'
import type { FilesNavigation } from './use-files-navigation.js'
import type {
  ConflictPolicy,
  FileEntry,
  PaneId,
  PaneState,
  TransferMode,
  TransferPlan,
} from '../types.js'

export interface FilesClipboard {
  readonly mode: 'copy' | 'cut'
  readonly paths: readonly string[]
  readonly sourcePaneId: PaneId
}

export type FilesOpsDialog =
  | {
      readonly kind: 'name'
      readonly mode: 'new-folder' | 'new-file' | 'rename'
      readonly dirPath: string
      readonly targetPath: string | null
      readonly initialName: string
    }
  | { readonly kind: 'delete'; readonly paths: readonly string[]; readonly permanent: boolean }
  | { readonly kind: 'transfer'; readonly plan: TransferPlan }
  | { readonly kind: 'batch-rename'; readonly paths: readonly string[] }
  | { readonly kind: 'properties'; readonly path: string }
  | { readonly kind: 'search'; readonly rootPath: string; readonly initialQuery?: string }

export interface FilesOpsValue {
  readonly clipboard: FilesClipboard | null
  readonly dialog: FilesOpsDialog | null
  closeDialog: () => void
  requestNewFolder: (dirPath?: string) => void
  requestNewFile: (dirPath?: string) => void
  requestRename: (targetPath: string) => void
  requestDelete: (paths: readonly string[], permanent?: boolean) => void
  requestBatchRename: (paths: readonly string[]) => void
  requestProperties: (targetPath: string) => void
  requestSearch: (rootPath?: string, initialQuery?: string) => void
  submitName: (name: string) => Promise<void>
  confirmDelete: () => Promise<void>
  submitTransfer: (policy: ConflictPolicy) => Promise<void>
  submitBatchRename: (pattern: string, startIndex: number) => Promise<void>
  submitSearch: (query: string) => Promise<void>
  copySelection: (paneId: PaneId) => void
  cutSelection: (paneId: PaneId) => void
  pasteInto: (paneId: PaneId, destDir?: string) => Promise<void>
  duplicateSelection: (paneId: PaneId) => Promise<void>
  transferSelectionTo: (paneId: PaneId, destDir: string, mode: TransferMode) => Promise<void>
  transferSelectionViaPicker: (paneId: PaneId, mode: TransferMode) => Promise<void>
  openWithDefault: (targetPath: string) => Promise<void>
  openTerminal: (targetPath: string) => Promise<void>
  clearClipboard: () => void
  currentDirectory: (paneId: PaneId) => string
}

function fileNameOf(targetPath: string): string {
  const index = Math.max(targetPath.lastIndexOf('\\'), targetPath.lastIndexOf('/'))
  return index >= 0 ? targetPath.slice(index + 1) : targetPath
}

function paneDirectory(pane: PaneState, fallback: string): string {
  if (pane.mode === 'directory') return pane.path || fallback
  if (pane.mode === 'search') return pane.searchRoot || pane.path || fallback
  return fallback
}

function describeBlocked(plan: TransferPlan): string {
  return plan.blocked.map(item => item.reason).slice(0, 2).join('；')
}

export function useFilesOps(state: FilesState, navigation: FilesNavigation): FilesOpsValue {
  const {
    panesRef,
    dualPaneRef,
    activePaneIdRef,
    roots,
    setSelectedEntry,
    setPanes,
  } = state
  const { refreshPane, clearSelection, openSearch, selectEntry } = navigation

  const [clipboard, setClipboard] = React.useState<FilesClipboard | null>(null)
  const [dialog, setDialog] = React.useState<FilesOpsDialog | null>(null)

  const homeDir = roots?.homePath || ''

  const refreshOpenPanes = React.useCallback(async () => {
    const paneIds: PaneId[] = dualPaneRef.current ? ['left', 'right'] : ['left']
    await Promise.all(paneIds.map(paneId => refreshPane(paneId).catch(() => {})))
  }, [dualPaneRef, refreshPane])

  const currentDirectory = React.useCallback(
    (paneId: PaneId): string => paneDirectory(panesRef.current[paneId], homeDir),
    [homeDir, panesRef],
  )

  const requestNewFolder = React.useCallback(
    (dirPath?: string) => {
      const base = (dirPath ?? currentDirectory(activePaneIdRef.current)) || homeDir
      setDialog({
        kind: 'name',
        mode: 'new-folder',
        dirPath: base,
        targetPath: null,
        initialName: '新建文件夹',
      })
    },
    [activePaneIdRef, currentDirectory, homeDir],
  )

  const requestNewFile = React.useCallback(
    (dirPath?: string) => {
      const base = (dirPath ?? currentDirectory(activePaneIdRef.current)) || homeDir
      setDialog({
        kind: 'name',
        mode: 'new-file',
        dirPath: base,
        targetPath: null,
        initialName: '新建文本文档.txt',
      })
    },
    [activePaneIdRef, currentDirectory, homeDir],
  )

  const requestRename = React.useCallback((targetPath: string) => {
    setDialog({
      kind: 'name',
      mode: 'rename',
      dirPath: '',
      targetPath,
      initialName: fileNameOf(targetPath),
    })
  }, [])

  const requestDelete = React.useCallback((paths: readonly string[], permanent = false) => {
    if (paths.length === 0) return
    setDialog({ kind: 'delete', paths: [...paths], permanent })
  }, [])

  const requestBatchRename = React.useCallback((paths: readonly string[]) => {
    if (paths.length === 0) return
    setDialog({ kind: 'batch-rename', paths: [...paths] })
  }, [])

  const requestProperties = React.useCallback((targetPath: string) => {
    setDialog({ kind: 'properties', path: targetPath })
  }, [])

  const requestSearch = React.useCallback(
    (rootPath?: string, initialQuery?: string) => {
      const base = (rootPath ?? currentDirectory(activePaneIdRef.current)) || homeDir
      setDialog({
        kind: 'search',
        rootPath: base,
        ...(initialQuery ? { initialQuery } : {}),
      })
    },
    [activePaneIdRef, currentDirectory, homeDir],
  )

  const closeDialog = React.useCallback(() => setDialog(null), [])

  const submitName = React.useCallback(
    async (rawName: string) => {
      const current = dialog
      if (!current || current.kind !== 'name') return
      const name = rawName.trim()
      const paneId = activePaneIdRef.current
      if (current.mode === 'new-folder') {
        const result = await rpcCall<{ entry: FileEntry }>('files.ops.createFolder', {
          dirPath: current.dirPath,
          name,
        })
        toast({ title: '已新建文件夹', description: name, tone: 'success' })
        setDialog(null)
        await refreshOpenPanes()
        selectEntry(paneId, result.entry)
        return
      }
      if (current.mode === 'new-file') {
        const result = await rpcCall<{ entry: FileEntry }>('files.ops.createFile', {
          dirPath: current.dirPath,
          name,
        })
        toast({ title: '已新建文件', description: name, tone: 'success' })
        setDialog(null)
        await refreshOpenPanes()
        selectEntry(paneId, result.entry)
        return
      }
      if (current.targetPath) {
        const oldPath = current.targetPath
        const result = await rpcCall<{ entry: FileEntry; oldPath: string }>('files.ops.rename', {
          path: oldPath,
          newName: name,
        })
        toast({ title: '已重命名', description: name, tone: 'success' })
        setPanes(prev => {
          let changed = false
          const next = { ...prev }
          for (const id of ['left', 'right'] as const) {
            const pane = prev[id]
            if (
              pane.selectedPath === oldPath ||
              pane.selectionAnchor === oldPath ||
              pane.selectedPaths.includes(oldPath)
            ) {
              next[id] = {
                ...pane,
                selectedPath:
                  pane.selectedPath === oldPath ? result.entry.path : pane.selectedPath,
                selectedPaths: pane.selectedPaths.map(path =>
                  path === oldPath ? result.entry.path : path,
                ),
                selectionAnchor:
                  pane.selectionAnchor === oldPath ? result.entry.path : pane.selectionAnchor,
              }
              changed = true
            }
          }
          return changed ? next : prev
        })
        setSelectedEntry(prev => (prev && prev.path === oldPath ? result.entry : prev))
        setDialog(null)
        await refreshOpenPanes()
      }
    },
    [
      activePaneIdRef,
      dialog,
      refreshOpenPanes,
      selectEntry,
      setPanes,
      setSelectedEntry,
    ],
  )

  const confirmDelete = React.useCallback(async () => {
    const current = dialog
    if (!current || current.kind !== 'delete') return
    const paths = [...current.paths]
    if (current.permanent) {
      const result = await rpcCallWithConfirmation<{ deleted: number; failed: string[] }>(
        'files.ops.deletePermanent',
        { paths },
      )
      toast({
        title: `已永久删除 ${result.deleted} 项`,
        description: result.failed.length > 0 ? `${result.failed.length} 项失败` : undefined,
        tone: result.failed.length > 0 ? 'danger' : 'success',
      })
    } else {
      const result = await rpcCall<{ recycled: number; failed: string[] }>(
        'files.ops.recycle',
        { paths },
      )
      toast({
        title: `已移到回收站：${result.recycled} 项`,
        description: result.failed.length > 0 ? `${result.failed.length} 项失败` : undefined,
        tone: result.failed.length > 0 ? 'danger' : 'success',
      })
    }
    setDialog(null)
    setClipboard(prev => (prev && prev.mode === 'cut' ? null : prev))
    clearSelection(activePaneIdRef.current)
    await refreshOpenPanes()
  }, [activePaneIdRef, clearSelection, dialog, refreshOpenPanes])

  const startTransfer = React.useCallback(
    async (
      sources: readonly string[],
      destDir: string,
      mode: TransferMode,
      conflict: ConflictPolicy,
    ) => {
      const result = await rpcCall<{ task: { id: string; title: string } }>(
        'files.ops.transfer',
        { sources, destDir, mode, conflict },
      )
      toast({
        title: mode === 'copy' ? '已加入复制任务' : '已加入移动任务',
        description: `${result.task.title} · 可在任务监控查看进度`,
        tone: 'success',
      })
      setClipboard(prev => (mode === 'move' && prev ? null : prev))
      setDialog(null)
    },
    [],
  )

  const runTransfer = React.useCallback(
    async (sources: readonly string[], destDir: string, mode: TransferMode) => {
      if (sources.length === 0 || !destDir) return
      let plan: TransferPlan
      try {
        plan = await rpcCall<TransferPlan>('files.ops.planTransfer', {
          sources,
          destDir,
          mode,
        })
      } catch (error) {
        toast({
          title: '无法开始复制或移动',
          description: error instanceof Error ? error.message : String(error),
          tone: 'danger',
        })
        return
      }
      if (plan.items.length === 0) {
        toast({
          title: '没有可处理的项',
          description: describeBlocked(plan) || '源路径与目标位置相同，或源路径不存在',
          tone: 'danger',
        })
        return
      }
      if (plan.collisions.length > 0) {
        setDialog({ kind: 'transfer', plan })
        return
      }
      try {
        await startTransfer(
          plan.items.map(item => item.path),
          plan.destDir,
          plan.mode,
          'rename',
        )
      } catch (error) {
        toast({
          title: '加入复制任务失败',
          description: error instanceof Error ? error.message : String(error),
          tone: 'danger',
        })
      }
    },
    [startTransfer],
  )

  const submitTransfer = React.useCallback(
    async (policy: ConflictPolicy) => {
      const current = dialog
      if (!current || current.kind !== 'transfer') return
      await startTransfer(
        current.plan.items.map(item => item.path),
        current.plan.destDir,
        current.plan.mode,
        policy,
      )
    },
    [dialog, startTransfer],
  )

  const submitBatchRename = React.useCallback(
    async (pattern: string, startIndex: number) => {
      const current = dialog
      if (!current || current.kind !== 'batch-rename') return
      const result = await rpcCall<{ renamed: Array<{ oldPath: string; newPath: string }> }>(
        'files.ops.batchRename',
        { paths: current.paths, pattern, startIndex },
      )
      toast({ title: `已重命名 ${result.renamed.length} 项`, tone: 'success' })
      setDialog(null)
      clearSelection(activePaneIdRef.current)
      await refreshOpenPanes()
    },
    [activePaneIdRef, clearSelection, dialog, refreshOpenPanes],
  )

  const submitSearch = React.useCallback(
    async (query: string) => {
      const current = dialog
      if (!current || current.kind !== 'search') return
      const trimmed = query.trim()
      if (!trimmed) return
      const paneId = activePaneIdRef.current
      setDialog(null)
      await openSearch(paneId, current.rootPath, trimmed)
    },
    [activePaneIdRef, dialog, openSearch],
  )

  const copySelection = React.useCallback(
    (paneId: PaneId) => {
      const paths = panesRef.current[paneId].selectedPaths
      if (paths.length === 0) return
      setClipboard({ mode: 'copy', paths, sourcePaneId: paneId })
      toast({ title: `已复制 ${paths.length} 项到剪贴板`, tone: 'neutral' })
    },
    [panesRef],
  )

  const cutSelection = React.useCallback(
    (paneId: PaneId) => {
      const paths = panesRef.current[paneId].selectedPaths
      if (paths.length === 0) return
      setClipboard({ mode: 'cut', paths, sourcePaneId: paneId })
      toast({ title: `已剪切 ${paths.length} 项`, tone: 'neutral' })
    },
    [panesRef],
  )

  const pasteInto = React.useCallback(
    async (paneId: PaneId, destDir?: string) => {
      if (!clipboard) {
        toast({ title: '剪贴板为空', description: '先复制或剪切文件再粘贴', tone: 'neutral' })
        return
      }
      const target = destDir || currentDirectory(paneId)
      await runTransfer(clipboard.paths, target, clipboard.mode === 'cut' ? 'move' : 'copy')
    },
    [clipboard, currentDirectory, runTransfer],
  )

  const duplicateSelection = React.useCallback(
    async (paneId: PaneId) => {
      const paths = panesRef.current[paneId].selectedPaths
      if (paths.length === 0) return
      try {
        const result = await rpcCall<{ created: FileEntry[]; failed: unknown[] }>(
          'files.ops.duplicate',
          { paths },
        )
        toast({
          title: `已创建 ${result.created.length} 个副本`,
          description: result.failed.length > 0 ? `${result.failed.length} 项失败` : undefined,
          tone: result.failed.length > 0 ? 'danger' : 'success',
        })
        await refreshOpenPanes()
      } catch (error) {
        toast({
          title: '创建副本失败',
          description: error instanceof Error ? error.message : String(error),
          tone: 'danger',
        })
      }
    },
    [panesRef, refreshOpenPanes],
  )

  const transferSelectionTo = React.useCallback(
    async (paneId: PaneId, destDir: string, mode: TransferMode) => {
      const paths = panesRef.current[paneId].selectedPaths
      await runTransfer(paths, destDir, mode)
    },
    [panesRef, runTransfer],
  )

  const transferSelectionViaPicker = React.useCallback(
    async (paneId: PaneId, mode: TransferMode) => {
      const paths = panesRef.current[paneId].selectedPaths
      if (paths.length === 0) return
      try {
        const picked = await rpcCall<{
          supported: boolean
          cancelled: boolean
          folderPath: string | null
        }>('files.ops.pickFolder', {
          title: mode === 'copy' ? '复制到文件夹' : '移动到文件夹',
          initialDir: currentDirectory(paneId),
        })
        if (!picked.supported) {
          toast({ title: '当前环境不支持选择文件夹', tone: 'neutral' })
          return
        }
        if (picked.cancelled || !picked.folderPath) return
        await runTransfer(paths, picked.folderPath, mode)
      } catch (error) {
        toast({
          title: '无法选择目标文件夹',
          description: error instanceof Error ? error.message : String(error),
          tone: 'danger',
        })
      }
    },
    [currentDirectory, panesRef, runTransfer],
  )

  const openWithDefault = React.useCallback(async (targetPath: string) => {
    try {
      await rpcCall('files.ops.open', { path: targetPath })
    } catch (error) {
      toast({
        title: '无法用默认程序打开',
        description: error instanceof Error ? error.message : String(error),
        tone: 'danger',
      })
    }
  }, [])

  const openTerminal = React.useCallback(
    async (targetPath: string) => {
      try {
        await rpcCall('files.ops.openTerminal', { path: targetPath })
        toast({ title: '已打开终端', description: targetPath, tone: 'success' })
      } catch (error) {
        toast({
          title: '无法打开终端',
          description: error instanceof Error ? error.message : String(error),
          tone: 'danger',
        })
      }
    },
    [],
  )

  const clearClipboard = React.useCallback(() => setClipboard(null), [])

  return React.useMemo<FilesOpsValue>(
    () => ({
      clipboard,
      dialog,
      closeDialog,
      requestNewFolder,
      requestNewFile,
      requestRename,
      requestDelete,
      requestBatchRename,
      requestProperties,
      requestSearch,
      submitName,
      confirmDelete,
      submitTransfer,
      submitBatchRename,
      submitSearch,
      copySelection,
      cutSelection,
      pasteInto,
      duplicateSelection,
      transferSelectionTo,
      transferSelectionViaPicker,
      openWithDefault,
      openTerminal,
      clearClipboard,
      currentDirectory,
    }),
    [
      clipboard,
      dialog,
      closeDialog,
      requestNewFolder,
      requestNewFile,
      requestRename,
      requestDelete,
      requestBatchRename,
      requestProperties,
      requestSearch,
      submitName,
      confirmDelete,
      submitTransfer,
      submitBatchRename,
      submitSearch,
      copySelection,
      cutSelection,
      pasteInto,
      duplicateSelection,
      transferSelectionTo,
      transferSelectionViaPicker,
      openWithDefault,
      openTerminal,
      clearClipboard,
      currentDirectory,
    ],
  )
}
