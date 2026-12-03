import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  FolioError,
  type FolioFsService,
  type FolioRouteHandler,
  type FolioThumbsService,
  type GeneratedThumbMime,
  type TemporaryProjectThumbSource,
} from '@folio/base-contract'
import {
  buildCoverFileName,
  buildReadableThumbRelPath,
  classifyProjectFile,
  computeThumbKey,
  isAlphaThumbExt,
  isPathInside,
  makeFingerprint,
  normalizeProjectPath,
} from './classify.js'
import type { ProjectMetaStore } from './meta-store.js'
import type { ProjectFileEntry, ProjectManifest, ProjectSummary } from '@folio/base-contract'

export const THUMB_MAX_DIM = 360

export interface RenderedThumb {
  readonly buffer: Buffer
  readonly mime: GeneratedThumbMime
  readonly fileName: string
}

function resolveThumbMime(
  buf: Buffer,
  fsService?: FolioFsService,
): 'image/jpeg' | 'image/png' | 'image/webp' {
  const detected = fsService?.sniffImageMime(buf)
  if (detected === 'image/png' || detected === 'image/webp' || detected === 'image/jpeg') {
    return detected
  }
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png'
  }
  return 'image/jpeg'
}

function mimeToExt(mime: GeneratedThumbMime): 'jpg' | 'png' | 'webp' | 'svg' {
  if (mime === 'image/svg+xml') return 'svg'
  if (mime === 'image/png') return 'png'
  if (mime === 'image/webp') return 'webp'
  return 'jpg'
}

interface EnsureThumbOptions {
  readonly signal?: AbortSignal
  readonly hideMetaDir?: boolean
  readonly projectName?: string
  readonly acquireSource?: () => Promise<TemporaryProjectThumbSource>
}

export interface ProjectThumbService {
  readCachedThumb(
    projectPath: string,
    projectId: string,
    relPath: string,
    thumbKey: string,
  ): Promise<RenderedThumb | null>
  ensureThumb(
    projectPath: string,
    projectId: string,
    relPath: string,
    thumbKey: string,
    options?: EnsureThumbOptions,
  ): Promise<RenderedThumb | null>
  ensureProjectCover(
    projectPath: string,
    projectId: string,
    projectName: string,
    coverEntry: ProjectFileEntry | null,
    previousCoverFileName?: string | null,
    options?: { readonly signal?: AbortSignal; readonly hideMetaDir?: boolean },
  ): Promise<RenderedThumb | null>
  warmGroupThumbs(
    projectPath: string,
    projectId: string,
    files: readonly ProjectFileEntry[],
    limit?: number,
    options?: { readonly hideMetaDir?: boolean },
  ): Promise<number>
  warmAllProjectThumbs(
    projectPath: string,
    projectId: string,
    files: readonly ProjectFileEntry[],
    options?: {
      readonly signal?: AbortSignal
      readonly hideMetaDir?: boolean
      readonly projectName?: string
      readonly onProgress?: (done: number, total: number, currentRelPath: string, failed: number) => void
    },
  ): Promise<{ readonly total: number; readonly warmed: number; readonly failed: number }>
  dispose(): void
}

