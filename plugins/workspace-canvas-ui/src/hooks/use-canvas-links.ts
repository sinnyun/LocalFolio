import * as React from 'react'
import type { CanvasLinkResolveResult } from '@folio/base-contract'
import { rpcCall } from '@folio/base-contract/rpc'
import { toast } from '@folio/base-ui-kit/client'
import {
  AssetRecordType,
  createShapeId,
  type JsonObject,
  type TLAsset,
  type TLAssetId,
  type TLImageShape,
  type TLShapeId,
} from 'tldraw'
import { importFileViaHost } from '../browser-import.js'
import { buildFolioLinkSrc, computeCanvasImageGeometry, extractFolioLinkMeta } from '../lod.js'
import { createLinkId, normalizePathKey, type CanvasRuntime } from '../state/canvas-state.js'
import type {
  BatchRelocateResult,
  CanvasCacheStats,
  LinkedImageInspectResult,
  LinkStatus,
} from '../types.js'
import type { CanvasDocumentApi } from './use-canvas-document.js'

export interface CanvasLinksApi {
  readonly checkAllLinks: () => Promise<void>
  readonly getLinkStatus: (linkId: string) => LinkStatus
  readonly markLinkMissingByPath: (localPath: string) => void
  readonly insertLinkedImages: (
    paths: readonly string[],
    dropPoint?: { readonly x: number; readonly y: number },
  ) => Promise<boolean>
  readonly canHandleExternalText: (text: string) => boolean
  readonly insertFromExternalText: (
    text: string,
    dropPoint?: { readonly x: number; readonly y: number },
  ) => Promise<boolean>
  readonly pickAndInsertImages: (dropPoint?: {
    readonly x: number
    readonly y: number
  }) => Promise<void>
  readonly relinkAsset: (assetId: string, newLocalPath: string) => Promise<boolean>
  readonly pickAndRelinkImage: (assetId: string) => Promise<void>
  readonly batchRelocateFromFolder: (folderPath: string) => Promise<number>
  readonly pickAndBatchRelocate: () => Promise<void>
  readonly focusLinkedImage: (assetId: string) => void
  readonly revealLinkedImage: (localPath: string) => Promise<void>
  readonly refreshCacheStats: () => Promise<void>
  readonly clearLodCache: () => Promise<void>
  readonly linkElectronDroppedFile: (
    asset: TLAsset,
    localPath: string,
  ) => Promise<{ readonly src: string; readonly meta: JsonObject }>
  readonly importWebFile: (file: File) => Promise<{ readonly src: string; readonly meta: JsonObject }>
  readonly importDroppedFiles: (
    files: readonly File[],
    dropPoint?: { readonly x: number; readonly y: number },
  ) => Promise<void>
  readonly handleBlockedWebUpload: (file: File) => void
}

