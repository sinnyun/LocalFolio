import fsp from 'node:fs/promises'

/**
 * 失效探测：把「哪些标记的文件夹已经不在」这件事做成**永不挂住**的操作。
 *
 * 三条硬约束（用户明确要求，见 `spec.md` §8）：
 * - 单个 `stat` 最多 2000ms；
 * - 同时在飞的 `stat` 不超过 8 个；
 * - 整批总预算 5000ms，到点即返回，没探测完的项标 `checkTimedOut`。
 *
 * 这三条一起才能保证「挂了一个不响应的网络驱动器」时工作区仍能秒开。
 */
export const LIVENESS_STAT_TIMEOUT_MS = 2000
export const LIVENESS_CONCURRENCY = 8
export const LIVENESS_TOTAL_BUDGET_MS = 5000

export type MissingReason = 'not-found' | 'not-a-directory' | 'error'

export interface DirectoryLiveness {
  readonly missing: boolean
  readonly reason?: MissingReason
  readonly message?: string
  readonly timedOut?: boolean
}

export interface ProbeOptions {
  readonly statTimeoutMs?: number
  readonly concurrency?: number
  readonly totalBudgetMs?: number
  /** 测试注入点：默认用 `fsp.stat`。 */
  readonly stat?: (targetPath: string) => Promise<{ isDirectory(): boolean }>
}

class StatTimeout extends Error {}

function statWithTimeout(
  targetPath: string,
  stat: (targetPath: string) => Promise<{ isDirectory(): boolean }>,
  timeoutMs: number,
): Promise<{ isDirectory(): boolean }> {
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new StatTimeout())
    }, timeoutMs)
    // 计时器不该拖住进程退出（测试与 5s 预算都依赖这一点）。
    if (typeof timer.unref === 'function') timer.unref()

    stat(targetPath).then(
      result => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(result)
      },
      (error: unknown) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function toLiveness(error: unknown): DirectoryLiveness {
  if (error instanceof StatTimeout) {
    return { missing: false, timedOut: true }
  }
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === 'ENOENT' || code === 'ENOTDIR') {
    return { missing: true, reason: 'not-found' }
  }
  const message = error instanceof Error ? error.message : String(error)
  return { missing: true, reason: 'error', message }
}

/**
 * 并发探测一批目录。返回值恒为每个入参都有的 Map——没有结果就是 `checkTimedOut`。
 */
export async function probeDirectories(
  targets: readonly string[],
  options: ProbeOptions = {},
): Promise<Map<string, DirectoryLiveness>> {
  const statTimeoutMs = options.statTimeoutMs ?? LIVENESS_STAT_TIMEOUT_MS
  const concurrency = Math.max(1, options.concurrency ?? LIVENESS_CONCURRENCY)
  const totalBudgetMs = options.totalBudgetMs ?? LIVENESS_TOTAL_BUDGET_MS
  const stat = options.stat ?? (targetPath => fsp.stat(targetPath))

  const results = new Map<string, DirectoryLiveness>()
  if (targets.length === 0) return results

  const deadline = Date.now() + totalBudgetMs
  let cursor = 0

  async function worker(): Promise<void> {
    for (;;) {
      const index = cursor
      cursor += 1
      if (index >= targets.length) return

      const targetPath = targets[index]!
      if (Date.now() >= deadline) {
        results.set(targetPath, { missing: false, timedOut: true })
        continue
      }

      const remaining = deadline - Date.now()
      const budget = Math.max(1, Math.min(statTimeoutMs, remaining))
      try {
        const stats = await statWithTimeout(targetPath, stat, budget)
        results.set(
          targetPath,
          stats.isDirectory() ? { missing: false } : { missing: true, reason: 'not-a-directory' },
        )
      } catch (error) {
        const liveness = toLiveness(error)
        // 预算被耗尽导致的超时也算「没能确认」，不是「不存在」。
        results.set(targetPath, liveness)
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, worker))
  return results
}