export function createProjectThumbService(options: {
  readonly metaStore: ProjectMetaStore
  readonly thumbs: FolioThumbsService
  readonly fs?: FolioFsService
}): ProjectThumbService {
  const { metaStore, thumbs, fs: fsService } = options
  const inflight = new Map<string, Promise<RenderedThumb | null>>()

  const readCachedThumb = async (
    projectPath: string,
    projectId: string,
    relPath: string,
    thumbKey: string,
  ): Promise<RenderedThumb | null> => {
    const candidates: Array<{ fileName: string; mime: GeneratedThumbMime }> = [
      {
        fileName: buildReadableThumbRelPath(relPath, thumbKey, 'jpg', projectPath),
        mime: 'image/jpeg',
      },
      {
        fileName: buildReadableThumbRelPath(relPath, thumbKey, 'png', projectPath),
        mime: 'image/png',
      },
      {
        fileName: buildReadableThumbRelPath(relPath, thumbKey, 'webp', projectPath),
        mime: 'image/webp',
      },
      {
        fileName: buildReadableThumbRelPath(relPath, thumbKey, 'svg', projectPath),
        mime: 'image/svg+xml',
      },
      { fileName: `360-${thumbKey}.jpg`, mime: 'image/jpeg' },
      { fileName: `360-${thumbKey}.png`, mime: 'image/png' },
      { fileName: `120-${thumbKey}.jpg`, mime: 'image/jpeg' },
      { fileName: `120-${thumbKey}.png`, mime: 'image/png' },
    ]

    for (const candidate of candidates) {
      const hit = await metaStore.findThumbFile(projectPath, projectId, candidate.fileName)
      if (hit) {
        return { buffer: hit.buffer, mime: candidate.mime, fileName: candidate.fileName }
      }
    }
    return null
  }

  const ensureThumb = async (
    projectPath: string,
    projectId: string,
    relPath: string,
    thumbKey: string,
    opts: EnsureThumbOptions = {},
  ): Promise<RenderedThumb | null> => {
    const absPath = normalizeProjectPath(path.join(projectPath, relPath))
    if (!isPathInside(projectPath, absPath)) {
      throw new FolioError('forbidden_path', '非法文件相对路径', 403)
    }

    const cached = await readCachedThumb(projectPath, projectId, relPath, thumbKey)
    if (cached) return cached

    if (!opts.acquireSource) {
      const source = await fsp.stat(absPath).catch(() => null)
      if (!source?.isFile()) return null
    }
    opts.signal?.throwIfAborted()

    const inflightKey = `${projectId}|360|${thumbKey}|${opts.acquireSource ? 'archive' : 'live'}`
    const existing = inflight.get(inflightKey)
    if (existing) return existing

    const ext = path.extname(relPath).toLowerCase()
    const preferPng = isAlphaThumbExt(ext)
    const pending = (async (): Promise<RenderedThumb | null> => {
      const temporary = await opts.acquireSource?.()
      try {
        opts.signal?.throwIfAborted()
        const rendered = await thumbs.generate({
          filePath: temporary?.localPath ?? absPath,
          maxDim: THUMB_MAX_DIM,
          preferPng,
          signal: opts.signal,
          transient: Boolean(temporary),
          ...(opts.projectName ? {
            activity: {
              scope: 'projects',
              key: `thumbnails:${projectId}`,
              title: `项目缩略图：${opts.projectName}`,
              item: relPath,
              meta: { projectId, projectName: opts.projectName },
              retry: {
                kind: 'projects-thumbs',
                params: { projectId, projectName: opts.projectName },
              },
            },
          } : {}),
        })
        opts.signal?.throwIfAborted()
        if (!rendered || rendered.buffer.length === 0) return null
        const outExt = mimeToExt(rendered.mime)
        const fileName = buildReadableThumbRelPath(relPath, thumbKey, outExt, projectPath)
        await metaStore.writeThumbFile(projectPath, projectId, fileName, rendered.buffer, {
          hideMetaDir: opts.hideMetaDir,
        })
        return { buffer: rendered.buffer, mime: rendered.mime, fileName }
      } finally {
        await temporary?.release()
      }
    })().catch(err => {
      if (opts.acquireSource) throw err
      return null
    }).finally(() => {
      inflight.delete(inflightKey)
    })

    inflight.set(inflightKey, pending)
    return pending
  }

  const ensureProjectCover = async (
    projectPath: string,
    projectId: string,
    projectName: string,
    coverEntry: ProjectFileEntry | null,
    previousCoverFileName?: string | null,
    opts: { readonly signal?: AbortSignal; readonly hideMetaDir?: boolean } = {},
  ): Promise<RenderedThumb | null> => {
    const coverFileName = buildCoverFileName(projectName)
    if (!coverEntry || !coverEntry.thumbSupported) {
      const existing = await metaStore.findCoverFile(projectPath, projectId, coverFileName)
      if (existing) {
        return {
          buffer: existing.buffer,
          mime: resolveThumbMime(existing.buffer, fsService),
          fileName: coverFileName,
        }
      }
      return null
    }

    const absPath = normalizeProjectPath(path.join(projectPath, coverEntry.relPath))
    if (!isPathInside(projectPath, absPath)) return null

    let buffer: Buffer | null = null
    let mime: GeneratedThumbMime = 'image/jpeg'

    let existsOnDisk = false
    try {
      const st = await fsp.stat(absPath)
      existsOnDisk = st.isFile()
    } catch {
      existsOnDisk = false
    }

    if (existsOnDisk) {
      const rendered = await thumbs
        .generate({
          filePath: absPath,
          maxDim: THUMB_MAX_DIM,
          preferPng: false,
          signal: opts.signal,
        })
        .catch(() => null)
      if (rendered && rendered.buffer.length > 0 && rendered.mime !== 'image/svg+xml') {
        buffer = rendered.buffer
        mime = rendered.mime
      }
    }

    // Zero-decompression reuse when archived
    if (!buffer) {
      const cachedThumb = await readCachedThumb(
        projectPath,
        projectId,
        coverEntry.relPath,
        coverEntry.thumbKey,
      )
      if (cachedThumb && cachedThumb.buffer.length > 0 && cachedThumb.mime !== 'image/svg+xml') {
        buffer = cachedThumb.buffer
        mime = cachedThumb.mime
      }
    }

    if (!buffer && previousCoverFileName) {
      const prevHit = await metaStore.findCoverFile(projectPath, projectId, previousCoverFileName)
      if (prevHit) {
        buffer = prevHit.buffer
        mime = resolveThumbMime(prevHit.buffer, fsService)
      }
    }

    if (!buffer || buffer.length === 0) return null

    await metaStore.writeCoverFile(
      projectPath,
      projectId,
      coverFileName,
      buffer,
      previousCoverFileName,
      { hideMetaDir: opts.hideMetaDir },
    )
    return { buffer, mime, fileName: coverFileName }
  }

  return {
    readCachedThumb,
    ensureThumb,
    ensureProjectCover,
    async warmGroupThumbs(projectPath, projectId, files, limit = 24, opts = {}): Promise<number> {
      const targets = files.filter(f => f.thumbSupported).slice(0, limit)
      let generated = 0
      await Promise.all(
        targets.map(async file => {
          const hit = await readCachedThumb(projectPath, projectId, file.relPath, file.thumbKey)
          if (hit) return
          const res = await ensureThumb(projectPath, projectId, file.relPath, file.thumbKey, opts)
          if (res) generated += 1
        }),
      )
      return generated
    },
    async warmAllProjectThumbs(projectPath, projectId, files, opts = {}) {
      const targets = files.filter(f => f.thumbSupported)
      const total = targets.length
      if (total === 0) return { total: 0, warmed: 0, failed: 0 }
      let done = 0
      let warmed = 0
      let failed = 0
      await Promise.all(
        targets.map(async file => {
          if (opts.signal?.aborted) return
          const hit = await readCachedThumb(projectPath, projectId, file.relPath, file.thumbKey)
          if (!hit) {
            const res = await ensureThumb(projectPath, projectId, file.relPath, file.thumbKey, {
              signal: opts.signal,
              hideMetaDir: opts.hideMetaDir,
              projectName: opts.projectName,
            })
            if (res) warmed += 1
            else if (!opts.signal?.aborted) failed += 1
          }
          done += 1
          opts.onProgress?.(done, total, file.relPath, failed)
        }),
      )
      return { total, warmed, failed }
    },
    dispose(): void {
      inflight.clear()
    },
  }
}

