import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import { toast } from '@folio/base-ui-kit/client'
import { isAbortError, requestSignal } from '../limits.js'
import type { ActiveProjectView, ActiveProjectsListResult } from '../types.js'

export interface ActiveProjectsState {
  readonly projects: readonly ActiveProjectView[]
  readonly anyCheckTimedOut: boolean
  readonly lastSelectedPath: string | null
  readonly loading: boolean
  readonly error: string | null
}

export interface ActiveProjectsApi extends ActiveProjectsState {
  refresh(): Promise<void>
  select(path: string | null): Promise<void>
  addFromPicker(): Promise<void>
  rename(path: string, displayName: string): Promise<boolean>
  relink(path: string): Promise<boolean>
  remove(path: string): Promise<boolean>
}

interface Options {
  /**
   * 列表加载完成后的恢复钩子。参数是 Host 记住的 `lastSelectedPath`，
   * 可能已失效——由调用方决定要不要采用。
   */
  readonly onRestore?: (path: string | null) => void
}

/**
 * 进行中项目的列表与增删改。
 *
 * 每个写动作都是「请求成功 → 重新列一遍」；不做乐观更新，因为列表本身带失效探测，
 * 乐观结果会跟探测结论打架。列表请求统一带 `AbortSignal.timeout(8s)`。
 */
export function useActiveProjects(options: Options = {}): ActiveProjectsApi {
  const [state, setState] = React.useState<ActiveProjectsState>({
    projects: [],
    anyCheckTimedOut: false,
    lastSelectedPath: null,
    loading: true,
    error: null,
  })

  const onRestoreRef = React.useRef(options.onRestore)
  onRestoreRef.current = options.onRestore
  const restoredRef = React.useRef(false)

  const refresh = React.useCallback(async () => {
    try {
      const result = await rpcCall<ActiveProjectsListResult>(
        'active.projects.list',
        {},
        { signal: requestSignal() },
      )
      setState({
        projects: result.projects,
        anyCheckTimedOut: result.anyCheckTimedOut,
        lastSelectedPath: result.lastSelectedPath,
        loading: false,
        error: null,
      })
      if (!restoredRef.current) {
        restoredRef.current = true
        const restore = onRestoreRef.current
        if (restore) restore(result.lastSelectedPath)
      }
    } catch (error) {
      setState(previous => ({
        ...previous,
        loading: false,
        error: isAbortError(error) ? '读取进行中项目超时' : '读取进行中项目失败',
      }))
    }
  }, [])

  React.useEffect(() => {
    void refresh()
  }, [refresh])

  const runWrite = React.useCallback(
    async (label: string, run: () => Promise<unknown>): Promise<boolean> => {
      try {
        await run()
        await refresh()
        return true
      } catch (error) {
        toast({ title: isAbortError(error) ? `${label}超时` : `${label}失败`, tone: 'danger' })
        return false
      }
    },
    [refresh],
  )

  const select = React.useCallback(async (path: string | null) => {
    try {
      await rpcCall('active.projects.select', { path }, { signal: requestSignal() })
    } catch {
      // 记住选中只是顺手的持久化，失败不该打断用户。
    }
  }, [])

  const addFromPicker = React.useCallback(async () => {
    let picked: { folderPath: string | null } | null = null
    try {
      picked = await rpcCall<{ folderPath: string | null }>(
        'active.projects.pickFolder',
        {},
        { signal: requestSignal() },
      )
    } catch (error) {
      toast({ title: isAbortError(error) ? '选择文件夹超时' : '无法打开文件夹选择框', tone: 'danger' })
      return
    }
    if (!picked?.folderPath) return
    await runWrite('添加项目', () =>
      rpcCall('active.projects.add', { path: picked.folderPath }, { signal: requestSignal() }),
    )
  }, [runWrite])

  const rename = React.useCallback(
    (path: string, displayName: string) =>
      runWrite('重命名', () =>
        rpcCall('active.projects.rename', { path, displayName }, { signal: requestSignal() }),
      ),
    [runWrite],
  )

  const relink = React.useCallback(
    async (path: string) => {
      let picked: { folderPath: string | null } | null = null
      try {
        picked = await rpcCall<{ folderPath: string | null }>(
          'active.projects.pickFolder',
          {},
          { signal: requestSignal() },
        )
      } catch (error) {
        toast({ title: isAbortError(error) ? '选择文件夹超时' : '无法打开文件夹选择框', tone: 'danger' })
        return false
      }
      if (!picked?.folderPath) return false
      return runWrite('重新链接', () =>
        rpcCall(
          'active.projects.relink',
          { path, newPath: picked.folderPath },
          { signal: requestSignal() },
        ),
      )
    },
    [runWrite],
  )

  const remove = React.useCallback(
    (path: string) =>
      runWrite('移除项目', () =>
        rpcCall('active.projects.remove', { path }, { signal: requestSignal() }),
      ),
    [runWrite],
  )

  return { ...state, refresh, select, addFromPicker, rename, relink, remove }
}
