import { spawn } from 'node:child_process'
import type { Readable } from 'node:stream'
import type { NativeSubprocessOptions, NativeSubprocessResult } from '@folio/base-contract'

export interface DshSubprocessHandle {
  readonly stdout?: Readable
  readonly stderr?: Readable
  readonly done: Promise<{ readonly exitCode: number | null; readonly signal: NodeJS.Signals | null }>
  terminate?(signal?: NodeJS.Signals): void
}

export interface DshSubprocessServiceLike {
  spawn(spec: {
    readonly argv: readonly [string, ...string[]]
    readonly cwd: string
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly graceMs: number
    readonly signal?: AbortSignal
    readonly stdio: {
      readonly stdin: 'ignore'
      readonly stdout: 'pipe'
      readonly stderr: 'pipe'
    }
  }): Promise<DshSubprocessHandle> | DshSubprocessHandle
}

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024

function collectStreamLimited(
  stream: Readable | null | undefined,
  maxBytes: number,
): () => string {
  if (!stream) return () => ''
  const chunks: Buffer[] = []
  let collected = 0
  stream.on('data', (chunk: Buffer | string) => {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
    if (collected >= maxBytes) return
    const remain = maxBytes - collected
    chunks.push(buf.length <= remain ? buf : buf.subarray(0, remain))
    collected += Math.min(buf.length, remain)
  })
  return () => Buffer.concat(chunks).toString('utf8')
}

export async function runManagedSubprocess(
  options: NativeSubprocessOptions,
  dshSubprocess?: DshSubprocessServiceLike | null,
): Promise<NativeSubprocessResult> {
  const args = [...(options.args ?? [])]
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES

  const controller = new AbortController()
  let timedOut = false
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true
          controller.abort(new Error(`Subprocess timed out after ${timeoutMs}ms`))
        }, timeoutMs)
      : null

  const onExternalAbort = (): void => {
    controller.abort(options.signal?.reason)
  }
  options.signal?.addEventListener('abort', onExternalAbort, { once: true })

  try {
    if (dshSubprocess?.spawn) {
      const handle = await dshSubprocess.spawn({
        argv: [options.command, ...args],
        cwd: options.cwd ?? process.cwd(),
        env: options.env,
        graceMs: 3_000,
        signal: controller.signal,
        stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
      })
      const readOut = collectStreamLimited(handle.stdout, maxOutputBytes)
      const readErr = collectStreamLimited(handle.stderr, maxOutputBytes)
      const outcome = await handle.done.catch(err => {
        if (timedOut) return { exitCode: null, signal: null }
        throw err
      })
      return {
        code: outcome.exitCode,
        stdout: readOut(),
        stderr: readErr(),
        timedOut,
        backend: 'dsh-subprocess',
      }
    }

    return await new Promise<NativeSubprocessResult>((resolve, reject) => {
      const child = spawn(options.command, args, {
        cwd: options.cwd,
        env: options.env as NodeJS.ProcessEnv | undefined,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: options.windowsHide ?? true,
        signal: controller.signal,
      })
      const readOut = collectStreamLimited(child.stdout, maxOutputBytes)
      const readErr = collectStreamLimited(child.stderr, maxOutputBytes)
      child.on('error', err => {
        if (timedOut) {
          resolve({
            code: null,
            stdout: readOut(),
            stderr: readErr(),
            timedOut: true,
            backend: 'node-spawn',
          })
          return
        }
        reject(err)
      })
      child.on('close', code => {
        resolve({
          code,
          stdout: readOut(),
          stderr: readErr(),
          timedOut,
          backend: 'node-spawn',
        })
      })
    })
  } finally {
    if (timer) clearTimeout(timer)
    options.signal?.removeEventListener('abort', onExternalAbort)
  }
}