export function createProjectThumbRouteHandler(options: {
  readonly fs?: FolioFsService
  readonly resolveProjectSummary: (projectId: string) => Promise<ProjectSummary | null>
  readonly resolveProjectManifest: (
    projectPath: string,
    projectId: string,
  ) => Promise<ProjectManifest | null>
  readonly thumbService: ProjectThumbService
  readonly metaStore: ProjectMetaStore
}): FolioRouteHandler {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const projectId = url.searchParams.get('projectId')?.trim()
    const kind = url.searchParams.get('kind')?.trim()
    if (!projectId) {
      throw new FolioError('invalid_params', '缺少 projectId 参数', 400)
    }

    const summary = await options.resolveProjectSummary(projectId)
    if (!summary) {
      throw new FolioError('project_not_found', `项目不存在: ${projectId}`, 404)
    }

    if (kind === 'cover') {
      const version = url.searchParams.get('v')?.trim() || summary.coverThumbKey || 'cover'
      const etag = `"pc-${projectId}-${version}"`
      if (request.headers.get('if-none-match') === etag) {
        return new Response(null, {
          status: 304,
          headers: {
            etag,
            'cache-control': 'public, max-age=31536000, immutable',
          },
        })
      }

      const coverFileName = buildCoverFileName(summary.name)
      const hit = await options.metaStore.findCoverFile(summary.path, projectId, coverFileName)
      let buffer = hit?.buffer ?? null
      let mime: GeneratedThumbMime = buffer ? resolveThumbMime(buffer, options.fs) : 'image/jpeg'

      if (!buffer) {
        const manifest = await options.resolveProjectManifest(summary.path, projectId)
        const coverEntry =
          manifest?.coverRelPath
            ? manifest.groups
                .flatMap(g => g.files)
                .find(f => f.relPath === manifest.coverRelPath) ?? null
            : null
        const ensured = await options.thumbService.ensureProjectCover(
          summary.path,
          projectId,
          summary.name,
          coverEntry,
          manifest?.coverThumbFile,
          { signal: request.signal },
        )
        if (ensured) {
          buffer = ensured.buffer
          mime = ensured.mime
        }
      }

      if (!buffer || buffer.length === 0) {
        return new Response(null, {
          status: 204,
        headers: { 'cache-control': 'no-store' },
        })
      }

      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          'content-type': mime,
          'content-length': String(buffer.length),
          etag,
          'cache-control': 'public, max-age=31536000, immutable',
          'x-content-type-options': 'nosniff',
        },
      })
    }

    const relPath = url.searchParams.get('relPath')?.trim()
    const thumbKey = url.searchParams.get('tk')?.trim()
    if (!relPath || !thumbKey) {
      throw new FolioError('invalid_params', '缺少 relPath / tk 参数', 400)
    }

    const absPath = normalizeProjectPath(path.join(summary.path, relPath))
    if (!isPathInside(summary.path, absPath)) {
      throw new FolioError('forbidden_path', '拒绝越权路径访问', 403)
    }

    const etag = `"pt-${projectId}-360-${thumbKey}"`
    if (request.headers.get('if-none-match') === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          etag,
          'cache-control': 'public, max-age=31536000, immutable',
        },
      })
    }

    const result = await options.thumbService.ensureThumb(
      summary.path,
      projectId,
      relPath,
      thumbKey,
      { signal: request.signal, projectName: summary.name },
    )

    if (!result || result.buffer.length === 0) {
      return new Response(null, {
        status: 204,
        headers: { 'cache-control': 'private, max-age=60' },
      })
    }

    const headers: Record<string, string> = {
      'content-type': result.mime,
      'content-length': String(result.buffer.length),
      etag,
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    }
    if (result.mime === 'image/svg+xml') {
      headers['content-security-policy'] = 'sandbox'
    }
    return new Response(new Uint8Array(result.buffer), { status: 200, headers })
  }
}

