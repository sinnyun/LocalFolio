/** 与 `workspace-active-host` 的动作返回值保持一致，界面侧不重复引 Host 模块。 */
export interface ActiveProjectView {
  readonly path: string
  readonly displayName: string
  readonly addedAt: number
  readonly lastOpenedAt: number
  readonly missing: boolean
  readonly missingReason?: 'not-found' | 'not-a-directory' | 'error'
  readonly missingMessage?: string
  readonly checkTimedOut?: boolean
}

export interface ActiveProjectsListResult {
  readonly projects: readonly ActiveProjectView[]
  readonly lastSelectedPath: string | null
  readonly anyCheckTimedOut: boolean
}

export interface DirectoryEntry {
  readonly name: string
  readonly path: string
  readonly hasSubdirs: boolean
}
