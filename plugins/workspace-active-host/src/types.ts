import { z } from 'zod'

/**
 * 一条「进行中项目」记录。
 *
 * 键是 `path`：同一个文件夹只能被标记一次。`displayName` 只是标签，改它不动磁盘；
 * `lastOpenedAt` 用来在「恢复上次选中」之外还能排序。
 */
export const ActiveProjectRecordSchema = z.object({
  path: z.string().min(1),
  displayName: z.string().min(1).max(120),
  addedAt: z.number().nonnegative(),
  lastOpenedAt: z.number().nonnegative(),
})
export type ActiveProjectRecord = z.infer<typeof ActiveProjectRecordSchema>

export const ActiveProjectsStoreSchema = z.object({
  version: z.literal(1),
  projects: z.array(ActiveProjectRecordSchema),
  lastSelectedPath: z.string().nullable(),
})
export type ActiveProjectsStore = z.infer<typeof ActiveProjectsStoreSchema>

export function emptyActiveProjectsStore(): ActiveProjectsStore {
  return { version: 1, projects: [], lastSelectedPath: null }
}

/** 列表返回给界面的形状：记录 + 失效探测结果。 */
export interface ActiveProjectView extends ActiveProjectRecord {
  readonly missing: boolean
  readonly missingReason?: 'not-found' | 'not-a-directory' | 'error'
  readonly missingMessage?: string
  /** 探测超时 —— 界面不该因此把这一项当成失效，只是「暂时确认不了」。 */
  readonly checkTimedOut?: boolean
}

export interface ActiveProjectsListResult {
  readonly projects: readonly ActiveProjectView[]
  readonly lastSelectedPath: string | null
  /** 有一次探测超时时为 true，界面可在列表底部提示「部分文件夹状态未能确认」。 */
  readonly anyCheckTimedOut: boolean
}