/** 画布仅针对本次打开的进行中项目生成缩略图，不要求先登记到项目库。 */
export function createCanvasThumbRouteHandler(options: {
  readonly resolveProjectPath: (projectId: string) => string | null
  readonly resolveAdditionalFile?: (projectId: string, relPath: string, thumbKey: string) => boolean
  readonly resolveProjectManifest: (
    projectPath: string,
    projectId: string,
  ) => Promise<ProjectManifest | null>
  readonly thumbService: ProjectThumbService
}): FolioRouteHandler {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const projectId = url.searchParams.get('projectId')?.trim()
    const relPath = url.searchParams.get('relPath')?.trim()
    const thumbKey = url.searchParams.get('tk')?.trim()
    const projectPath = projectId ? options.resolveProjectPath(projectId) : null
    if (!projectId || !relPath || !thumbKey || !projectPath) {
      throw new FolioError('invalid_params', '缺少有效的画布项目缩略图参数', 400)
    }

    const absPath = normalizeProjectPath(path.join(projectPath, relPath))
    if (!isPathInside(projectPath, absPath)) {
      throw new FolioError('forbidden_path', '拒绝越权路径访问', 403)
    }
    const manifest = await options.resolveProjectManifest(projectPath, projectId)
    const entry = manifest?.groups.flatMap(group => group.files)
      .find(file => file.relPath === relPath && file.thumbKey === thumbKey)
    let supported = entry?.thumbSupported ??
      options.resolveAdditionalFile?.(projectId, relPath, thumbKey) ?? false
    if (!entry && !supported) {
      try {
        const stat = await fsp.stat(absPath)
        const fileMeta = classifyProjectFile(path.basename(relPath))
        supported = stat.isFile() && fileMeta.thumbSupported &&
          computeThumbKey(relPath, makeFingerprint(stat.size, stat.mtimeMs)) === thumbKey
      } catch {
        supported = false
      }
    }
    if (!supported) {
      throw new FolioError('project_file_not_found', '画布文件条目不存在或缩略图不受支持', 404)
    }

    const etag = `"pc-${projectId}-360-${thumbKey}"`
    if (request.headers.get('if-none-match') === etag) {
      return new Response(null, {
        status: 304,
        headers: { etag, 'cache-control': 'public, max-age=31536000, immutable' },
      })
    }

    const result = await options.thumbService.ensureThumb(
      projectPath,
      projectId,
      relPath,
      thumbKey,
      { signal: request.signal, projectName: manifest?.name },
    )
    if (!result || result.buffer.length === 0) {
      return new Response(null, { status: 204, headers: { 'cache-control': 'private, max-age=60' } })
    }
    const headers: Record<string, string> = {
      'content-type': result.mime,
      'content-length': String(result.buffer.length),
      etag,
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    }
    if (result.mime === 'image/svg+xml') headers['content-security-policy'] = 'sandbox'
    return new Response(new Uint8Array(result.buffer), { status: 200, headers })
  }
}

