import * as React from 'react'
import { rpcCall } from '@folio/base-contract/rpc'
import type { FilesUiExtension, FilesUiExtensionContext } from '@folio/base-contract'
import { FolioButton, toast } from '@folio/base-ui-kit/client'
import { FolderSearch, RefreshCw } from 'lucide-react'
import { isAbortError, requestSignal } from './limits.js'

/**
 * 进行中项目工作区往文件浏览面追加的两个按钮。
 *
 * 这是「外来能力靠注册」这条路的第一个真实用例：它们只对进行中项目有意义，
 * 所以不写进 `@folio/base-files-ui`，而是运行期注册进 `ctx.folioFiles`。
 * 同一个注册表在文件浏览器里也会被询问，扩展自己按 `workspaceId` 决定要不要渲染。
 */
function ActiveProjectToolbarActions({
  context,
}: {
  readonly context: FilesUiExtensionContext
}): React.ReactElement {
  const [working, setWorking] = React.useState(false)

  const revealCurrent = React.useCallback(async () => {
    if (context.currentPath === null) return
    setWorking(true)
    try {
      await rpcCall('files.reveal', { path: context.currentPath }, { signal: requestSignal() })
    } catch (error) {
      toast({
        title: isAbortError(error) ? '在资源管理器中打开超时' : '无法在资源管理器中打开',
        tone: 'danger',
      })
    } finally {
      setWorking(false)
    }
  }, [context])

  return (
    <>
      <FolioButton
        type="button"
        variant="ghost"
        size="icon"
        aria-label="在资源管理器中打开当前目录"
        title="在资源管理器中打开当前目录"
        data-lf-active-reveal=""
        disabled={context.currentPath === null || working}
        onClick={() => void revealCurrent()}
      >
        <FolderSearch size={14} />
      </FolioButton>
      <FolioButton
        type="button"
        variant="ghost"
        size="icon"
        aria-label="刷新当前目录"
        title="刷新当前目录"
        data-lf-active-refresh=""
        disabled={context.currentPath === null}
        onClick={context.refreshCurrentPane}
      >
        <RefreshCw size={14} />
      </FolioButton>
    </>
  )
}

export function createActiveProjectsFilesExtension(
  workspaceId: string,
): FilesUiExtension {
  return {
    id: 'active-projects-tools',
    order: 10,
    renderToolbarActions: context =>
      context.workspaceId === workspaceId ? (
        <ActiveProjectToolbarActions context={context} />
      ) : null,
  }
}
