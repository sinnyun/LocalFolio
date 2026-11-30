import { mediaMimeOf, type ProjectFileEntry, type ProjectSummary } from '@folio/base-contract'
import { rpcCall } from '@folio/base-contract/rpc'
import type { FolioFileDragTarget } from '@folio/base-ui-kit/client'

/**
 * 项目库的拖拽源。
 *
 * 拖出去的必须是项目里（或归档包里）的原始文件，缩略图只是卡片上的视觉表现。
 * 下载走 `/lf/files/download`：它对任意扩展名都可用，并且路径不存在时会回落到
 * 项目库解析器（归档内条目按需提取）。`/lf/projects/media` 只服务可预览的媒体类型，
 * 拿它拖 txt / zip / cdr 会 500。
 *
 * `resolveFallbackPaths` 再把磁盘路径补上供工作区之间互拖使用——归档内条目只有
 * 提取之后才有实体路径。
 */

/** 把项目根的绝对路径与 posix 风格的 `relPath` 拼成宿主路径。 */
export function projectAbsPath(projectPath: string, relPath: string): string {
  const separator = projectPath.includes('\\') ? '\\' : '/'
  const root = projectPath.replace(/[\\/]+$/, '')
  const parts = relPath.split('/').filter(part => part.length > 0).join(separator)
  return parts.length > 0 ? `${root}${separator}${parts}` : root
}

function baseName(relPath: string): string {
  const index = relPath.lastIndexOf('/')
  return index >= 0 ? relPath.slice(index + 1) : relPath
}

function buildProjectDownloadUrl(absolutePath: string, mtimeMs?: number): string {
  const params = new URLSearchParams({ path: absolutePath })
  if (mtimeMs !== undefined) params.set('v', String(Math.trunc(mtimeMs)))
  return `/lf/files/download?${params.toString()}`
}

async function materializeProjectPath(path: string): Promise<readonly string[] | null> {
  const result = await rpcCall<{
    readonly results: ReadonlyArray<{ readonly path: string; readonly localPath: string | null }>
  }>('files.project.materialize', { paths: [path] })
  const localPath = result.results?.find(item => item.path === path)?.localPath ?? null
  return localPath ? [localPath] : null
}

function dragTargetForRelPath(
  project: ProjectSummary,
  relPath: string,
  options: {
    readonly name: string
    readonly mime: string
    readonly size?: number
    readonly mtimeMs?: number
  },
): FolioFileDragTarget {
  const absolute = projectAbsPath(project.path, relPath)
  return {
    key: `${project.id}:${relPath}`,
    source: {
      kind: 'url',
      url: buildProjectDownloadUrl(absolute, options.mtimeMs),
      name: options.name,
      mediaType: options.mime,
    },
    sourceWorkspace: 'projects',
    size: options.size,
    resolveFallbackPaths: () => materializeProjectPath(absolute),
  }
}

/** 项目清单里的一个文件：拖出原始文件，不是它的缩略图。 */
export function projectFileDragTarget(
  project: ProjectSummary,
  file: ProjectFileEntry,
): FolioFileDragTarget {
  return dragTargetForRelPath(project, file.relPath, {
    name: file.name,
    mime: file.mime,
    size: file.size,
    mtimeMs: file.mtimeMs,
  })
}

/** 项目封面也是缩略图，拖出去的原文件是封面源文件；没有封面时返回 `null`。 */
export function projectCoverDragTarget(project: ProjectSummary): FolioFileDragTarget | null {
  if (!project.coverRelPath) return null
  const name = baseName(project.coverRelPath)
  return dragTargetForRelPath(project, project.coverRelPath, {
    name,
    mime: mediaMimeOf(name),
  })
}
