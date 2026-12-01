/**
 * 所有出站请求的硬边界。
 *
 * 用户要求「所有功能运行、后台运行的代码都要有时间限制，避免卡死」——这个文件是那条
 * 要求在这两个工作区里的唯一落点：任何 `rpcCall` 都必须带这里的 signal。
 */
export const RPC_TIMEOUT_MS = 8000
export const TREE_LAYER_TIMEOUT_MS = 3000
export const TREE_LAYER_CONCURRENCY = 4
/** 「全部展开」的目录数上限：超过就停并提示，避免把主线程铺成几千个节点。 */
export const TREE_EXPAND_MAX_DIRS = 2000
/** 「全部展开」的整体预算：到点即停并提示未完成。 */
export const TREE_EXPAND_BUDGET_MS = 20_000
/** 树里同时渲染的节点上限：超过就折叠提示，保持滚动流畅。 */
export const TREE_MAX_RENDERED_NODES = 500

export function requestSignal(): AbortSignal {
  return AbortSignal.timeout(RPC_TIMEOUT_MS)
}

export function layerSignal(): AbortSignal {
  return AbortSignal.timeout(TREE_LAYER_TIMEOUT_MS)
}

export function isAbortError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const name = (error as { name?: unknown }).name
  return name === 'AbortError' || name === 'TimeoutError'
}
