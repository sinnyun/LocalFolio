import * as React from 'react'
import type { FrameViewProps } from '@folio/base-contract'
import { CollectionLightbox } from '@folio/base-collection-ui/client'
import { useFilesActions, useFilesDialogs, useFilesLayout } from '../context.js'
import { FavoritesManagerDialog } from './FavoritesManagerDialog.js'
import { FilePane } from './FilePane.js'
import { TagManagerDialog } from './TagManagerDialog.js'

export const FilesMain = React.memo(function FilesMain(_props: FrameViewProps): React.ReactElement {
  const { dualPane } = useFilesLayout()
  const { lightbox } = useFilesDialogs()
  const { setLightboxOpen, setLightboxIndex } = useFilesActions()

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
      <TagManagerDialog />

      <CollectionLightbox
        state={lightbox}
        onOpenChange={setLightboxOpen}
        onIndexChange={setLightboxIndex}
      />
    </div>
  )
})
