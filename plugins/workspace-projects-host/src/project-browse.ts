import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  type ProjectDirectoryEntryInfo,
  type ProjectDirectoryListing,
  type ProjectFileResolveContext,
  type ProjectFileResolvePurpose,
  type ProjectFileResolveResult,
  type ProjectFileResolver,
  type ProjectManifest,
  type ProjectSummary,
} from '@folio/base-contract'
import { isPathInside, normalizeProjectPath } from './classify.js'
import { toHostRecord } from './scan.js'

/** 解析项目内路径所需的三个依赖；动作层与 `folioProjectsHost` 共用。 */
export interface ProjectFileResolveDeps {
  readonly resolveProjectById: (projectId: string) => Promise<ProjectSummary | null>
  readonly metaStore: {
    readManifest(projectPath: string, projectId?: string): Promise<ProjectManifest | null>
  }
  readonly getSortedResolvers: () => ProjectFileResolver[]
}

function findManifestFile(manifest: ProjectManifest | null, relPath: string) {
  return (
    manifest?.groups.flatMap(group => group.files).find(file => file.relPath === relPath) ?? null
  )
}

/**
 * 把项目内相对路径解析成系统可用的实体路径。
 *
 * 顺序是有意的：磁盘上已有实体时永不触碰归档（避免无谓的解压），
 * 只有实体缺失才依次交给扩展解析器。`open` 优先 `resolveForOpen`、
 * 拿不到再退到 `resolveForMedia`；`media` 反之；`reveal` 只认 `resolveForReveal`。
 */
export async function resolveProjectFileForPurpose(
  deps: ProjectFileResolveDeps,
  input: {
    readonly projectId: string
    readonly relPath: string
    readonly purpose?: ProjectFileResolvePurpose
    readonly signal?: AbortSignal
  },
): Promise<ProjectFileResolveResult | null> {
  const summary = await deps.resolveProjectById(input.projectId)
  if (!summary) return null

  const relPath = input.relPath.split('\\').join('/').replace(/^\/+/, '')
  if (!relPath) return null
  const absPath = normalizeProjectPath(path.join(summary.path, relPath))
  if (!isPathInside(summary.path, absPath)) return null

  const manifest = await deps.metaStore.readManifest(summary.path, summary.id)
  const entry = findManifestFile(manifest, relPath)

  const liveStat = await fsp.stat(absPath).catch(() => null)
  if (liveStat?.isFile()) {
    return {
      localPath: absPath,
      extractedFromArchive: false,
      thumbKey: entry?.thumbKey ?? null,
    }
  }

  const purpose = input.purpose ?? 'open'
  const ctx: ProjectFileResolveContext = {
    project: toHostRecord(summary),
    relPath,
    thumbKey: entry?.thumbKey,
    archive: manifest?.archive ?? null,
    signal: input.signal,
  }

  const order =
    purpose === 'reveal'
      ? (['resolveForReveal'] as const)
      : purpose === 'media'
        ? (['resolveForMedia', 'resolveForOpen'] as const)
        : (['resolveForOpen', 'resolveForMedia'] as const)

  for (const method of order) {
    for (const resolver of deps.getSortedResolvers()) {
      const resolve = resolver[method]
      if (!resolve) continue
      const resolved = await resolve(ctx)
      if (resolved?.localPath) {
        return {
          localPath: resolved.localPath,
          extractedFromArchive: Boolean(
            (resolved as { extractedFromArchive?: boolean }).extractedFromArchive,
          ),
          thumbKey: entry?.thumbKey ?? null,
        }
      }
    }
  }

  return null
}

/** 项目根或其后代目录 → posix 相对路径；不在项目内返回 null。 */
export function toProjectRelativePath(projectPath: string, targetPath: string): string | null {
  const normProject = normalizeProjectPath(projectPath)
  const normTarget = normalizeProjectPath(targetPath)
  if (!normProject || !normTarget) return null
  const projectKey = process.platform === 'win32' ? normProject.toLowerCase() : normProject
  const targetKey = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget
  const same = projectKey.replace(/[\\/]+$/, '') === targetKey.replace(/[\\/]+$/, '')
  if (!same && !isPathInside(normProject, normTarget)) return null
  const rel = same ? '' : path.relative(normProject, normTarget)
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join('/')
}

export function normalizeProjectRelDir(relDir: string): string {
  return relDir
    .split('\\')
    .join('/')
    .split('/')
    .filter(segment => segment && segment !== '.')
    .join('/')
}

/**
 * 把清单里某一层的文件与子目录摊平成目录条目。
 * `archiveOnly` 只在归档项目里、且磁盘上确实没有实体时才为真——
 * 源文件保留（`sourceDisposal: keep`）的项目因此不会被误标。
 */
export async function buildProjectDirectoryListing(
  summary: ProjectSummary,
  manifest: ProjectManifest,
  relDir: string,
): Promise<ProjectDirectoryListing> {
  const normDir = normalizeProjectRelDir(relDir)
  const prefix = normDir ? `${normDir}/` : ''

  const files: Array<Omit<ProjectDirectoryEntryInfo, 'archiveOnly'>> = []
  const folderNames = new Set<string>()

  for (const group of manifest.groups) {
    for (const file of group.files) {
      if (!file.relPath.startsWith(prefix) || file.relPath === normDir) continue
      const rest = file.relPath.slice(prefix.length)
      const slash = rest.indexOf('/')
      if (slash >= 0) {
        folderNames.add(rest.slice(0, slash))
        continue
      }
      files.push({
        relPath: file.relPath,
        name: file.name,
        isDir: false,
        size: file.size,
        mtimeMs: file.mtimeMs,
        thumbKey: file.thumbKey,
      })
    }
  }

  const archived = manifest.archive?.mode === 'archived'
  const isArchiveOnly = async (relPath: string): Promise<boolean> => {
    if (!archived) return false
    const absPath = normalizeProjectPath(path.join(summary.path, relPath))
    if (!isPathInside(summary.path, absPath)) return true
    const st = await fsp.stat(absPath).catch(() => null)
    return st === null
  }

  const entries = await Promise.all<ProjectDirectoryEntryInfo>([
    ...files.map(async file => ({ ...file, archiveOnly: await isArchiveOnly(file.relPath) })),
    ...Array.from(folderNames).map(async name => {
      const relPath = `${prefix}${name}`
      return {
        relPath,
        name,
        isDir: true,
        size: 0,
        mtimeMs: 0,
        thumbKey: null,
        archiveOnly: await isArchiveOnly(relPath),
      }
    }),
  ])

  return { project: toHostRecord(summary), relDir: normDir, entries }
}
