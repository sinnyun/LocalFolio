import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import {
  TREE_EXPAND_BUDGET_MS,
  TREE_EXPAND_MAX_DIRS,
  TREE_LAYER_CONCURRENCY,
  TREE_MAX_RENDERED_NODES,
  isAbortError,
  layerSignal,
} from '../limits.js'
import type { DirectoryEntry } from '../types.js'

export type TreeFailure = 'timeout' | 'error'

export interface ProjectTreeApi {
  readonly children: ReadonlyMap<string, readonly DirectoryEntry[]>
  readonly loading: ReadonlySet<string>
  readonly failures: ReadonlyMap<string, TreeFailure>
  readonly expanded: ReadonlySet<string>
  readonly expandingAll: boolean
  readonly expandProgress: number
  readonly expandNotice: string | null
  readonly renderedNodeCount: number
  readonly truncated: boolean
  toggle(path: string): void
  expandAll(): void
  cancelExpandAll(): void
  revealPath(path: string): Promise<void>
}

interface Options {
  readonly rootPath: string | null
  /** 默认展开的层级数（根算第 0 层）。 */
  readonly initialDepth?: number
  readonly showHidden?: boolean
}

/** 简单信号量：并发上限内跑完一整批任务，任何单个失败都不影响其它项。 */
async function runPool<T>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      await run(items[index]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

/**
 * 项目文件树：默认展开两层、更深懒加载、另给带保护的「全部展开」。
 *
 * 三条边界都写死在 `limits.ts`：单层 3s、并发 4、全展开 2000 目录 / 20s 预算；
 * 超时只标记该分支，不阻塞整棵树。
 */
export function useProjectTree(options: Options): ProjectTreeApi {
  const { rootPath, initialDepth = 2, showHidden = false } = options

  const [children, setChildren] = React.useState<Map<string, readonly DirectoryEntry[]>>(
    () => new Map(),
  )
  const [loading, setLoading] = React.useState<Set<string>>(() => new Set())
  const [failures, setFailures] = React.useState<Map<string, TreeFailure>>(() => new Map())
  const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set())
  const [expandingAll, setExpandingAll] = React.useState(false)
  const [expandProgress, setExpandProgress] = React.useState(0)
  const [expandNotice, setExpandNotice] = React.useState<string | null>(null)

  // 每次换项目就换一代：迟到的响应写不进来。
  const generationRef = React.useRef(0)
  const loadingRef = React.useRef<Set<string>>(new Set())
  const childrenRef = React.useRef<Map<string, readonly DirectoryEntry[]>>(new Map())
  const cancelRef = React.useRef(false)

  const reset = React.useCallback(() => {
    generationRef.current += 1
    cancelRef.current = true
    loadingRef.current = new Set()
    childrenRef.current = new Map()
    setChildren(new Map())
    setLoading(new Set())
    setFailures(new Map())
    setExpanded(new Set())
    setExpandingAll(false)
    setExpandProgress(0)
    setExpandNotice(null)
  }, [])

  const loadLayer = React.useCallback(
    async (dirPath: string, generation: number): Promise<readonly DirectoryEntry[] | null> => {
      if (childrenRef.current.has(dirPath)) return childrenRef.current.get(dirPath) ?? []
      if (loadingRef.current.has(dirPath)) return null
      loadingRef.current.add(dirPath)
      setLoading(previous => new Set(previous).add(dirPath))

      try {
        const result = await rpcCall<{ children: readonly DirectoryEntry[] }>(
          'files.tree',
          { path: dirPath, showHidden },
          { signal: layerSignal() },
        )
        if (generation !== generationRef.current) return null
        const next = new Map(childrenRef.current)
        next.set(dirPath, result.children)
        childrenRef.current = next
        setChildren(next)
        return result.children
      } catch (error) {
        if (generation !== generationRef.current) return null
        const failure: TreeFailure = isAbortError(error) ? 'timeout' : 'error'
        setFailures(previous => new Map(previous).set(dirPath, failure))
        return null
      } finally {
        loadingRef.current.delete(dirPath)
        if (generation === generationRef.current) {
          setLoading(previous => {
            if (!previous.has(dirPath)) return previous
            const next = new Set(previous)
            next.delete(dirPath)
            return next
          })
        }
      }
    },
    [showHidden],
  )

  // 换项目：重置并展开到默认层级。
  React.useEffect(() => {
    if (rootPath === null || rootPath === '') {
      reset()
      return
    }
    reset()
    cancelRef.current = false
    const generation = generationRef.current
    setExpanded(new Set([rootPath]))

    void (async () => {
      let frontier: string[] = [rootPath]
      for (let depth = 1; depth <= initialDepth; depth += 1) {
        const next: string[] = []
        await runPool(frontier, TREE_LAYER_CONCURRENCY, async dirPath => {
          const entries = await loadLayer(dirPath, generation)
          if (entries === null) return
          for (const entry of entries) {
            if (entry.hasSubdirs) next.push(entry.path)
          }
        })
        if (generation !== generationRef.current) return
        // 刚加载完的这一批父节点已经展开；最后一层只负责「显示出来」，不再往下展开。
        if (depth === initialDepth) return
        if (next.length === 0) return
        const reveal = new Set(next)
        setExpanded(previous => {
          const merged = new Set(previous)
          for (const path of reveal) merged.add(path)
          return merged
        })
        frontier = next
      }
    })()
  }, [rootPath, initialDepth, loadLayer, reset])

  const toggle = React.useCallback(
    (dirPath: string) => {
      setExpanded(previous => {
        const next = new Set(previous)
        if (next.has(dirPath)) {
          next.delete(dirPath)
          return next
        }
        next.add(dirPath)
        void loadLayer(dirPath, generationRef.current)
        return next
      })
    },
    [loadLayer],
  )

  const cancelExpandAll = React.useCallback(() => {
    cancelRef.current = true
    setExpandingAll(false)
  }, [])

  const expandAll = React.useCallback(() => {
    if (rootPath === null || rootPath === '') return
    cancelRef.current = false
    setExpandingAll(true)
    setExpandProgress(0)
    setExpandNotice(null)
    const generation = generationRef.current
    const deadline = Date.now() + TREE_EXPAND_BUDGET_MS

    void (async () => {
      let visited = 0
      let frontier: string[] = [rootPath]
      let stoppedByBudget = false
      let stoppedByCap = false

      while (frontier.length > 0) {
        if (cancelRef.current || generation !== generationRef.current) return
        if (Date.now() > deadline) {
          stoppedByBudget = true
          break
        }

        const next: string[] = []
        await runPool(frontier, TREE_LAYER_CONCURRENCY, async dirPath => {
          if (visited >= TREE_EXPAND_MAX_DIRS) {
            stoppedByCap = true
            return
          }
          if (Date.now() > deadline) {
            stoppedByBudget = true
            return
          }
          visited += 1
          const entries = await loadLayer(dirPath, generation)
          if (entries === null) return
          for (const entry of entries) {
            if (entry.hasSubdirs) next.push(entry.path)
          }
        })

        if (generation !== generationRef.current) return
        setExpandProgress(visited)
        setExpanded(previous => {
          const merged = new Set(previous)
          for (const path of frontier) merged.add(path)
          return merged
        })
        if (visited >= TREE_EXPAND_MAX_DIRS) {
          stoppedByCap = true
          break
        }
        frontier = next
      }

      if (generation !== generationRef.current) return
      setExpandingAll(false)
      if (stoppedByCap) {
        setExpandNotice(`已展开前 ${TREE_EXPAND_MAX_DIRS} 个目录`)
      } else if (stoppedByBudget) {
        setExpandNotice(`展开未完成，已完成 ${visited} 个目录`)
      }
    })()
  }, [loadLayer, rootPath])

  /** 让树展开到某个已存在的路径（用于「在树中定位当前目录」）。 */
  const revealPath = React.useCallback(
    async (targetPath: string) => {
      if (rootPath === null) return
      const root = rootPath.replace(/[\\/]+$/, '')
      const normalizedTarget = targetPath.replace(/[\\/]+$/, '')
      if (!normalizedTarget.toLowerCase().startsWith(root.toLowerCase())) return
      const relative = normalizedTarget.slice(root.length).replace(/^[\\/]+/, '')
      if (relative === '') return

      const segments = relative.split(/[\\/]/).filter(Boolean)
      let current = root
      const generation = generationRef.current
      for (const segment of segments) {
        const entries = await loadLayer(current, generation)
        if (entries === null) return
        const match = entries.find(entry => entry.name.toLowerCase() === segment.toLowerCase())
        if (!match || !match.hasSubdirs) return
        current = match.path
        setExpanded(previous => new Set(previous).add(current))
      }
    },
    [loadLayer, rootPath],
  )

  const renderedNodeCount = React.useMemo(() => {
    if (rootPath === null) return 0
    let total = 0
    const stack: string[] = [rootPath]
    const seen = new Set<string>()
    while (stack.length > 0 && total <= TREE_MAX_RENDERED_NODES) {
      const current = stack.pop()!
      if (seen.has(current)) continue
      seen.add(current)
      const entries = children.get(current)
      if (!entries) continue
      total += entries.length
      if (expanded.has(current)) {
        for (const entry of entries) {
          if (entry.hasSubdirs) stack.push(entry.path)
        }
      }
    }
    return total
  }, [children, expanded, rootPath])

  return {
    children,
    loading,
    failures,
    expanded,
    expandingAll,
    expandProgress,
    expandNotice,
    renderedNodeCount,
    truncated: renderedNodeCount > TREE_MAX_RENDERED_NODES,
    toggle,
    expandAll,
    cancelExpandAll,
    revealPath,
  }
}
