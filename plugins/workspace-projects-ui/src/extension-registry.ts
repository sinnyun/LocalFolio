import * as React from 'react'
import {
  FolioError,
  type ArchiveThumbsRebuilder,
  type FolioProjectsUiService,
  type ProjectsUiExtension,
} from '@folio/base-contract'

export function createFolioProjectsUiService(): FolioProjectsUiService {
  const extensions = new Map<string, ProjectsUiExtension>()
  const listeners = new Set<() => void>()
  let snapshot: readonly ProjectsUiExtension[] = []
  let archiveThumbsRebuilder: ArchiveThumbsRebuilder | null = null

  const rebuild = (): void => {
    snapshot = Array.from(extensions.values()).sort((a, b) => {
      const oa = a.order ?? 100
      const ob = b.order ?? 100
      if (oa !== ob) return oa - ob
      return a.id.localeCompare(b.id)
    })
  }

  const emit = (): void => {
    rebuild()
    for (const listener of listeners) {
      listener()
    }
  }

  return {
    registerExtension(ext: ProjectsUiExtension): () => void {
      extensions.set(ext.id, ext)
      emit()
      return () => {
        if (extensions.get(ext.id) === ext) {
          extensions.delete(ext.id)
          emit()
        }
      }
    },
    listExtensions(): readonly ProjectsUiExtension[] {
      return snapshot
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    registerArchiveThumbsRebuilder(rebuilder: ArchiveThumbsRebuilder): () => void {
      archiveThumbsRebuilder = rebuilder
      emit()
      return () => {
        if (archiveThumbsRebuilder === rebuilder) {
          archiveThumbsRebuilder = null
          emit()
        }
      }
    },
    hasArchiveThumbsRebuilder(): boolean {
      return archiveThumbsRebuilder !== null
    },
    async rebuildArchivedThumbs(input) {
      if (!archiveThumbsRebuilder) {
        throw new FolioError('archive_rebuilder_unavailable', '归档补缩略图能力未启用', 503)
      }
      return archiveThumbsRebuilder(input)
    },
  }
}

const EMPTY_EXTENSIONS: readonly ProjectsUiExtension[] = []

export function useProjectsExtensions(
  service?: FolioProjectsUiService,
): readonly ProjectsUiExtension[] {
  const subscribe = React.useCallback(
    (onStoreChange: () => void) => (service ? service.subscribe(onStoreChange) : () => {}),
    [service],
  )
  const getSnapshot = React.useCallback(
    () => (service ? service.listExtensions() : EMPTY_EXTENSIONS),
    [service],
  )
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
