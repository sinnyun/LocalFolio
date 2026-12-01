import { getParentDirLabel, toPathKey } from './format.js'
import type {
  DirChildGroup,
  FileEntry,
  FileMetaRecord,
  MetadataSnapshot,
  TagDef,
} from './types.js'

function stringArrayEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function isEqualFileEntry(a: FileEntry, b: FileEntry): boolean {
  if (a === b) return true
  return (
    a.name === b.name &&
    a.path === b.path &&
    a.ext === b.ext &&
    a.isDir === b.isDir &&
    a.isSymlink === b.isSymlink &&
    a.isHidden === b.isHidden &&
    a.size === b.size &&
    a.mtimeMs === b.mtimeMs &&
    a.ctimeMs === b.ctimeMs &&
    a.category === b.category &&
    a.mime === b.mime &&
    a.thumbSupported === b.thumbSupported
  )
}

export function mergeFileEntries(
  prev: readonly FileEntry[],
  next: readonly FileEntry[],
): readonly FileEntry[] {
  if (prev === next) return prev
  const prevByKey = new Map<string, FileEntry>()
  for (const entry of prev) {
    prevByKey.set(toPathKey(entry.path), entry)
  }

  let changed = prev.length !== next.length
  const merged = next.map((entry, idx) => {
    const old = prevByKey.get(toPathKey(entry.path))
    if (old && isEqualFileEntry(old, entry)) {
      if (prev[idx] !== old) changed = true
      return old
    }
    changed = true
    return entry
  })

  return changed ? merged : prev
}

export function mergeChildGroups(
  prev: readonly DirChildGroup[],
  next: readonly DirChildGroup[],
): readonly DirChildGroup[] {
  if (prev === next) return prev
  const prevByKey = new Map<string, DirChildGroup>()
  for (const group of prev) {
    prevByKey.set(toPathKey(group.folderPath), group)
  }

  let changed = prev.length !== next.length
  const merged = next.map((group, idx) => {
    const old = prevByKey.get(toPathKey(group.folderPath))
    if (!old) {
      changed = true
      return group
    }
    if (prev[idx] !== old) changed = true
    const mergedEntries = mergeFileEntries(old.entries, group.entries)
    if (
      mergedEntries === old.entries &&
      old.folderName === group.folderName &&
      old.totalChildren === group.totalChildren &&
      old.truncated === group.truncated
    ) {
      return old
    }
    changed = true
    return {
      ...group,
      entries: mergedEntries,
    }
  })

  return changed ? merged : prev
}

function isDirectChildOfDir(filePath: string, dirPath: string): boolean {
  const { parentPath } = getParentDirLabel(filePath)
  return toPathKey(parentPath) === toPathKey(dirPath)
}

export function patchEntriesByPath(
  prev: readonly FileEntry[],
  updates: Readonly<Record<string, FileEntry | null>>,
  dirPath: string | null,
  showHidden: boolean,
): readonly FileEntry[] {
  const normalizedUpdates = new Map<string, FileEntry | null>()
  for (const [rawPath, entry] of Object.entries(updates)) {
    const key = toPathKey(rawPath)
    if (!key) continue
    if (entry && (!showHidden && entry.isHidden)) {
      normalizedUpdates.set(key, null)
    } else if (entry && dirPath && !isDirectChildOfDir(entry.path, dirPath)) {
      continue
    } else {
      normalizedUpdates.set(key, entry)
    }
  }

  if (normalizedUpdates.size === 0) return prev

  let changed = false
  const next: FileEntry[] = []
  const seenKeys = new Set<string>()

  for (const existing of prev) {
    const key = toPathKey(existing.path)
    seenKeys.add(key)
    if (!normalizedUpdates.has(key)) {
      next.push(existing)
      continue
    }
    const replacement = normalizedUpdates.get(key) ?? null
    if (!replacement) {
      changed = true
      continue
    }
    if (isEqualFileEntry(existing, replacement)) {
      next.push(existing)
    } else {
      changed = true
      next.push(replacement)
    }
  }

  for (const [key, entry] of normalizedUpdates.entries()) {
    if (!entry || seenKeys.has(key)) continue
    changed = true
    next.push(entry)
  }

  return changed ? next : prev
}

export function isEqualFileMetaRecord(
  a: FileMetaRecord | undefined,
  b: FileMetaRecord | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.path === b.path &&
    a.rating === b.rating &&
    a.note === b.note &&
    a.updatedAt === b.updatedAt &&
    stringArrayEqual(a.tagIds, b.tagIds)
  )
}

function isEqualTagDef(a: TagDef, b: TagDef): boolean {
  if (a === b) return true
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.color === b.color &&
    a.description === b.description &&
    a.createdAt === b.createdAt
  )
}

export function mergeMetadataSnapshot(
  prev: MetadataSnapshot,
  next: MetadataSnapshot,
): MetadataSnapshot {
  const prevTagsById = new Map(prev.tags.map(t => [t.id, t]))
  let tagsChanged = prev.tags.length !== next.tags.length
  const mergedTags = next.tags.map((tag, idx) => {
    const old = prevTagsById.get(tag.id)
    if (old && isEqualTagDef(old, tag)) {
      if (prev.tags[idx] !== old) tagsChanged = true
      return old
    }
    tagsChanged = true
    return tag
  })

  const prevKeys = Object.keys(prev.files)
  const nextKeys = Object.keys(next.files)
  let filesChanged = prevKeys.length !== nextKeys.length
  const mergedFiles: Record<string, FileMetaRecord> = {}
  for (const key of nextKeys) {
    const nextRec = next.files[key]!
    const oldRec = prev.files[key]
    if (oldRec && isEqualFileMetaRecord(oldRec, nextRec)) {
      mergedFiles[key] = oldRec
    } else {
      filesChanged = true
      mergedFiles[key] = nextRec
    }
  }

  const prevCountKeys = Object.keys(prev.tagCounts)
  const nextCountKeys = Object.keys(next.tagCounts)
  let countsChanged = prevCountKeys.length !== nextCountKeys.length
  if (!countsChanged) {
    for (const k of nextCountKeys) {
      if (prev.tagCounts[k] !== next.tagCounts[k]) {
        countsChanged = true
        break
      }
    }
  }

  if (!tagsChanged && !filesChanged && !countsChanged) return prev
  return {
    tags: tagsChanged ? mergedTags : prev.tags,
    files: filesChanged ? mergedFiles : prev.files,
    tagCounts: countsChanged ? next.tagCounts : prev.tagCounts,
  }
}
