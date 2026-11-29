import { execFile } from 'node:child_process'
import fsp from 'node:fs/promises'
import { meetsMinimumEnvVersion } from '@folio/base-contract'
import type { BinaryProbe, CommandResult } from './types.js'

export function isBareCommand(command: string): boolean {
  return !command.includes('\\') && !command.includes('/')
}

export async function isFilePath(candidate: string): Promise<boolean> {
  try {
    const stat = await fsp.stat(candidate)
    return stat.isFile()
  } catch {
    return false
  }
}

/**
 * 跑一次短命令并合并输出。
 *
 * 版本探测天然会「成功退出但把版本印在 stderr」，所以非零退出也把 stdout/stderr 带回来，
 * 只有进程根本没起来（error.code 是字符串）才标记 `code: null`。
 */
export function runCommand(
  command: string,
  args: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<CommandResult> {
  return new Promise<CommandResult>(resolve => {
    execFile(
      command,
      [...args],
      {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        encoding: 'utf8',
        ...(signal ? { signal } : {}),
      },
      (error, stdout, stderr) => {
        const rawCode: unknown = (error as NodeJS.ErrnoException | null)?.code
        // 成功时 `error` 为 null，此时退出码就是 0；只有进程根本没起来，
        // `code` 才是 ENOENT 这类字符串，统一映射成 null。
        resolve({
          stdout: typeof stdout === 'string' ? stdout : '',
          stderr: typeof stderr === 'string' ? stderr : '',
          code: error === null ? 0 : typeof rawCode === 'number' ? rawCode : null,
        })
      },
    )
  })
}

export interface VersionProbeSpec {
  readonly command: string
  readonly versionArgs: readonly string[]
  readonly parseVersion: (raw: string) => string | null
  readonly timeoutMs: number
  readonly signal?: AbortSignal
}

/** 跑版本命令；命令起不来返回 null，起来了但解析不出版本返回 `'installed'`。 */
export async function probeVersion(
  binaryPath: string,
  spec: VersionProbeSpec,
): Promise<string | null> {
  const result = await runCommand(binaryPath, spec.versionArgs, spec.timeoutMs, spec.signal)
  if (result.code === null) return null
  const combined = `${result.stdout}\n${result.stderr}`
  return spec.parseVersion(combined) ?? 'installed'
}

/**
 * 按「配置路径 → 托管目录 → PATH → 常见安装位置」的顺序找一个可执行文件。
 *
 * `versionArgs` 为空表示只判断文件是否就位，绝不启动它：Eagle、QuickLook 这类 GUI
 * 程序没有可靠的版本命令，跑起来等于把应用拉起来，探测不能有这种副作用。
 */
export async function probeBinary(options: {
  readonly configuredPath?: string | null
  readonly managedCandidates?: readonly string[]
  readonly commonCandidates: readonly string[]
  readonly command: string
  readonly versionArgs: readonly string[]
  readonly parseVersion: (raw: string) => string | null
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  /**
   * 最低可用版本。托管副本低于它时继续找系统安装：面板早期下载的旧副本会写在
   * 依赖插件的配置里，若不继续找，系统里更新的版本会被旧副本挡住。
   */
  readonly minimumVersion?: string | null
}): Promise<BinaryProbe> {
  const spec: VersionProbeSpec = {
    command: options.command,
    versionArgs: options.versionArgs,
    parseVersion: options.parseVersion,
    timeoutMs: options.timeoutMs,
    signal: options.signal,
  }
  const existsOnly = options.versionArgs.length === 0
  const minimum = options.minimumVersion ?? null
  const satisfies = (version: string | null): boolean =>
    minimum === null || existsOnly ? true : meetsMinimumEnvVersion(version, minimum)

  const checkCandidate = async (
    candidate: string,
    source: 'configured' | 'managed' | 'system',
    label: string,
  ): Promise<BinaryProbe | null> => {
    if (existsOnly) {
      if (!(await isFilePath(candidate))) return null
      return {
        installed: true,
        version: null,
        binaryPath: candidate,
        source,
        detail: `${label}：${candidate}`,
      }
    }
    const version = await probeVersion(candidate, spec)
    if (!version) return null
    return {
      installed: true,
      version,
      binaryPath: candidate,
      source,
      detail: `${label}：${candidate}`,
    }
  }

  // 显式配置永远优先，哪怕版本低：那是用户自己的选择。
  const configured = options.configuredPath?.trim()
  if (configured) {
    const hit = await checkCandidate(configured, 'configured', '使用手动配置的路径')
    if (hit) return hit
  }

  const managedHits: BinaryProbe[] = []
  for (const candidate of options.managedCandidates ?? []) {
    const hit = await checkCandidate(candidate, 'managed', '使用环境面板托管的副本')
    if (hit) managedHits.push(hit)
  }
  const managedOk = managedHits.find(hit => satisfies(hit.version))
  if (managedOk) return managedOk

  const otherHits: BinaryProbe[] = []

  if (existsOnly) {
    const resolved = await resolveOnPath(options.command)
    if (resolved && (await isFilePath(resolved))) {
      otherHits.push({
        installed: true,
        version: null,
        binaryPath: resolved,
        source: 'system',
        detail: `来自 PATH：${resolved}`,
      })
    }
  } else {
    const pathVersion = await probeVersion(options.command, spec)
    if (pathVersion) {
      const resolved = await resolveOnPath(options.command)
      otherHits.push({
        installed: true,
        version: pathVersion,
        binaryPath: resolved ?? options.command,
        source: 'system',
        detail: resolved ? `来自 PATH：${resolved}` : `来自 PATH：${options.command}`,
      })
    }
  }

  for (const candidate of options.commonCandidates) {
    const hit = await checkCandidate(candidate, 'system', '来自常见安装位置')
    if (hit) otherHits.push(hit)
  }

  const otherOk = otherHits.find(hit => satisfies(hit.version))
  if (otherOk) return otherOk

  // 都达不到最低版本：仍然报告最靠前的命中，由上层标成「版本过低」并给出升级入口。
  const fallback = otherHits[0] ?? managedHits[0]
  if (fallback) return fallback

  return {
    installed: false,
    version: null,
    binaryPath: null,
    source: 'missing',
    detail: `未找到 ${options.command}（已查 PATH、常见安装位置与其它盘）`,
  }
}

/** 用 `where` 解析裸命令的真实路径，仅用于展示，失败不影响结论。 */
export async function resolveOnPath(
  command: string,
  timeoutMs = 2_000,
): Promise<string | null> {
  if (!isBareCommand(command)) return command
  const result = await runCommand(
    process.platform === 'win32' ? 'where.exe' : 'which',
    [command],
    timeoutMs,
  )
  if (result.code !== 0) return null
  const first = result.stdout
    .split(/\r?\n/)
    .map(line => line.trim())
    .find(line => line.length > 0)
  return first ?? null
}

/** 从输出里抓第一个版本号，作为没有专用解析器时的兜底。 */
export function firstVersionNumber(raw: string): string | null {
  const match = /(\d+\.\d+(?:\.\d+){0,2}(?:[a-z]\d*)?)/i.exec(raw)
  return match?.[1] ?? null
}
