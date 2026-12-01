import * as React from 'react'
import type { FolioFilesUiService, FilesUiExtension } from '@folio/base-contract'

/**
 * 文件浏览面的外来能力注册表。
 *
 * 形状照 `workspace-projects-ui/src/extension-registry.ts`：`Map<id, ext>` +
 * 按 `order ?? 100` 再按 `id` 排序 + `useSyncExternalStore` 订阅 + 注销时只删自己那一份。
 *
 * 服务挂在模块作用域而不是 React Context：整个页面只有一个文件浏览面，把它塞进
 * `FilesProvider` 会让每个消费点都要多一层 props。`apply` 里 `ctx.provide('folioFiles')`
 * 之后 `setFilesUiService()` 才把它挂上；没挂的时候所有渲染点都退化成「什么都不加」。
 */
export function createFolioFilesUiService(): FolioFilesUiService {
  const extensions = new Map<string, FilesUiExtension>()
  const listeners = new Set<() => void>()
  let snapshot: readonly FilesUiExtension[] = []

  const rebuild = (): void => {
    snapshot = Array.from(extensions.values()).sort((left, right) => {
      const leftOrder = left.order ?? 100
      const rightOrder = right.order ?? 100
      if (leftOrder !== rightOrder) return leftOrder - rightOrder
      return left.id.localeCompare(right.id)
    })
  }

  const emit = (): void => {
    rebuild()
    for (const listener of listeners) listener()
  }

  return {
    registerExtension(extension: FilesUiExtension): () => void {
      extensions.set(extension.id, extension)
      emit()
      return () => {
        if (extensions.get(extension.id) === extension) {
          extensions.delete(extension.id)
          emit()
        }
      }
    },
    listExtensions(): readonly FilesUiExtension[] {
      return snapshot
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

let activeService: FolioFilesUiService | null = null

export function setFilesUiService(service: FolioFilesUiService | null): void {
  activeService = service
}

export function getFilesUiService(): FolioFilesUiService | null {
  return activeService
}

const EMPTY_EXTENSIONS: readonly FilesUiExtension[] = []

export function useFilesExtensions(): readonly FilesUiExtension[] {
  const subscribe = React.useCallback((onStoreChange: () => void) => {
    if (activeService === null) return () => {}
    return activeService.subscribe(onStoreChange)
  }, [])
  const getSnapshot = React.useCallback(
    () => (activeService === null ? EMPTY_EXTENSIONS : activeService.listExtensions()),
    [],
  )
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
