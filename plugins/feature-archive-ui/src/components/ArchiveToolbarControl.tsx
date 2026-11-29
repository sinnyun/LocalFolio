import * as React from 'react'
import type { ProjectsUiExtensionContext } from '@folio/base-contract'
import { Archive } from 'lucide-react'
import { Button } from '@folio/base-ui-kit/client'
import { setArchiveDialogOpen, useArchiveUiStore } from '../archive-store.js'
import { ArchiveSettingsDialog } from './ArchiveSettingsDialog.js'

export function ArchiveToolbarControl({
  ctx,
  openDependencyCheck,
}: {
  readonly ctx: ProjectsUiExtensionContext
  readonly openDependencyCheck?: (() => void) | undefined
}): React.ReactElement {
  const { status } = useArchiveUiStore()

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 gap-1.5 text-xs"
        title="归档策略与缓存（引擎安装与路径在「本地依赖检测」面板）"
        onClick={() => setArchiveDialogOpen(true)}
      >
        <Archive size={13} />
        <span>归档策略</span>
        <span
          className={
            status?.installed
              ? 'h-1.5 w-1.5 rounded-full bg-emerald-500'
              : 'h-1.5 w-1.5 rounded-full bg-amber-500'
          }
        />
      </Button>
      <ArchiveSettingsDialog ctx={ctx} openDependencyCheck={openDependencyCheck} />
    </>
  )
}
