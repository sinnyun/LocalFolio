import * as React from 'react'
import type { FrameViewProps } from '@folio/base-contract'
import { useFilesLayout } from '../context.js'
import { useFilesFeature } from '../features.js'
import { FavoritesManagerDialog } from './FavoritesManagerDialog.js'
import { FileOpsDialogs } from './FileOpsDialogs.js'
import { FilePane } from './FilePane.js'
import { QuickFoldersManagerDialog } from './QuickFoldersManagerDialog.js'
import { TagManagerDialog } from './TagManagerDialog.js'

export const FilesMain = React.memo(function FilesMain(_props: FrameViewProps): React.ReactElement {
  const { dualPane } = useFilesLayout()
  const hasOps = useFilesFeature('ops')
  const hasInspector = useFilesFeature('inspector')

  return (
    <div data-lf-files-main="" className="flex h-full min-h-0 w-full min-w-0 overflow-hidden">
      <FilePane paneId="left" />
      {dualPane ? (
        <>
          <div aria-hidden="true" className="w-px shrink-0 bg-border" />
          <FilePane paneId="right" />
        </>
      ) : null}

      <FavoritesManagerDialog />
      {hasInspector ? <TagManagerDialog /> : null}
      <QuickFoldersManagerDialog />
      {hasOps ? <FileOpsDialogs /> : null}
    </div>
  )
})