export function useCanvasLinks(
  runtime: CanvasRuntime,
  document: CanvasDocumentApi,
): CanvasLinksApi {
  const {
    editorRef,
    linkedImagesRef,
    linkStatusesAtomRef,
    linkSourcesRef,
    setCacheStats,
    setLinkedImages,
    setPickerRequest,
    updateLinkStatuses,
    checkAllLinksWithItems,
    resolveLocalPathsWithProviders,
  } = runtime
  const { collectLinkedImagesFromEditor, saveNow, syncLinkedImagesFromEditor } = document

  const refreshCacheStats = React.useCallback(async () => {
    try {
      const stats = await rpcCall<CanvasCacheStats>('canvas.cache.stats', {})
      setCacheStats(stats)
    } catch {
      // ignore non-fatal stats failure
    }
  }, [setCacheStats])

  const clearLodCache = React.useCallback(async () => {
    try {
      const stats = await rpcCall<CanvasCacheStats>('canvas.cache.clear', {})
      setCacheStats(stats)
      toast({ title: '已清空 LOD 代理图缓存', tone: 'success' })
    } catch (err) {
      toast({
        title: '清空缓存失败',
        description: err instanceof Error ? err.message : String(err),
        tone: 'danger',
      })
    }
  }, [setCacheStats])

  const checkAllLinks = React.useCallback(async () => {
    const items = collectLinkedImagesFromEditor()
    setLinkedImages(items)
    await checkAllLinksWithItems(items)
  }, [checkAllLinksWithItems, collectLinkedImagesFromEditor, setLinkedImages])

  // Re-check linked files whenever window regains focus (catches external moves in Explorer)
  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onFocus = () => {
      if (linkedImagesRef.current.length > 0) {
        void checkAllLinks()
      }
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [checkAllLinks, linkedImagesRef])

  const getLinkStatus = React.useCallback(
    (linkId: string): LinkStatus => linkStatusesAtomRef.current.get()[linkId] ?? 'ok',
    [linkStatusesAtomRef],
  )

  const markLinkMissingByPath = React.useCallback(
    (localPath: string) => {
      const targetKey = normalizePathKey(localPath)
      const affectedLinkIds: string[] = []
      for (const item of linkedImagesRef.current) {
        if (normalizePathKey(item.meta.localPath) === targetKey) {
          affectedLinkIds.push(item.meta.linkId)
        }
      }
      if (affectedLinkIds.length === 0) return

      updateLinkStatuses(prev => {
        const next = { ...prev }
        for (const id of affectedLinkIds) next[id] = 'missing'
        return next
      })
      setLinkedImages(prev =>
        prev.map(item =>
          affectedLinkIds.includes(item.meta.linkId) ? { ...item, status: 'missing' } : item,
        ),
      )
    },
    [linkedImagesRef, setLinkedImages, updateLinkStatuses],
  )

  const insertResolvedLinkedImages = React.useCallback(
    async (
      entries: readonly CanvasLinkResolveResult[],
      dropPoint?: { readonly x: number; readonly y: number },
    ): Promise<boolean> => {
      const editor = editorRef.current
      if (!editor || entries.length === 0) return false

      try {
        const res = await rpcCall<{ readonly items: readonly LinkedImageInspectResult[] }>(
          'canvas.links.inspect',
          { paths: entries.map(e => e.localPath) },
        )
        const validEntries: Array<{
          readonly inspected: LinkedImageInspectResult
          readonly extraMeta?: Readonly<Record<string, unknown>>
        }> = []
        res.items.forEach((info, index) => {
          if (info && info.exists && info.isImage) {
            validEntries.push({
              inspected: info,
              extraMeta: entries[index]?.meta,
            })
          }
        })

        if (validEntries.length === 0) {
          toast({
            title: '未找到可用的本地图片文件',
            description: '请选择常见的图片格式（PNG / JPG / WebP / GIF / SVG 等）。',
            tone: 'danger',
          })
          return false
        }

        const anchor = dropPoint ?? editor.getViewportPageBounds().center
        const assetsToCreate: TLAsset[] = []
        const shapesToCreate: Array<{
          id: TLShapeId
          type: 'image'
          x: number
          y: number
          props: { assetId: TLAssetId; w: number; h: number }
        }> = []

        validEntries.forEach(({ inspected: info, extraMeta }, index) => {
          const linkId = createLinkId()
          const { assetW, assetH, shapeW, shapeH } = computeCanvasImageGeometry(
            info.naturalWidth,
            info.naturalHeight,
          )
          const assetId = AssetRecordType.createId()
          const shapeId = createShapeId()
          const offset = index * 28

          const asset = AssetRecordType.create({
            id: assetId,
            type: 'image',
            props: {
              name: info.fileName,
              src: buildFolioLinkSrc(linkId),
              w: assetW,
              h: assetH,
              mimeType: info.mime,
              isAnimated: info.ext === '.gif',
              fileSize: info.size,
            },
            meta: {
              ...((extraMeta ?? {}) as JsonObject),
              folioLink: true,
              linkId,
              localPath: info.path,
              fileName: info.fileName,
              fileSize: info.size,
              mtimeMs: info.mtimeMs,
              naturalWidth: info.naturalWidth,
              naturalHeight: info.naturalHeight,
              mime: info.mime,
              relinkRev: 0,
            },
          })

          assetsToCreate.push(asset)
          shapesToCreate.push({
            id: shapeId,
            type: 'image',
            x: anchor.x - shapeW / 2 + offset,
            y: anchor.y - shapeH / 2 + offset,
            props: {
              assetId,
              w: shapeW,
              h: shapeH,
            },
          })
        })

        editor.run(() => {
          editor.createAssets(assetsToCreate)
          editor.createShapes(shapesToCreate)
          editor.select(...shapesToCreate.map(s => s.id))
        })

        const nextItems = syncLinkedImagesFromEditor()
        await checkAllLinksWithItems(nextItems)
        await saveNow()
        void refreshCacheStats()
        return true
      } catch (err) {
        toast({
          title: '链接图片失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
        return false
      }
    },
    [
      checkAllLinksWithItems,
      editorRef,
      refreshCacheStats,
      saveNow,
      syncLinkedImagesFromEditor,
    ],
  )

  const insertLinkedImages = React.useCallback(
    async (
      paths: readonly string[],
      dropPoint?: { readonly x: number; readonly y: number },
    ): Promise<boolean> => {
      if (paths.length === 0) return false
      const resolved = await resolveLocalPathsWithProviders(paths)
      return insertResolvedLinkedImages(resolved, dropPoint)
    },
    [insertResolvedLinkedImages, resolveLocalPathsWithProviders],
  )

  const canHandleExternalText = React.useCallback(
    (text: string): boolean =>
      linkSourcesRef.current.some(
        provider =>
          typeof provider.canHandleExternalText === 'function' &&
          provider.canHandleExternalText(text),
      ),
    [linkSourcesRef],
  )

  const insertFromExternalText = React.useCallback(
    async (
      text: string,
      dropPoint?: { readonly x: number; readonly y: number },
    ): Promise<boolean> => {
      const collected: CanvasLinkResolveResult[] = []
      for (const provider of linkSourcesRef.current) {
        if (typeof provider.resolveExternalText !== 'function') continue
        if (
          typeof provider.canHandleExternalText === 'function' &&
          !provider.canHandleExternalText(text)
        ) {
          continue
        }
        try {
          const items = await provider.resolveExternalText(text)
          if (items && items.length > 0) {
            collected.push(...items)
          }
        } catch (err) {
          console.warn(
            `[workspace-canvas-ui] link source "${provider.id}" resolveExternalText failed`,
            err,
          )
        }
      }
      if (collected.length === 0) return false
      return insertResolvedLinkedImages(collected, dropPoint)
    },
    [insertResolvedLinkedImages, linkSourcesRef],
  )

  const pickAndInsertImages = React.useCallback(
    async (dropPoint?: { readonly x: number; readonly y: number }) => {
      try {
        const res = await rpcCall<{
          readonly supported: boolean
          readonly cancelled: boolean
          readonly paths: readonly string[]
        }>('canvas.dialog.pickImages', { multi: true })
        if (res.supported) {
          if (!res.cancelled && res.paths.length > 0) {
            await insertLinkedImages(res.paths, dropPoint)
          }
          return
        }
      } catch {
        // Fallback to built-in picker dialog
      }
      setPickerRequest({ mode: 'insert', dropPoint })
    },
    [insertLinkedImages, setPickerRequest],
  )

  const applyRelinkToEditor = React.useCallback(
    (
      assetId: string,
      inspected: LinkedImageInspectResult,
      extraMeta?: Readonly<Record<string, unknown>>,
      keysToStrip?: readonly string[],
    ): boolean => {
      const editor = editorRef.current
      if (!editor) return false

      const assetRecord = editor.getAsset(assetId as TLAssetId)
      if (!assetRecord || assetRecord.type !== 'image') return false

      const prevMeta = extractFolioLinkMeta(assetRecord)
      const nextRev = (prevMeta?.relinkRev ?? 0) + 1
      const linkId = prevMeta?.linkId || createLinkId()
      const { assetW, assetH } = computeCanvasImageGeometry(
        inspected.naturalWidth,
        inspected.naturalHeight,
      )

      const nextMetaBase: Record<string, unknown> = { ...(assetRecord.meta ?? {}) }
      if (keysToStrip) {
        for (const key of keysToStrip) {
          delete nextMetaBase[key]
        }
      }

      const referencingShapes = editor
        .getCurrentPageShapes()
        .filter((s): s is TLImageShape => s.type === 'image' && s.props.assetId === assetId)

      editor.run(() => {
        editor.updateAssets([
          {
            id: assetRecord.id,
            typeName: 'asset',
            type: 'image',
            props: {
              ...assetRecord.props,
              name: inspected.fileName,
              src: buildFolioLinkSrc(linkId),
              w: assetW,
              h: assetH,
              mimeType: inspected.mime,
              fileSize: inspected.size,
              isAnimated: inspected.ext === '.gif',
            },
            meta: {
              ...(nextMetaBase as JsonObject),
              ...((extraMeta ?? {}) as JsonObject),
              folioLink: true,
              linkId,
              localPath: inspected.path,
              fileName: inspected.fileName,
              fileSize: inspected.size,
              mtimeMs: inspected.mtimeMs,
              naturalWidth: inspected.naturalWidth,
              naturalHeight: inspected.naturalHeight,
              mime: inspected.mime,
              relinkRev: nextRev,
            },
          },
        ])

        if (referencingShapes.length > 0) {
          editor.updateShapes(
            referencingShapes.map(shape => ({
              id: shape.id,
              type: 'image' as const,
              props: {
                w: shape.props.w,
                h: Math.max(24, Math.round(shape.props.w * (assetH / assetW))),
              },
            })),
          )
        }
      })

      updateLinkStatuses(prev => ({ ...prev, [linkId]: 'ok' }))
      return true
    },
    [editorRef, updateLinkStatuses],
  )

  const relinkAsset = React.useCallback(
    async (assetId: string, newLocalPath: string): Promise<boolean> => {
      try {
        const [resolved] = await resolveLocalPathsWithProviders([newLocalPath])
        const targetPath = resolved?.localPath ?? newLocalPath
        const res = await rpcCall<{ readonly items: readonly LinkedImageInspectResult[] }>(
          'canvas.links.inspect',
          { paths: [targetPath] },
        )
        const inspected = res.items[0]
        if (!inspected || !inspected.exists || !inspected.isImage) {
          toast({
            title: '无法重新链接图片',
            description: '目标文件不存在或不是受支持的图片格式。',
            tone: 'danger',
          })
          return false
        }

        const keysToStrip: string[] = []
        for (const provider of linkSourcesRef.current) {
          if (provider.ownedMetaKeys) {
            keysToStrip.push(...provider.ownedMetaKeys)
          }
        }

        const updated = applyRelinkToEditor(assetId, inspected, resolved?.meta, keysToStrip)
        if (!updated) return false

        const nextItems = syncLinkedImagesFromEditor()
        await checkAllLinksWithItems(nextItems)
        await saveNow()
        void refreshCacheStats()
        toast({ title: `已重新链接: ${inspected.fileName}`, tone: 'success' })
        return true
      } catch (err) {
        toast({
          title: '重新链接失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
        return false
      }
    },
    [
      applyRelinkToEditor,
      checkAllLinksWithItems,
      linkSourcesRef,
      refreshCacheStats,
      resolveLocalPathsWithProviders,
      saveNow,
      syncLinkedImagesFromEditor,
    ],
  )

  const pickAndRelinkImage = React.useCallback(
    async (assetId: string) => {
      const target = linkedImagesRef.current.find(i => i.assetId === assetId)
      const initialDir = target?.meta.localPath
        ? target.meta.localPath.replace(/[\\/][^\\/]+$/, '')
        : undefined
      try {
        const res = await rpcCall<{
          readonly supported: boolean
          readonly cancelled: boolean
          readonly paths: readonly string[]
        }>('canvas.dialog.pickImages', {
          multi: false,
          initialDir,
        })
        if (res.supported) {
          if (!res.cancelled && res.paths[0]) {
            await relinkAsset(assetId, res.paths[0])
          }
          return
        }
      } catch {
        // Fallback to built-in picker
      }
      setPickerRequest({
        mode: 'relink',
        targetAssetId: assetId,
        targetFileName: target?.meta.fileName,
        initialDir,
      })
    },
    [linkedImagesRef, relinkAsset, setPickerRequest],
  )

  const batchRelocateFromFolder = React.useCallback(
    async (folderPath: string): Promise<number> => {
      const missingItems = linkedImagesRef.current
        .filter(item => item.status === 'missing')
        .map(item => ({
          linkId: item.meta.linkId,
          fileName: item.meta.fileName,
          expectedSize: item.meta.fileSize > 0 ? item.meta.fileSize : undefined,
        }))

      if (missingItems.length === 0) {
        toast({ title: '当前画板没有失效的图片链接', tone: 'info' })
        return 0
      }

      try {
        const res = await rpcCall<BatchRelocateResult>('canvas.links.relocateInFolder', {
          folderPath,
          missingItems,
        })

        let matchedCount = 0
        const editor = editorRef.current
        if (editor && res.matches.length > 0) {
          editor.run(() => {
            for (const match of res.matches) {
              const target = linkedImagesRef.current.find(
                item => item.meta.linkId === match.linkId,
              )
              if (target && applyRelinkToEditor(target.assetId, match.inspected)) {
                matchedCount += 1
              }
            }
          })
        }

        if (matchedCount > 0) {
          const nextItems = syncLinkedImagesFromEditor()
          await checkAllLinksWithItems(nextItems)
          await saveNow()
          void refreshCacheStats()
        }

        toast({
          title: `已自动重新链接 ${matchedCount} / ${missingItems.length} 张图片`,
          description: `共扫描 ${res.scannedFiles} 个本地文件`,
          tone: matchedCount > 0 ? 'success' : 'info',
        })
        return matchedCount
      } catch (err) {
        toast({
          title: '批量重定位失败',
          description: err instanceof Error ? err.message : String(err),
          tone: 'danger',
        })
        return 0
      }
    },
    [
      applyRelinkToEditor,
      checkAllLinksWithItems,
      editorRef,
      linkedImagesRef,
      refreshCacheStats,
      saveNow,
      syncLinkedImagesFromEditor,
    ],
  )

  const pickAndBatchRelocate = React.useCallback(async () => {
    try {
      const res = await rpcCall<{
        readonly supported: boolean
        readonly cancelled: boolean
        readonly folderPath: string | null
      }>('canvas.dialog.pickFolder', {})
      if (res.supported) {
        if (!res.cancelled && res.folderPath) {
          await batchRelocateFromFolder(res.folderPath)
        }
        return
      }
    } catch {
      // Fallback to built-in folder picker
    }
    setPickerRequest({ mode: 'relocate-folder' })
  }, [batchRelocateFromFolder, setPickerRequest])

  const focusLinkedImage = React.useCallback(
    (assetId: string) => {
      const editor = editorRef.current
      const target = linkedImagesRef.current.find(item => item.assetId === assetId)
      if (!editor || !target || target.shapeIds.length === 0) return
      editor.select(target.shapeIds[0] as TLShapeId)
      editor.zoomToSelection({ animation: { duration: 240 } })
    },
    [editorRef, linkedImagesRef],
  )

  const revealLinkedImage = React.useCallback(async (localPath: string) => {
    try {
      await rpcCall('canvas.links.reveal', { path: localPath })
    } catch (err) {
      toast({
        title: '无法打开所在位置',
        description: err instanceof Error ? err.message : String(err),
        tone: 'danger',
      })
    }
  }, [])

  const buildLinkedAssetPayload = React.useCallback(
    (
      inspected: LinkedImageInspectResult,
      extraMeta?: Readonly<Record<string, unknown>>,
    ): { readonly src: string; readonly meta: JsonObject } => {
      const linkId = createLinkId()
      updateLinkStatuses(prev => ({ ...prev, [linkId]: 'ok' }))
      return {
        src: buildFolioLinkSrc(linkId),
        meta: {
          ...((extraMeta ?? {}) as JsonObject),
          folioLink: true,
          linkId,
          localPath: inspected.path,
          fileName: inspected.fileName,
          fileSize: inspected.size,
          mtimeMs: inspected.mtimeMs,
          naturalWidth: inspected.naturalWidth,
          naturalHeight: inspected.naturalHeight,
          mime: inspected.mime,
          relinkRev: 0,
        },
      }
    },
    [updateLinkStatuses],
  )

  const linkElectronDroppedFile = React.useCallback(
    async (_asset: TLAsset, localPath: string) => {
      const [resolved] = await resolveLocalPathsWithProviders([localPath])
      const targetPath = resolved?.localPath ?? localPath
      const res = await rpcCall<{ readonly items: readonly LinkedImageInspectResult[] }>(
        'canvas.links.inspect',
        { paths: [targetPath] },
      )
      const inspected = res.items[0]
      if (!inspected || !inspected.exists || !inspected.isImage) {
        throw new Error('拖拽的文件不存在或不是受支持的图片格式')
      }
      return buildLinkedAssetPayload(inspected, resolved?.meta)
    },
    [buildLinkedAssetPayload, resolveLocalPathsWithProviders],
  )

  const importWebFile = React.useCallback(
    async (
      file: File,
    ): Promise<{ readonly src: string; readonly meta: JsonObject }> => {
      const inspected = await importFileViaHost(file)
      return buildLinkedAssetPayload(inspected)
    },
    [buildLinkedAssetPayload],
  )

  const handleBlockedWebUpload = React.useCallback(
    (file: File) => {
      toast({
        title: `未能将 ${file.name} 自动转换为链接图片`,
        description:
          '浏览器拖入的文件不包含磁盘路径，自动导入未成功。请通过「链接图片」选择器或从文件浏览器拖入。',
        tone: 'info',
      })
      setPickerRequest(curr => curr ?? { mode: 'insert' })
    },
    [setPickerRequest],
  )

  const importDroppedFiles = React.useCallback(
    async (
      files: readonly File[],
      dropPoint?: { readonly x: number; readonly y: number },
    ) => {
      if (files.length === 0) return

      const importedPaths: string[] = []
      const failedNames: string[] = []
      for (const file of files) {
        try {
          const inspected = await importFileViaHost(file)
          importedPaths.push(inspected.path)
        } catch (err) {
          failedNames.push(file.name || '未命名图片')
          console.warn('[workspace-canvas-ui] 导入拖入图片失败', err)
        }
      }

      if (importedPaths.length === 0) {
        handleBlockedWebUpload(files[0]!)
        return
      }

      const inserted = await insertLinkedImages(importedPaths, dropPoint)
      if (!inserted) return

      if (failedNames.length === 0) {
        toast({
          title: `已自动导入 ${importedPaths.length} 张拖入图片`,
          description:
            '浏览器无法提供原文件路径，图片已保存到本地导入目录并以链接方式加入画板；可在「图片链接」面板定位文件。',
          tone: 'success',
        })
      } else {
        toast({
          title: `已导入 ${importedPaths.length} 张，${failedNames.length} 张失败`,
          description: failedNames.slice(0, 3).join('、'),
          tone: 'info',
        })
      }
    },
    [handleBlockedWebUpload, insertLinkedImages],
  )

  return React.useMemo(
    () => ({
      checkAllLinks,
      getLinkStatus,
      markLinkMissingByPath,
      insertLinkedImages,
      canHandleExternalText,
      insertFromExternalText,
      pickAndInsertImages,
      relinkAsset,
      pickAndRelinkImage,
      batchRelocateFromFolder,
      pickAndBatchRelocate,
      focusLinkedImage,
      revealLinkedImage,
      refreshCacheStats,
      clearLodCache,
      linkElectronDroppedFile,
      importWebFile,
      importDroppedFiles,
      handleBlockedWebUpload,
    }),
    [
      batchRelocateFromFolder,
      canHandleExternalText,
      checkAllLinks,
      clearLodCache,
      focusLinkedImage,
      getLinkStatus,
      handleBlockedWebUpload,
      importDroppedFiles,
      importWebFile,
      insertFromExternalText,
      insertLinkedImages,
      linkElectronDroppedFile,
      markLinkMissingByPath,
      pickAndBatchRelocate,
      pickAndInsertImages,
      pickAndRelinkImage,
      refreshCacheStats,
      relinkAsset,
      revealLinkedImage,
    ],
  )
}
