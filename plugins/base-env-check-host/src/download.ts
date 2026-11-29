import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { FolioError } from '@folio/base-contract'
import type { EnvDownloadSpec } from './types.js'

const execFileAsync = promisify(execFile)

const MIN_EXECUTABLE_BYTES = 16 * 1024
const USER_AGENT = 'LocalFolio-EnvCheck'
/** 解压后往下找可执行文件的最大层数，避免把整个大目录树扫完。 */
const MAX_SEARCH_DEPTH = 4

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface DownloadProgress {
  readonly current: number
  readonly total: number | null
  readonly message: string
}

export interface ResolvedAsset {
  readonly url: string
  readonly name: string
  readonly tag: string
}

/** 镜像前缀按「/ 结尾直接拼，否则补一个 /」处理，与归档插件的约定保持一致。 */
export function applyMirrorPrefix(rawUrl: string, mirrorPrefix: string): string {
  const prefix = mirrorPrefix.trim()
  if (!prefix) return rawUrl
  return prefix.endsWith('/') ? `${prefix}${rawUrl}` : `${prefix}/${rawUrl}`
}

interface GithubReleaseAsset {
  readonly name?: string
  readonly browser_download_url?: string
  readonly size?: number
}

interface GithubReleaseEntry {
  readonly tag_name?: string
  readonly draft?: boolean
  readonly prerelease?: boolean
  readonly assets?: readonly GithubReleaseAsset[]
}

/**
 * 从 GitHub 最新若干 Release 里找出第一个匹配的资产。
 * 跳过 draft；prerelease 保留（zpaqfranz 的稳定资产也常标 prerelease）。
 */
export async function resolveGithubAsset(options: {
  readonly repo: string
  readonly assetPattern: RegExp
  readonly mirrorPrefix?: string
  readonly fetchImpl?: FetchLike
  readonly signal?: AbortSignal
}): Promise<ResolvedAsset> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
  const apiUrl = applyMirrorPrefix(
    `https://api.github.com/repos/${options.repo}/releases?per_page=8`,
    options.mirrorPrefix ?? '',
  )
  const response = await fetchImpl(apiUrl, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': USER_AGENT },
    signal: options.signal,
  })
  if (!response.ok) {
    throw new FolioError(
      'env_download_failed',
      `无法访问 ${options.repo} 的 Release 列表（HTTP ${response.status}）；可在面板设置里填写镜像前缀后重试`,
      502,
    )
  }
  const releases = (await response.json()) as unknown
  if (!Array.isArray(releases)) {
    throw new FolioError('env_download_failed', 'Release 列表格式不正确', 502)
  }
  for (const entry of releases as readonly GithubReleaseEntry[]) {
    if (entry.draft) continue
    const asset = entry.assets?.find(item => options.assetPattern.test(item.name ?? ''))
    if (asset?.browser_download_url) {
      return {
        url: applyMirrorPrefix(asset.browser_download_url, options.mirrorPrefix ?? ''),
        name: asset.name ?? path.basename(asset.browser_download_url),
        tag: entry.tag_name ?? 'latest',
      }
    }
  }
  throw new FolioError(
    'env_asset_not_found',
    `${options.repo} 的 Release 中没有匹配 ${options.assetPattern} 的资产`,
    404,
  )
}

/**
 * 取仓库最新 Release 的 tag。
 *
 * 先试 API（一次调用换完整资产列表）；匿名配额用尽（403）或网络失败时，
 * 退到 `releases/latest` 的 302 Location —— 这一次跳转不消耗 API 配额。
 */