export function createProjectMediaRouteHandler(options: {
  readonly fs?: FolioFsService
  readonly resolveProjectPath: (projectId: string) => Promise<string | null>
  readonly resolveMediaFilePath?: (
    projectId: string,
    relPath: string,
    signal?: AbortSignal,
  ) => Promise<string | null>
}): FolioRouteHandler {
  return async (request: Request): Promise<Response> => {
    if (!options.fs) {
      throw new FolioError('fs_unavailable', '基础文件系统服务未就绪', 503)
    }
    const url = new URL(request.url)
    const projectId = url.searchParams.get('projectId')?.trim()
    const relPath = url.searchParams.get('relPath')?.trim()
    if (!projectId || !relPath) {
      throw new FolioError('invalid_params', '缺少 projectId 或 relPath 参数', 400)
    }

    const projectPath = await options.resolveProjectPath(projectId)
    if (!projectPath) {
      throw new FolioError('project_not_found', `项目不存在: ${projectId}`, 404)
    }

    const absPath = normalizeProjectPath(path.join(projectPath, relPath))
    if (!isPathInside(projectPath, absPath)) {
      throw new FolioError('forbidden_path', '拒绝越权路径访问', 403)
    }

    let resolvedPath = absPath
    let st: fs.Stats | null = null
    try {
      st = await fsp.stat(absPath)
    } catch {
      st = null
    }

    if (!st && options.resolveMediaFilePath) {
      const resolved = await options.resolveMediaFilePath(projectId, relPath, request.signal)
      if (resolved) {
        try {
          st = await fsp.stat(resolved)
          resolvedPath = resolved
        } catch {
          st = null
        }
      }
    }

    if (!st) {
      throw new FolioError('not_found', `文件不存在: ${relPath}`, 404)
    }

    return options.fs.serveMediaFile(request, resolvedPath, { etagPrefix: 'pm' })
  }
}
