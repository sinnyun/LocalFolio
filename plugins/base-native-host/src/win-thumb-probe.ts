import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  normalizeMediaExtension,
  type NativeThumbProviderProbe,
  type NativeThumbProviderSource,
} from '@folio/base-contract'

const execFileAsync = promisify(execFile)

/** `IThumbnailProvider` 的固定 CLSID：Windows Shell 缩略图处理器都注册在这个子键下。 */
const THUMB_PROVIDER_GUID = '{8895b1c6-b41f-4c1c-a562-0d564250836f}'

const PROBE_TIMEOUT_MS = 8_000
/** 结论缓存时长。装/卸软件后由 `invalidate()` 立即失效，所以可以放心缓存久一点。 */
const DEFAULT_CACHE_TTL_MS = 10 * 60_000
/** `unknown`（探测失败）只短暂缓存，避免 PowerShell 坏掉时每个请求都重启一次进程。 */
const UNKNOWN_CACHE_TTL_MS = 60_000
/** 把同一批请求合并到一次进程调用里：一个目录的首屏通常有十几二十个新扩展名。 */
const DEFAULT_BATCH_WINDOW_MS = 20

/**
 * 探测一次的结果：`registered` / `absent` 是确定结论，缺席（runner 没返回）按 `unknown` 处理。
 */
export type ThumbProbeFact = {
  readonly status: 'registered' | 'absent'
  readonly source?: NativeThumbProviderSource
}

export type ThumbProbeRunner = (
  exts: readonly string[],
) => Promise<Readonly<Record<string, ThumbProbeFact>>>

export interface WindowsThumbProviderProbe {
  probe(ext: string): Promise<NativeThumbProviderProbe>
  invalidate(): void
  dispose(): void
}

export interface CreateThumbProviderProbeOptions {
  /** 注入探测实现；缺省为 Windows 注册表探测，测试用它替换掉真实进程。 */
  readonly runner?: ThumbProbeRunner
  readonly cacheTtlMs?: number
  readonly batchWindowMs?: number
  readonly now?: () => number
}

/**
 * PowerShell 侧只做三处注册表查找，结果用 JSON 数组回传：
 * `.ext\ShellEx\{GUID}` → 默认 ProgID 的 `ShellEx\{GUID}` → `SystemFileAssociations\.ext\ShellEx\{GUID}`。
 * 用 `Registry.ClassesRoot` 合并视图（含每用户注册），并且全部走 .NET API，
 * 不解析 `reg.exe` 的本地化输出。扩展名通过环境变量传入，避免命令行转义问题。
 */
const PS_PROBE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$guid = '${THUMB_PROVIDER_GUID}'
$hkcr = [Microsoft.Win32.Registry]::ClassesRoot

function Get-ThumbProviderValue([string]$baseKey, [string]$subKey) {
  $path = if ($subKey) { "$subKey\ShellEx\$guid" } else { "ShellEx\$guid" }
  $key = $hkcr.OpenSubKey($path)
  if ($null -eq $key) { return $null }
  try { return $key.GetValue('') } finally { $key.Close() }
}

