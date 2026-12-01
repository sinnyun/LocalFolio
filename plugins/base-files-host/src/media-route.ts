import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  FolioError,
  type FolioFsService,
  type FolioNativeService,
  type FolioRouteHandler,
  type FolioThumbsService,
} from '@folio/base-contract'
import { normalizeBrowsePath } from './classify.js'
import type { ShellThumbProvider } from './win-thumb.js'

const THUMB_BUCKETS = [96, 160, 256, 512] as const

function snapThumbBucket(rawSize: number): number {
  const clamped = Math.max(48, Math.min(512, Math.round(rawSize)))
  for (const bucket of THUMB_BUCKETS) {
    if (clamped <= bucket) return bucket
  }
  return 512
}

export interface ThumbRouteHandlerDeps {
  readonly thumbs?: FolioThumbsService
  readonly native?: FolioNativeService
  readonly thumbProvider?: ShellThumbProvider
}

export function createThumbRouteHandler(
  depsOrProvider: ShellThumbProvider | ThumbRouteHandlerDeps,
): FolioRouteHandler {
  const deps: ThumbRouteHandlerDeps =
    'getThumbnail' in depsOrProvider ? { thumbProvider: depsOrProvider } : depsOrProvider

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const rawPath = url.searchParams.get('path')
    if (!rawPath) {
      throw new FolioError('missing_path', '缺少 path 参数', 400)
    }

    const filePath = normalizeBrowsePath(rawPath)
    let st
    try {
      st = await fsp.stat(filePath)
    } catch {
      // 路径刚被重命名 / 删除时，旧缩略图请求没有对应内容，语义上就是「没有缩略图」。
      return new Response(null, {
        status: 204,
        headers: { 'cache-control': 'private, max-age=60' },
      })
    }

    const rawSize = Number(url.searchParams.get('size') ?? '256')
    const bucketSize = snapThumbBucket(Number.isFinite(rawSize) ? rawSize : 256)
    const allowIconFallback = url.searchParams.get('fallback') === 'icon'
    const etag = `W/"thumb-${st.size}-${Math.trunc(st.mtimeMs)}-${bucketSize}-${allowIconFallback ? 1 : 0}"`

    if (request.headers.get('if-none-match') === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          etag,
          'cache-control': 'private, max-age=300',
        },
      })
    }

    const thumbs = deps.thumbs
    if (thumbs && st.isFile() && !allowIconFallback) {
      // 「这台机器有没有这个扩展名的缩略图处理器」问系统，不查手写清单。
      // 只有判定为 absent、且注册表也没给该格式声明专项生成器时才提前 204：
      // 省掉一次必然失败的 COM 调用，也不往索引里写无意义的 MISSING 记录。
      const ext = path.extname(filePath).toLowerCase()
      const probe = deps.native?.probeThumbProvider
        ? await deps.native.probeThumbProvider(ext).catch(() => null)
        : null
      const hasDedicatedGenerator = thumbs.listSupportedExtensions().includes(ext)
      if (probe?.status === 'absent' && !hasDedicatedGenerator) {
        return new Response(null, {
          status: 204,
          // 处理器是否存在是机器事实而不是文件内容，缓存久一点；装/卸软件后由 invalidation 处理。
          headers: { 'cache-control': 'private, max-age=600' },
        })
      }
    }

    let payload: { readonly buffer: Buffer; readonly mime: string } | null = null

    if (deps.thumbs && st.isFile()) {
      const rendered = await deps.thumbs
        .generate({
          filePath,
          maxDim: bucketSize,
          signal: request.signal,
          activity: { scope: 'files', key: 'thumbnails', title: '文件浏览器缩略图', item: filePath },
        })
        .catch(() => null)
      if (rendered && rendered.buffer.length > 0) {
        payload = { buffer: rendered.buffer, mime: rendered.mime }
      }
    }

    if (!payload && deps.native && (allowIconFallback || st.isDirectory())) {
      const nativeRes = await deps.native
        .getThumbnail(filePath, bucketSize, {
          allowIconFallback,
          signal: request.signal,
        })
        .catch(() => null)
      if (nativeRes && nativeRes.buffer.length > 0) {
        payload = { buffer: nativeRes.buffer, mime: nativeRes.mime }
      }
    }

    if (!payload && deps.thumbProvider) {
      const png = await deps.thumbProvider
        .getThumbnail(filePath, bucketSize, {
          allowIconFallback,
          signal: request.signal,
        })
        .catch(() => null)
      if (png && png.length > 0) {
        payload = { buffer: png, mime: 'image/png' }
      }
    }

    if (!payload || payload.buffer.length === 0) {
      return new Response(null, {
        status: 204,
        headers: {
          'cache-control': 'private, max-age=60',
        },
      })
    }

    return new Response(new Uint8Array(payload.buffer), {
      status: 200,
      headers: {
        'content-type': payload.mime,
        'content-length': String(payload.buffer.length),
        etag,
        'cache-control': 'private, max-age=300',
        'x-content-type-options': 'nosniff',
      },
    })
  }
}

export interface MissingPathResolver {
  (targetPath: string): Promise<string | null>
}

export function createMediaRouteHandler(
  fsService?: FolioFsService,
  resolveMissingPath?: MissingPathResolver,
): FolioRouteHandler {
  return async (request: Request): Promise<Response> => {
    if (!fsService) {
      throw new FolioError('fs_unavailable', '基础文件系统服务未就绪', 503)
    }
    const url = new URL(request.url)
    const rawPath = url.searchParams.get('path')
    if (!rawPath) {
      throw new FolioError('missing_path', '缺少 path 参数', 400)
    }
    const targetPath = resolveMissingPath
      ? (await resolveMissingPath(rawPath).catch(() => null)) ?? rawPath
      : rawPath
    return fsService.serveMediaFile(request, targetPath, { etagPrefix: 'media' })
  }
}

export function createDownloadRouteHandler(
  fsService?: FolioFsService,
  resolveMissingPath?: MissingPathResolver,
): FolioRouteHandler {
  return async (request: Request): Promise<Response> => {
    if (!fsService) {
      throw new FolioError('fs_unavailable', '基础文件系统服务未就绪', 503)
    }
    const url = new URL(request.url)
    const rawPath = url.searchParams.get('path')
    if (!rawPath) {
      throw new FolioError('missing_path', '缺少 path 参数', 400)
    }
    const targetPath = resolveMissingPath
      ? (await resolveMissingPath(rawPath).catch(() => null)) ?? rawPath
      : rawPath
    return fsService.serveDownloadFile(request, targetPath, { etagPrefix: 'dl' })
  }
}
