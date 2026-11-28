import type {
  LibraryIndex,
  LibraryRoot,
  ProjectFileEntry,
  ProjectFolderGroup,
  ProjectManifest,
  ProjectSummary,
} from './types.js'

function stringArrayEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export function isEqualLibraryRoot(a: LibraryRoot, b: LibraryRoot): boolean {
  if (a === b) return true
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.rootPath === b.rootPath &&
    a.addedAt === b.addedAt &&
    a.lastScannedAt === b.lastScannedAt &&
    a.projectCount === b.projectCount
  )
}

export function isEqualProjectSummary(a: ProjectSummary, b: ProjectSummary): boolean {
  if (a === b) return true
  return (
    a.id === b.id &&
    a.libraryId === b.libraryId &&
    a.name === b.name &&
    a.path === b.path &&
    a.coverRelPath === b.coverRelPath &&
    a.coverFingerprint === b.coverFingerprint &&
    a.coverThumbKey === b.coverThumbKey &&
    a.summary === b.summary &&
    a.projectType === b.projectType &&
    a.fileCount === b.fileCount &&
    a.folderCount === b.folderCount &&
    a.totalBytes === b.totalBytes &&
    a.lastScannedAt === b.lastScannedAt &&
    a.aiExtractedAt === b.aiExtractedAt &&
    a.hasChanges === b.hasChanges &&
    a.changeSummary.added === b.changeSummary.added &&
    a.changeSummary.modified === b.changeSummary.modified &&
    a.changeSummary.removed === b.changeSummary.removed &&
    a.missing === b.missing &&
    a.metaWritable === b.metaWritable &&
    a.archived === b.archived &&
    a.archiveBytes === b.archiveBytes &&
    a.archiveFileName === b.archiveFileName &&
    a.extractedUnmodified === b.extractedUnmodified &&
    stringArrayEqual(a.tags, b.tags)
  )
}

export function mergeLibraryIndex(
  prev: LibraryIndex | undefined,
  next: LibraryIndex,
): LibraryIndex {
  if (!prev) return next

  const prevLibMap = new Map(prev.libraries.map(l => [l.id, l]))
  let libsChanged = prev.libraries.length !== next.libraries.length
  const mergedLibs = next.libraries.map((lib, idx) => {
    const old = prevLibMap.get(lib.id)
    if (old && isEqualLibraryRoot(old, lib)) {
      if (prev.libraries[idx] !== old) libsChanged = true
      return old
    }
    libsChanged = true
    return lib
  })

  const prevProjMap = new Map(prev.projects.map(p => [p.id, p]))
  let projsChanged = prev.projects.length !== next.projects.length
  const mergedProjects = next.projects.map((proj, idx) => {
    const old = prevProjMap.get(proj.id)
    if (old && isEqualProjectSummary(old, proj)) {
      if (prev.projects[idx] !== old) projsChanged = true
      return old
    }
    projsChanged = true
    return proj
  })

  if (!libsChanged && !projsChanged) return prev
  return {
    version: next.version,
    libraries: libsChanged ? mergedLibs : prev.libraries,
    projects: projsChanged ? mergedProjects : prev.projects,
  }
}

export function patchProjectSummaryInIndex(
  prev: LibraryIndex | undefined,
  projectId: string,
  summary: ProjectSummary | null,
): LibraryIndex | undefined {
  if (!prev) return prev
  const existingIdx = prev.projects.findIndex(p => p.id === projectId)

  if (!summary) {
    if (existingIdx < 0) return prev
    const removed = prev.projects[existingIdx]!
    const nextProjects = prev.projects.filter(p => p.id !== projectId)
    const libCount = nextProjects.filter(p => p.libraryId === removed.libraryId).length
    const nextLibraries = prev.libraries.map(lib =>
      lib.id === removed.libraryId && lib.projectCount !== libCount
        ? { ...lib, projectCount: libCount }
        : lib,
    )
    return {
      ...prev,
      libraries: nextLibraries,
      projects: nextProjects,
    }
  }

  if (existingIdx >= 0) {
    const existing = prev.projects[existingIdx]!
    if (isEqualProjectSummary(existing, summary)) return prev
    const nextProjects = prev.projects.map((p, idx) => (idx === existingIdx ? summary : p))
    return {
      ...prev,
      projects: nextProjects,
    }
  }

  const nextProjects = [...prev.projects, summary].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  )
  const libCount = nextProjects.filter(p => p.libraryId === summary.libraryId).length
  const nextLibraries = prev.libraries.map(lib =>
    lib.id === summary.libraryId && lib.projectCount !== libCount
      ? { ...lib, projectCount: libCount }
      : lib,
  )
  return {
    ...prev,
    libraries: nextLibraries,
    projects: nextProjects,
  }
}