$exts = ($env:LF_THUMB_PROBE_EXTS -split '\|') | Where-Object { $_ -ne '' }
$rows = @()
foreach ($ext in $exts) {
  $status = 'absent'
  $source = $null

  if (Get-ThumbProviderValue $hkcr $ext) {
    $status = 'registered'
    $source = 'extension'
  }
  if ($status -eq 'absent') {
    $extKey = $hkcr.OpenSubKey($ext)
    if ($null -ne $extKey) {
      try { $progId = $extKey.GetValue('') } finally { $extKey.Close() }
      if ($progId -and (Get-ThumbProviderValue $hkcr $progId)) {
        $status = 'registered'
        $source = 'progid'
      }
    }
  }
  if ($status -eq 'absent') {
    $sfaKey = "SystemFileAssociations\$ext"
    $key = $hkcr.OpenSubKey("$sfaKey\ShellEx\$guid")
    if ($null -ne $key) {
      try { $value = $key.GetValue('') } finally { $key.Close() }
      if ($value) {
        $status = 'registered'
        $source = 'system-file-associations'
      }
    }
  }

  $rows += [pscustomobject]@{ ext = $ext; status = $status; source = $source }
}
ConvertTo-Json -InputObject @($rows) -Compress
`

function parseProbeOutput(stdout: string): Record<string, ThumbProbeFact> {
  const start = stdout.indexOf('[')
  const end = stdout.lastIndexOf(']')
  if (start < 0 || end <= start) return {}
  let rows: unknown
  try {
    rows = JSON.parse(stdout.slice(start, end + 1))
  } catch {
    return {}
  }
  if (!Array.isArray(rows)) return {}
  const out: Record<string, ThumbProbeFact> = {}
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue
    const record = row as { ext?: unknown; status?: unknown; source?: unknown }
    const ext = typeof record.ext === 'string' ? normalizeMediaExtension(record.ext) : ''
    if (!ext) continue
    if (record.status !== 'registered' && record.status !== 'absent') continue
    const source =
      record.source === 'extension' ||
      record.source === 'progid' ||
      record.source === 'system-file-associations'
        ? record.source
        : undefined
    out[ext] = { status: record.status, ...(source ? { source } : {}) }
  }
  return out
}

async function runWindowsRegistryProbe(
  exts: readonly string[],
): Promise<Record<string, ThumbProbeFact>> {
  if (exts.length === 0) return {}
  const encoded = Buffer.from(PS_PROBE_SCRIPT, 'utf16le').toString('base64')
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    {
      timeout: PROBE_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, LF_THUMB_PROBE_EXTS: exts.join('|') },
    },
  )
  return parseProbeOutput(stdout)
}

interface CacheEntry {
  readonly result: NativeThumbProviderProbe
  readonly at: number
}

/**
 * 「这台机器能不能给这个扩展名出缩略图」的唯一判据：问系统，缓存答案。
 *
 * 取代此前硬编码的 `windowsThumb` 扩展名清单——那份清单既不知道 CorelDRAW 装了没有，
 * 也解释不了「同一份 `.cdr` 在项目库有图、文件浏览器没图」。
 */
export function createWindowsThumbProviderProbe(
  options: CreateThumbProviderProbeOptions = {},
): WindowsThumbProviderProbe {
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
  const batchWindowMs = options.batchWindowMs ?? DEFAULT_BATCH_WINDOW_MS
  const now = options.now ?? (() => Date.now())
  const runner: ThumbProbeRunner | null =
    options.runner ?? (process.platform === 'win32' ? runWindowsRegistryProbe : null)

  const cache = new Map<string, CacheEntry>()
  const pending = new Map<string, Array<(result: NativeThumbProviderProbe) => void>>()
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  const ttlFor = (status: NativeThumbProviderProbe['status']): number =>
    status === 'unknown' ? Math.min(cacheTtlMs, UNKNOWN_CACHE_TTL_MS) : cacheTtlMs

  const flush = async (): Promise<void> => {
    const batch = [...pending.keys()]
    const waiters = new Map(pending)
    pending.clear()
    if (batch.length === 0) return

    let facts: Record<string, ThumbProbeFact> = {}
    if (runner) {
      try {
        facts = { ...(await runner(batch)) }
      } catch {
        facts = {}
      }
    }

    const at = now()
    for (const ext of batch) {
      const fact = facts[ext]
      const result: NativeThumbProviderProbe = fact
        ? { ext, status: fact.status, ...(fact.source ? { source: fact.source } : {}) }
        : { ext, status: 'unknown' }
      if (fact) cache.set(ext, { result, at })
      for (const resolve of waiters.get(ext) ?? []) resolve(result)
    }
  }

  const scheduleFlush = (): void => {
    if (flushTimer || disposed) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      void flush()
    }, batchWindowMs)
    flushTimer.unref?.()
  }

  return {
    probe(ext: string): Promise<NativeThumbProviderProbe> {
      const normalized = normalizeMediaExtension(ext)
      if (!normalized) return Promise.resolve({ ext: '', status: 'unknown' })
      if (disposed) return Promise.resolve({ ext: normalized, status: 'unknown' })

      const cached = cache.get(normalized)
      if (cached && now() - cached.at < ttlFor(cached.result.status)) {
        return Promise.resolve(cached.result)
      }
      if (!runner) return Promise.resolve({ ext: normalized, status: 'unknown' })

      return new Promise<NativeThumbProviderProbe>(resolve => {
        const list = pending.get(normalized)
        if (list) list.push(resolve)
        else pending.set(normalized, [resolve])
        scheduleFlush()
      })
    },
    invalidate(): void {
      cache.clear()
    },
    dispose(): void {
      disposed = true
      if (flushTimer) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      cache.clear()
      pending.clear()
    },
  }
}
