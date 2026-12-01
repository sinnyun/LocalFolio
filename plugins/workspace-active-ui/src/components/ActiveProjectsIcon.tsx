import { FolderKanban } from 'lucide-react'

/** 工作区栏图标：与其它工作区保持同样的尺寸与线宽节奏。 */
export function ActiveProjectsIcon({
  size = 14,
}: {
  readonly size?: number
}): React.ReactElement {
  return <FolderKanban size={size} strokeWidth={1.75} aria-hidden="true" />
}