export function patchLibraryInIndex(
  prev: LibraryIndex | undefined,
  libraryId: string,
  partial: LibraryIndex,
): LibraryIndex | undefined {
  if (!prev) return partial

  const incomingLib = partial.libraries.find(l => l.id === libraryId) ?? null
  const keptProjects = prev.projects.filter(p => p.libraryId !== libraryId)
  const nextProjectsRaw = [...keptProjects, ...partial.projects].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  )

  const prevLibMap = new Map(prev.libraries.map(l => [l.id, l]))
  let nextLibraries: LibraryRoot[]
  if (incomingLib) {
    const exists = prevLibMap.has(libraryId)
    nextLibraries = exists
      ? prev.libraries.map(l =>
          l.id === libraryId ? (isEqualLibraryRoot(l, incomingLib) ? l : incomingLib) : l,
        )
      : [...prev.libraries, incomingLib]
  } else {
    nextLibraries = prev.libraries.filter(l => l.id !== libraryId)
  }

  return mergeLibraryIndex(prev, {
    version: prev.version,
    libraries: nextLibraries,
    projects: nextProjectsRaw,
  })
}

export function isEqualProjectFileEntry(a: ProjectFileEntry, b: ProjectFileEntry): boolean {
  if (a === b) return true
  return (
    a.relPath === b.relPath &&
    a.folderRelPath === b.folderRelPath &&
    a.name === b.name &&
    a.ext === b.ext &&
    a.category === b.category &&
    a.mime === b.mime &&
    a.thumbSupported === b.thumbSupported &&
    a.size === b.size &&
    a.mtimeMs === b.mtimeMs &&
    a.fingerprint === b.fingerprint &&
    a.thumbKey === b.thumbKey
  )
}

export function mergeProjectManifest(
  prev: ProjectManifest | null,
  next: ProjectManifest,
): ProjectManifest {
  if (!prev || prev.projectId !== next.projectId) return next

  const prevGroupsByPath = new Map(prev.groups.map(g => [g.relPath, g]))
  let groupsChanged = prev.groups.length !== next.groups.length

  const mergedGroups: ProjectFolderGroup[] = next.groups.map((nextGroup, gIdx) => {
    const prevGroup = prevGroupsByPath.get(nextGroup.relPath)
    if (!prevGroup) {
      groupsChanged = true
      return nextGroup
    }
    if (prev.groups[gIdx] !== prevGroup) {
      groupsChanged = true
    }

    const prevFilesByPath = new Map(prevGroup.files.map(f => [f.relPath, f]))
    let filesChanged = prevGroup.files.length !== nextGroup.files.length
    const mergedFiles = nextGroup.files.map((nextFile, fIdx) => {
      const oldFile = prevFilesByPath.get(nextFile.relPath)
      if (oldFile && isEqualProjectFileEntry(oldFile, nextFile)) {
        if (prevGroup.files[fIdx] !== oldFile) filesChanged = true
        return oldFile
      }
      filesChanged = true
      return nextFile
    })

    if (
      !filesChanged &&
      prevGroup.name === nextGroup.name &&
      prevGroup.depth === nextGroup.depth &&
      prevGroup.fileCount === nextGroup.fileCount &&
      prevGroup.totalBytes === nextGroup.totalBytes
    ) {
      return prevGroup
    }

    groupsChanged = true
    return {
      ...nextGroup,
      files: filesChanged ? mergedFiles : prevGroup.files,
    }
  })

  if (
    !groupsChanged &&
    prev.updatedAt === next.updatedAt &&
    prev.lastScannedAt === next.lastScannedAt &&
    prev.coverRelPath === next.coverRelPath &&
    prev.coverThumbFile === next.coverThumbFile &&
    prev.summary === next.summary &&
    prev.projectType === next.projectType &&
    prev.aiExtractedAt === next.aiExtractedAt &&
    prev.fingerprintDigest === next.fingerprintDigest &&
    stringArrayEqual(prev.tags, next.tags) &&
    prev.aiLastTrace === next.aiLastTrace &&
    JSON.stringify(prev.archive) === JSON.stringify(next.archive) &&
    JSON.stringify(prev.layers) === JSON.stringify(next.layers)
  ) {
    return prev
  }

  return {
    ...next,
    groups: groupsChanged ? mergedGroups : prev.groups,
  }
}
