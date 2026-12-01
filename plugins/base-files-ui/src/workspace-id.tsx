import * as React from 'react'

/**
 * 当前文件浏览面属于哪个工作区。
 *
 * 扩展钩子需要它来区分「文件浏览器」与「进行中项目」——同一个 `base-files-ui`
 * 被两个工作区装配，扩展据此决定要不要渲染自己的那块。
 */
const FilesWorkspaceIdContext = React.createContext<string>('files')

export function FilesWorkspaceIdProvider({
  workspaceId,
  children,
}: {
  readonly workspaceId: string
  readonly children: React.ReactNode
}): React.ReactElement {
  return (
    <FilesWorkspaceIdContext.Provider value={workspaceId}>
      {children}
    </FilesWorkspaceIdContext.Provider>
  )
}

export function useFilesWorkspaceId(): string {
  return React.useContext(FilesWorkspaceIdContext)
}
