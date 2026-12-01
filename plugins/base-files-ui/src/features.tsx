/**
 * 特性开关：工作区装配时决定「这个界面用哪几块能力」。
 *
 * 设计约束（见 `.scratch/active-projects/spec.md` §4）：
 * - 自有部件靠**挑选**：工作区通过 `createFilesFrameApp({ features })` 显式列出要哪些。
 * - 左栏不在这里——它由 `left` 参数整块替换，天然就是分叉点。
 * - 没有 Provider 时（例如单独挂某个组件做测试）一律视为「全开」，这样把开关加进来的
 *   那一刻不会改变任何既有行为。
 */
import * as React from 'react'

export type FilesFeature =
  | 'cards'
  | 'inspector'
  | 'ops'
  | 'search'
  | 'menus'
  | 'drag'
  | 'status'

export const ALL_FILES_FEATURES: readonly FilesFeature[] = [
  'cards',
  'inspector',
  'ops',
  'search',
  'menus',
  'drag',
  'status',
]

const FilesFeaturesContext = React.createContext<ReadonlySet<FilesFeature> | null>(null)

function toFeatureSet(features: readonly FilesFeature[] | undefined): ReadonlySet<FilesFeature> {
  if (features === undefined) return new Set(ALL_FILES_FEATURES)
  return new Set(features)
}

export interface FilesFeaturesProviderProps {
  readonly features?: readonly FilesFeature[]
  readonly children: React.ReactNode
}

export function FilesFeaturesProvider({
  features,
  children,
}: FilesFeaturesProviderProps): React.ReactElement {
  const key = features === undefined ? '*' : features.join(',')
  const value = React.useMemo(() => toFeatureSet(key === '*' ? undefined : features), [key])
  return <FilesFeaturesContext.Provider value={value}>{children}</FilesFeaturesContext.Provider>
}

/** 该工作区是否启用了某个特性；没有 Provider 时恒为 true。 */
export function useFilesFeature(feature: FilesFeature): boolean {
  const enabled = React.useContext(FilesFeaturesContext)
  return enabled === null ? true : enabled.has(feature)
}

export function hasFilesFeature(
  features: readonly FilesFeature[] | undefined,
  feature: FilesFeature,
): boolean {
  return (features ?? ALL_FILES_FEATURES).includes(feature)
}
