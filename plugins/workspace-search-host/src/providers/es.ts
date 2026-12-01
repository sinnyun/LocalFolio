import { execFile } from 'node:child_process'
import type { SearchKind } from '@folio/base-contract'
import type { RawSearchHit } from './types.js'

/**
 * `es.exe` 通道。
 *
 * 只依赖 ES 1.1.1+ 的官方开关：`-json` 输出、`-filename` 给完整路径（目录带尾部反斜杠，
 * 因此无需额外一次 stat 就能判定类型）、`-date-format 1` 给 ISO-8601。
 * 每次查询是一个独立进程，单次约 130–175ms，调用方必须自己做防抖与取消。
 */

export interface EsQuery {
  readonly query: string
  readonly limit: number
  readonly kind: SearchKind
  readonly scopePath?: string
}

export interface EsRunResult {
  readonly stdout: string
  readonly stderr: string
  readonly code: number
}

export type EsRunner = (
  esPath: string,
  args: readonly string[],
  options: { readonly timeoutMs: number; readonly signal?: AbortSignal },
) => Promise<EsRunResult>

/** 生产实现：不经过 shell，参数以数组传入，避免查询词被解释成开关或命令。 */
export const runEsProcess: EsRunner = (esPath, args, options) =>
  new Promise<EsRunResult>((resolve, reject) => {
    execFile(
      esPath,
      [...args],
      {
        timeout: options.timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8',
        ...(options.signal ? { signal: options.signal } : {}),
      },
      (error, stdout, stderr) => {
        // 进程根本没起来（ENOENT / EACCES）时 code 是字符串，这属于「通道不可用」。
        const code: unknown = (error as NodeJS.ErrnoException | null)?.code
        if (error && typeof code === 'string') {
          reject(error)
          return
        }
        resolve({
          stdout: typeof stdout === 'string' ? stdout : '',
          stderr: typeof stderr === 'string' ? stderr : '',
          code: typeof code === 'number' ? code : 0,
        })
      },
    )
  })

export function buildEsArgs(input: EsQuery): string[] {
  const args = [
    '-json',
    '-n',
    String(input.limit),
    '-filename',
    '-size',
    '-date-modified',
    '-date-format',
    '1',
    '-timeout',
    '2000',
  ]
  if (input.kind === 'files') args.push('/a-d')
  else if (input.kind === 'folders') args.push('/ad')
  if (input.scopePath) args.push('-path', input.scopePath)
  // 查询词必须最后给，否则会被当成开关之后的空查询。
  args.push(input.query)
  return args
}

function toIsoMs(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

/**
 * 解析 `-json` 输出。
 *
 * ES 会把数组逐项换行打印（`[{...},\n{...}]`），因此不能按行解析；
 * 这里取首个 `[` 到末个 `]` 之间做整体 JSON.parse。空结果时输出为空串。
 */
export function parseEsJson(stdout: string): RawSearchHit[] {
  const start = stdout.indexOf('[')
  const end = stdout.lastIndexOf(']')
  if (start < 0 || end <= start) return []

  let rows: unknown
  try {
    rows = JSON.parse(stdout.slice(start, end + 1))
  } catch {
    return []
  }
  if (!Array.isArray(rows)) return []

  const hits: RawSearchHit[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const record = row as Record<string, unknown>
    const raw = typeof record.filename === 'string' ? record.filename : ''
    if (!raw) continue

    // 目录在 `-filename` 列里带尾部反斜杠；根目录（`C:\`）去掉后仍保留盘符。
    const isDirectory = /\\+$/.test(raw)
    const fullPath = isDirectory
      ? raw.replace(/\\+$/, '') || raw
      : raw
    const cut = fullPath.lastIndexOf('\\')
    const name = cut >= 0 ? fullPath.slice(cut + 1) : fullPath
    if (!name) continue

    hits.push({
      path: fullPath,
      name,
      isDirectory,
      sizeBytes: typeof record.size === 'number' ? record.size : null,
      modifiedAt: toIsoMs(record.date_modified),
    })
  }
  return hits
}

export async function runEsQuery(
  esPath: string,
  input: EsQuery,
  runner: EsRunner,
  options: { readonly timeoutMs?: number; readonly signal?: AbortSignal } = {},
): Promise<RawSearchHit[]> {
  const result = await runner(esPath, buildEsArgs(input), {
    timeoutMs: options.timeoutMs ?? 8000,
    ...(options.signal ? { signal: options.signal } : {}),
  })
  return parseEsJson(result.stdout)
}

/** 探测通道：跑一次 `-version`（不触碰索引），顺带拿到版本号。 */
export async function probeEs(
  esPath: string,
  runner: EsRunner,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const result = await runner(esPath, ['-version'], {
      timeoutMs: 4000,
      ...(signal ? { signal } : {}),
    })
    const version = result.stdout.trim()
    return version && /^\d+\.\d+/.test(version) ? version : null
  } catch {
    return null
  }
}
