import * as React from 'react'
import { FileCategoryIcon, LazyThumbImage } from '@folio/base-ui-kit/client'
import { buildThumbUrl, snapThumbBucket } from '../format.js'
import type { FileCategory, FileEntry } from '../types.js'

export { FileCategoryIcon }

export interface FileCategoryIconProps {
  readonly category: FileCategory
  readonly size?: number
  readonly className?: string
}

export interface FileThumbnailProps {
  readonly entry: FileEntry
  readonly sizePx: number
  readonly thumbRevision?: string
  readonly compact?: boolean
  readonly objectFit?: 'cover' | 'contain'
  readonly onAspectRatio?: (naturalWidth: number, naturalHeight: number) => void
  readonly className?: string
}

export function FileThumbnail({
  entry,
  sizePx,
  thumbRevision,
  compact = false,
  objectFit = 'contain',
  onAspectRatio,
  className,
}: FileThumbnailProps): React.ReactElement {
  const bucket = snapThumbBucket(sizePx)
  const baseThumbUrl = entry.thumbSupported ? buildThumbUrl(entry, bucket) : null
  const thumbUrl = baseThumbUrl && thumbRevision ? `${baseThumbUrl}&rev=${encodeURIComponent(thumbRevision)}` : baseThumbUrl
  const iconSize = compact ? 18 : Math.max(28, Math.min(56, Math.round(sizePx * 0.36)))

  return (
    <LazyThumbImage
      src={thumbUrl}
      alt={entry.name}
      category={entry.category}
      ext={entry.ext}
      compact={compact}
      fallbackIconSize={iconSize}
      objectFit={objectFit}
      onAspectRatio={onAspectRatio}
      observeViewport={false}
      dataAttr={entry.path}
      className={className}
    />
  )
}