export async function resolveLatestTag(options: {
  readonly repo: string
  readonly mirrorPrefix?: string
  readonly fetchImpl?: FetchLike
  readonly signal?: AbortSignal
}): Promise<string> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
  const apiUrl = applyMirrorPrefix(
    `https://api.github.com/repos/${options.repo}/releases/latest`,
    options.mirrorPrefix ?? '',
  )
  try {
    const response = await fetchImpl(apiUrl, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': USER_AGENT },
      signal: options.signal,
    })
    if (response.ok) {
      const payload = (await response.json()) as { tag_name?: unknown }
      if (typeof payload.tag_name === 'string' && payload.tag_name) return payload.tag_name
    }
  } catch {
    // 落到下面的重定向探测。
  }

  const pageUrl = applyMirrorPrefix(
    `https://github.com/${options.repo}/releases/latest`,
    options.mirrorPrefix ?? '',
  )
  const redirected = await fetchImpl(pageUrl, {
    headers: { 'user-agent': USER_AGENT },
    redirect: 'manual',
    signal: options.signal,
  })
  const location = redirected.headers.get('location') ?? ''
  const match = /\/tag\/([^/?#]+)/.exec(location)
  if (match?.[1]) return decodeURIComponent(match[1])
  throw new FolioError(
    'env_release_unresolved',
    `无法确定 ${options.repo} 的最新版本（GitHub API 可能已限流，也没拿到 releases/latest 跳转）；可在面板设置里填写镜像前缀后重试`,
    502,
  )
}

/** 直接拼 GitHub 下载地址：资产名固定时连 tag 都不用取。 */
export async function resolveGithubDirectUrl(options: {
  readonly repo: string
  readonly assetName: string | ((tag: string) => string)
  readonly mirrorPrefix?: string
  readonly fetchImpl?: FetchLike
  readonly signal?: AbortSignal
}): Promise<ResolvedAsset> {
  if (typeof options.assetName === 'string') {
    return {
      url: applyMirrorPrefix(
        `https://github.com/${options.repo}/releases/latest/download/${options.assetName}`,
        options.mirrorPrefix ?? '',
      ),
      name: options.assetName,
      tag: 'latest',
    }
  }
  const tag = await resolveLatestTag({
    repo: options.repo,
    mirrorPrefix: options.mirrorPrefix,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  })
  const name = options.assetName(tag)
  return {
    url: applyMirrorPrefix(
      `https://github.com/${options.repo}/releases/download/${tag}/${name}`,
      options.mirrorPrefix ?? '',
    ),
    name,
    tag,
  }
}

/** 流式下载到目标文件；中断时删除半成品，绝不留一个看起来存在的残缺 exe。 */
export async function downloadFile(options: {
  readonly url: string
  readonly destination: string
  readonly fetchImpl?: FetchLike
  readonly signal?: AbortSignal
  readonly onProgress?: (progress: DownloadProgress) => void
}): Promise<{ readonly bytes: number }> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
  let response: Response
  try {
    response = await fetchImpl(options.url, {
      headers: { 'user-agent': USER_AGENT },
      signal: options.signal,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new FolioError(
      'env_download_failed',
      `下载 ${options.url} 失败：${message}；可在面板设置里填写镜像前缀后重试`,
      502,
    )
  }
  if (!response.ok || !response.body) {
    throw new FolioError('env_download_failed', `下载失败 (HTTP ${response.status})`, 502)
  }

  const totalHeader = Number(response.headers.get('content-length') ?? '0')
  const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : null
  await fsp.mkdir(path.dirname(options.destination), { recursive: true })
  const writer = fs.createWriteStream(options.destination)
  let received = 0

  try {
    const reader = response.body.getReader()
    for (;;) {
      if (options.signal?.aborted) {
        throw new FolioError('aborted', '下载已取消', 499)
      }
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      received += value.byteLength
      await new Promise<void>((resolve, reject) => {
        writer.write(Buffer.from(value), error => (error ? reject(error) : resolve()))
      })
      const mb = (received / 1024 / 1024).toFixed(2)
      options.onProgress?.({
        current: received,
        total,
        message: total
          ? `下载中 ${Math.round((received / total) * 100)}% (${mb} MB)`
          : `已下载 ${mb} MB`,
      })
    }
    await new Promise<void>((resolve, reject) => {
      writer.end((error?: Error | null) => (error ? reject(error) : resolve()))
    })
  } catch (error) {
    writer.destroy()
    await fsp.unlink(options.destination).catch(() => {})
    throw error
  }

  if (received === 0) {
    await fsp.unlink(options.destination).catch(() => {})
    throw new FolioError('env_download_failed', '下载得到空文件', 502)
  }
  return { bytes: received }
}

/** 7-Zip 官方的独立解码器：只有 600KB、免安装、支持 LZMA/LZMA2。 */
const SEVEN_ZIPR_URL = 'https://www.7-zip.org/a/7zr.exe'

function fileExists(candidate: string): Promise<boolean> {
  return fsp
    .stat(candidate)
    .then(stat => stat.isFile())
    .catch(() => false)
}

function sevenZipInstallCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  const programFiles = env['ProgramFiles'] || 'C:\\Program Files'
  const programFilesX86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  const localAppData = env['LOCALAPPDATA'] || ''
  const candidates = [
    path.win32.join(programFiles, '7-Zip', '7z.exe'),
    path.win32.join(programFilesX86, '7-Zip', '7z.exe'),
  ]
  if (localAppData) {
    candidates.push(path.win32.join(localAppData, 'Microsoft', 'WinGet', 'Links', '7z.exe'))
  }
  return candidates
}

export interface DecoderOptions {
  /** 解码器托管目录（`7zr.exe` 落在这里）。 */
  readonly decoderDir: string
  readonly fetchImpl?: FetchLike
  readonly signal?: AbortSignal
  readonly onProgress?: (progress: DownloadProgress) => void
  /** 已安装 7-Zip 的候选路径；默认按 Program Files 探测，测试可传空数组。 */
  readonly installedCandidates?: readonly string[]
}

/**
 * 找一个能解 7z 的 7-Zip 可执行文件。
 *
 * 顺序：已安装的 7-Zip → 之前下载过的托管 `7zr.exe` → 现下 `7zr.exe`。
 * 用户的 `tar.exe` 可能没编入 liblzma（`LZMA codec is unsupported`），所以 7z 包
 * 不再指望 bsdtar；`7zr.exe` 是官方独立解码器，免安装、只认 7z 格式，恰好够用。
 */
export async function resolve7zBinary(options: DecoderOptions): Promise<string | null> {
  const installed = options.installedCandidates ?? sevenZipInstallCandidates()
  for (const candidate of installed) {
    if (await fileExists(candidate)) return candidate
  }

  const managed = path.join(options.decoderDir, '7zr.exe')
  if (await fileExists(managed)) return managed

  try {
    options.onProgress?.({ current: 0, total: null, message: '正在准备 7-Zip 解码器…' })
    await downloadFile({
      url: SEVEN_ZIPR_URL,
      destination: managed,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      onProgress: options.onProgress,
    })
    if (await isValidWindowsExecutable(managed)) return managed
    await fsp.rm(managed, { force: true }).catch(() => {})
    return null
  } catch {
    await fsp.rm(managed, { force: true }).catch(() => {})
    return null
  }
}

/**
 * 解压下载包。
 *
 * - `.zip` 交给系统 bsdtar（zip 不需要 LZMA，这条路径最稳）。
 * - `.7z` 优先 7-Zip / 托管的 `7zr.exe`；bsdtar 只作为最后兜底——它是否支持 7z
 *   取决于构建时有没有链入 liblzma，Windows 自带版本并不可靠。
 */
export async function extractArchive(
  archivePath: string,
  targetDir: string,
  options: DecoderOptions,
): Promise<void> {
  await fsp.mkdir(targetDir, { recursive: true })

  if (/\.zip$/i.test(archivePath)) {
    await execFileAsync('tar.exe', ['-xf', archivePath, '-C', targetDir], {
      timeout: 180_000,
      windowsHide: true,
    })
    return
  }

  const sevenZip = await resolve7zBinary(options)
  if (sevenZip) {
    // 7-Zip 要求的输出目录写法是紧贴的 `-o<dir>`；参数以数组传入，空格路径不会被 shell 拆开。
    await execFileAsync(sevenZip, ['x', '-y', `-o${targetDir}`, archivePath], {
      timeout: 180_000,
      windowsHide: true,
    })
    return
  }

  try {
    await execFileAsync('tar.exe', ['-xf', archivePath, '-C', targetDir], {
      timeout: 180_000,
      windowsHide: true,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new FolioError(
      'env_archive_codec_unsupported',
      `无法解压 .7z：系统 tar 不支持 LZMA，且 7-Zip 解码器不可用（${message}）。请安装 7-Zip 后重试，或点「导入」选择本地 magick.exe。`,
      500,
    )
  }
}

/** 在解压目录里按正则找可执行文件，浅层优先。 */
export async function findExecutable(
  root: string,
  pattern: RegExp,
  depth = 0,
): Promise<string | null> {
  if (depth > MAX_SEARCH_DEPTH) return null
  let entries: fs.Dirent[]
  try {
    entries = await fsp.readdir(root, { withFileTypes: true })
  } catch {
    return null
  }
  const files = entries.filter(entry => entry.isFile())
  const hit = files.find(entry => pattern.test(entry.name))
  if (hit) return path.join(root, hit.name)
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const found = await findExecutable(path.join(root, entry.name), pattern, depth + 1)
    if (found) return found
  }
  return null
}

/** 从资产 URL 里拿归档扩展名；拿不到时按 zip 处理。 */
export function archiveExtension(url: string): '.zip' | '.7z' {
  const match = /\.(zip|7z)(?:$|[?#])/i.exec(url)
  return match?.[1]?.toLowerCase() === '7z' ? '.7z' : '.zip'
}

/** 解压结果概览，只在「找不到可执行文件」的错误里出现，帮助定位包内容差异。 */
async function describeTree(root: string, depth = 0): Promise<string> {
  if (depth > 2) return '…'
  let entries: fs.Dirent[]
  try {
    entries = await fsp.readdir(root, { withFileTypes: true })
  } catch {
    return '<目录不可读>'
  }
  const preview = entries.slice(0, 8).map(entry => entry.name)
  const suffix = entries.length > preview.length ? `, …共 ${entries.length} 项` : ''
  const nested = entries.filter(entry => entry.isDirectory())
  const nestedText = nested.length
    ? `；子目录：${(await Promise.all(nested.slice(0, 3).map(entry => describeTree(path.join(root, entry.name), depth + 1)))).join(' | ')}`
    : ''
  return `${preview.join(', ')}${suffix}${nestedText}`
}

async function moveDirectoryContents(sourceDir: string, targetDir: string): Promise<void> {
  await fsp.mkdir(targetDir, { recursive: true })
  const entries = await fsp.readdir(sourceDir, { withFileTypes: true })
  for (const entry of entries) {
    const from = path.join(sourceDir, entry.name)
    const to = path.join(targetDir, entry.name)
    await fsp.rm(to, { recursive: true, force: true }).catch(() => {})
    await fsp.rename(from, to)
  }
}

/**
 * 校验 PE 头（`MZ`），防止把一份 HTML 错误页当作可执行文件落位。
 *
 * 不按平台放宽：托管下载项全是 Windows 可执行文件，即使宿主跑在 Linux/macOS 上
 * （CI、跨平台开发机），一份 22 字节的 HTML 也不该被当作「有效二进制」。
 */
export async function isValidWindowsExecutable(filePath: string): Promise<boolean> {
  try {
    const stat = await fsp.stat(filePath)
    if (!stat.isFile() || stat.size < MIN_EXECUTABLE_BYTES) return false
    const handle = await fsp.open(filePath, 'r')
    try {
      const header = Buffer.allocUnsafe(2)
      const { bytesRead } = await handle.read(header, 0, 2, 0)
      return bytesRead === 2 && header[0] === 0x4d && header[1] === 0x5a
    } finally {
      await handle.close().catch(() => {})
    }
  } catch {
    return false
  }
}

export interface InstallOutcome {
  readonly binaryPath: string
  readonly bytes: number
  readonly sourceUrl: string
}

async function resolveDownloadUrl(
  spec: EnvDownloadSpec,
  options: {
    readonly mirrorPrefix: string
    readonly fetchImpl?: FetchLike
    readonly signal?: AbortSignal
  },
): Promise<string> {
  const source = spec.source
  if (source.kind === 'github-release') {
    const asset = await resolveGithubAsset({
      repo: source.repo,
      assetPattern: source.assetPattern,
      mirrorPrefix: options.mirrorPrefix,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
    })
    return asset.url
  }
  if (source.kind === 'github-direct') {
    const asset = await resolveGithubDirectUrl({
      repo: source.repo,
      assetName: source.assetName,
      mirrorPrefix: options.mirrorPrefix,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
    })
    return asset.url
  }
  return applyMirrorPrefix(source.url, options.mirrorPrefix)
}

/**
 * 把一个下载规格变成落位后的可执行文件。
 *
 * 解压类包会保留整棵树（ImageMagick 便携版依赖同目录 dll），单文件直下则只落 exe。
 */
export async function installFromSpec(options: {
  readonly spec: EnvDownloadSpec
  readonly targetDir: string
  readonly mirrorPrefix: string
  readonly fetchImpl?: FetchLike
  readonly signal?: AbortSignal
  readonly onProgress?: (progress: DownloadProgress) => void
  /** 7-Zip 解码器托管目录；缺省落在系统临时目录下。 */
  readonly decoderDir?: string
}): Promise<InstallOutcome> {
  const { spec } = options
  const resolvedUrl = await resolveDownloadUrl(spec, {
    mirrorPrefix: options.mirrorPrefix,
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  })

  const nonce = crypto.randomUUID().slice(0, 8)
  // 暂存目录必须放在 targetDir **外部**：落位前会整体删掉 targetDir，
  // 若 staging 在它里面，解压结果会连同旧版本一起被删掉。
  const stagingDir = path.join(
    path.dirname(options.targetDir),
    `.staging-${path.basename(options.targetDir)}-${nonce}`,
  )

  try {
    if (spec.source.kind === 'direct-exe' || spec.singleFile) {
      const staged = path.join(stagingDir, spec.exeName)
      const { bytes } = await downloadFile({
        url: resolvedUrl,
        destination: staged,
        fetchImpl: options.fetchImpl,
        signal: options.signal,
        onProgress: options.onProgress,
      })
      if (!(await isValidWindowsExecutable(staged))) {
        throw new FolioError('env_invalid_binary', '下载的文件不是有效的 Windows 可执行程序', 500)
      }
      await fsp.mkdir(options.targetDir, { recursive: true })
      const target = path.join(options.targetDir, spec.exeName)
      await fsp.rm(target, { force: true }).catch(() => {})
      await fsp.rename(staged, target)
      return { binaryPath: target, bytes, sourceUrl: resolvedUrl }
    }

    const archivePath = path.join(stagingDir, `download-${nonce}${archiveExtension(resolvedUrl)}`)
    const { bytes } = await downloadFile({
      url: resolvedUrl,
      destination: archivePath,
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      onProgress: options.onProgress,
    })
    options.onProgress?.({ current: bytes, total: bytes, message: '正在解压下载包…' })

    const unpackDir = path.join(stagingDir, 'unpacked')
    await extractArchive(archivePath, unpackDir, {
      decoderDir: options.decoderDir ?? path.join(os.tmpdir(), 'localfolio-env-decoders'),
      fetchImpl: options.fetchImpl,
      signal: options.signal,
      onProgress: options.onProgress,
    })
    const located = await findExecutable(unpackDir, spec.exePattern)
    if (!located) {
      const tree = await describeTree(unpackDir)
      throw new FolioError(
        'env_archive_invalid',
        `压缩包内未找到匹配 ${spec.exePattern} 的可执行文件（解压内容：${tree}）`,
        500,
      )
    }

    // 顶层只有一个目录时先剥掉它，落位后的路径才稳定（ffmpeg-x.y-essentials_build/ 这类）。
    const rootEntries = await fsp.readdir(unpackDir, { withFileTypes: true })
    const contentRoot =
      rootEntries.length === 1 && rootEntries[0]?.isDirectory()
        ? path.join(unpackDir, rootEntries[0].name)
        : unpackDir

    await fsp.rm(options.targetDir, { recursive: true, force: true }).catch(() => {})
    await fsp.mkdir(options.targetDir, { recursive: true })
    await moveDirectoryContents(contentRoot, options.targetDir)
    const finalPath = await findExecutable(options.targetDir, spec.exePattern)
    if (!finalPath) {
      throw new FolioError('env_archive_invalid', '落位后未找到可执行文件', 500)
    }
    if (!(await isValidWindowsExecutable(finalPath))) {
      throw new FolioError('env_invalid_binary', '落位的文件不是有效的 Windows 可执行程序', 500)
    }
    return { binaryPath: finalPath, bytes, sourceUrl: resolvedUrl }
  } finally {
    await fsp.rm(stagingDir, { recursive: true, force: true }).catch(() => {})
  }
}

/** 手动导入：把一个已存在的 exe 复制进托管目录。 */
export async function importBinary(sourcePath: string, targetDir: string, exeName: string): Promise<string> {
  if (!(await isValidWindowsExecutable(sourcePath))) {
    throw new FolioError('env_invalid_binary', '所选文件不是有效的 Windows 可执行程序', 400)
  }
  await fsp.mkdir(targetDir, { recursive: true })
  const staged = path.join(targetDir, `${exeName}.import.${crypto.randomUUID().slice(0, 8)}`)
  await fsp.copyFile(sourcePath, staged)
  const target = path.join(targetDir, exeName)
  await fsp.rm(target, { force: true }).catch(() => {})
  await fsp.rename(staged, target)
  return target
}
