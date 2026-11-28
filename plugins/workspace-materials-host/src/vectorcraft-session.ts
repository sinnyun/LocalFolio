import { execFile, spawn } from 'node:child_process'
import fsp from 'node:fs/promises'
import net from 'node:net'
import { promisify } from 'node:util'
import { FolioError } from '@folio/base-contract'
import { normalizeLocalPath } from './dialogs.js'
import {
  DEFAULT_CONTROL_PORT,
  type MaterialsSettings,
  type VectorCraftStatus,
} from './types.js'

const execFileAsync = promisify(execFile)

const DEFAULT_CLI_CANDIDATES = [
  'C:\\Program Files\\VectorCraft\\vectorcraft-cli.exe',
  'C:\\Program Files (x86)\\VectorCraft\\vectorcraft-cli.exe',
]

const DEFAULT_APP_CANDIDATES = [
  'C:\\Program Files\\VectorCraft\\vectorcraft.exe',
  'C:\\Program Files (x86)\\VectorCraft\\vectorcraft.exe',
]

export interface LiveDocumentSummary {
  readonly index: number
  readonly path: string | null
  readonly title: string
  readonly dirty: boolean
  readonly active: boolean
}

export interface LiveProbeResult {
  readonly connected: boolean
  readonly documents: readonly LiveDocumentSummary[]
  readonly activePath: string | null
}

/** 连接、会话探测与命令执行面（CLI 进程 + TCP 控制通道）。 */
export interface VectorCraftSession {
  getStatus(): Promise<VectorCraftStatus>
  probeLiveControl(): Promise<LiveProbeResult>
  readLiveDocumentJson(filePath: string): Promise<Record<string, unknown> | null>
  openInGui(
    filePath: string,
    artboardIndex?: number,
  ): Promise<{ readonly usedExistingControl: boolean }>
}

async function resolveExecutable(
  explicitPath: string,
  envVarName: string,
  candidates: readonly string[],
  commandName: string,
): Promise<string | null> {
  const ordered = [
    explicitPath.trim(),
    (process.env[envVarName] ?? '').trim(),
    ...candidates,
  ].filter(Boolean)

  for (const candidate of ordered) {
    try {
      await fsp.access(candidate)
      return normalizeLocalPath(candidate)
    } catch {
      // continue
    }
  }

  try {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which'
    const { stdout } = await execFileAsync(finder, [commandName], {
      timeout: 3000,
      windowsHide: true,
    })
    const first = stdout
      .split(/\r?\n/)
      .map(s => s.trim())
      .find(Boolean)
    if (first) return normalizeLocalPath(first)
  } catch {
    // not in PATH
  }

  return null
}

function sendTcpControlRequest(
  port: number,
  requests: readonly { readonly method: string; readonly params: Record<string, unknown> }[],
  timeoutMs = 15_000,
): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port })
    let settled = false
    let buffer = ''
    const results = new Array<unknown>(requests.length)
    let receivedCount = 0

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      socket.destroy()
      reject(new Error(`VectorCraft TCP 控制通道超时 (127.0.0.1:${port})`))
    }, timeoutMs)

    const finish = (err?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      if (err) reject(err)
      else resolve(results)
    }

    socket.setEncoding('utf8')
    socket.on('error', err => finish(err))
    socket.on('connect', () => {
      for (let i = 0; i < requests.length; i++) {
        const req = requests[i]!
        socket.write(
          `${JSON.stringify({ id: i + 1, method: req.method, params: req.params })}\n`,
        )
      }
    })
    socket.on('data', chunk => {
      buffer += chunk
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        try {
          const msg = JSON.parse(line) as {
            id?: number
            ok?: boolean
            result?: unknown
            error?: { message?: string } | string
          }
          const idx = typeof msg.id === 'number' ? msg.id - 1 : receivedCount
          if (msg.ok === false) {
            const errMsg =
              typeof msg.error === 'string'
                ? msg.error
                : msg.error?.message ?? 'VectorCraft 控制命令执行失败'
            finish(new Error(errMsg))
            return
          }
          results[idx] = msg.result
          receivedCount += 1
          if (receivedCount >= requests.length) {
            finish()
            return
          }
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)))
          return
        }
      }
    })
  })
}

export async function runTcpEngineCommand(
  port: number,
  command: string,
  params: Record<string, unknown> = {},
): Promise<unknown> {
  const [res] = await sendTcpControlRequest(port, [
    { method: 'engine.execute', params: { command, params } },
  ])
  return res
}

export function sameFilePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  return normalizeLocalPath(a).toLowerCase() === normalizeLocalPath(b).toLowerCase()
}

export async function requireCliPath(
  getSettings: () => Promise<MaterialsSettings>,
): Promise<string> {
  const settings = await getSettings()
  const cliPath = await resolveExecutable(
    settings.cliPath,
    'VECTORCRAFT_CLI_PATH',
    DEFAULT_CLI_CANDIDATES,
    'vectorcraft-cli',
  )
  if (!cliPath) {
    throw new FolioError(
      'vectorcraft_cli_not_found',
      '未找到 vectorcraft-cli.exe，请在设置中配置正确的本地路径。',
      404,
    )
  }
  return cliPath
}

export async function runCliCommand(
  cliPath: string,
  args: readonly string[],
  stdinPayload?: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cliPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new FolioError('vectorcraft_timeout', 'VectorCraft CLI 执行超时', 504))
    }, 60_000)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      stdout += chunk
    })
    child.stderr.on('data', chunk => {
      stderr += chunk
    })
    child.on('error', err => {
      clearTimeout(timer)
      reject(new FolioError('vectorcraft_exec_failed', `调用 VectorCraft CLI 失败: ${err.message}`, 500))
    })
    child.on('close', code => {
      clearTimeout(timer)
      if (code !== 0) {
        reject(
          new FolioError(
            'vectorcraft_cli_error',
            stderr.trim() || stdout.trim() || `VectorCraft CLI 退出码 ${code}`,
            500,
          ),
        )
        return
      }
      resolve(stdout)
    })
    if (stdinPayload !== undefined) {
      child.stdin.end(stdinPayload, 'utf8')
    } else {
      child.stdin.end()
    }
  })
}

async function probeLiveControlAt(
  getSettings: () => Promise<MaterialsSettings>,
): Promise<LiveProbeResult> {
  const settings = await getSettings()
  const port = settings.controlPort || DEFAULT_CONTROL_PORT
  try {
    const [uiResult] = await sendTcpControlRequest(
      port,
      [{ method: 'ui.inspect', params: {} }],
      1200,
    )
    const uiObj = (uiResult ?? {}) as {
      readonly documents?: readonly {
        readonly index?: number
        readonly path?: string | null
        readonly title?: string
        readonly dirty?: boolean
        readonly active?: boolean
      }[]
    }
    const docs: LiveDocumentSummary[] = Array.isArray(uiObj.documents)
      ? uiObj.documents.map((d, idx) => ({
          index: typeof d.index === 'number' ? d.index : idx,
          path: d.path ? normalizeLocalPath(d.path) : null,
          title: String(d.title ?? ''),
          dirty: Boolean(d.dirty),
          active: Boolean(d.active),
        }))
      : []
    const activeDoc = docs.find(d => d.active) ?? docs[0] ?? null
    return {
      connected: true,
      documents: docs,
      activePath: activeDoc?.path ?? null,
    }
  } catch {
    return {
      connected: false,
      documents: [],
      activePath: null,
    }
  }
}

export function createVectorCraftSession(
  getSettings: () => Promise<MaterialsSettings>,
): VectorCraftSession {
  let cachedVersion: { cliPath: string; version: string | null } | null = null

  const probeLiveControl = () => probeLiveControlAt(getSettings)

  async function getStatus(): Promise<VectorCraftStatus> {
    const settings = await getSettings()
    const [cliPath, appPath, live] = await Promise.all([
      resolveExecutable(
        settings.cliPath,
        'VECTORCRAFT_CLI_PATH',
        DEFAULT_CLI_CANDIDATES,
        'vectorcraft-cli',
      ),
      resolveExecutable(
        settings.appPath,
        'VECTORCRAFT_APP_PATH',
        DEFAULT_APP_CANDIDATES,
        'vectorcraft',
      ),
      probeLiveControl(),
    ])

    let cliVersion: string | null = null
    if (cliPath) {
      if (cachedVersion && cachedVersion.cliPath === cliPath) {
        cliVersion = cachedVersion.version
      } else {
        try {
          const { stdout } = await execFileAsync(cliPath, ['--version'], {
            timeout: 3000,
            windowsHide: true,
          })
          cliVersion = stdout.trim() || null
          cachedVersion = { cliPath, version: cliVersion }
        } catch {
          cliVersion = null
        }
      }
    }

    return {
      cliPath,
      cliFound: Boolean(cliPath),
      cliVersion,
      appPath,
      appFound: Boolean(appPath),
      controlPort: settings.controlPort || DEFAULT_CONTROL_PORT,
      liveConnected: live.connected,
      liveActiveDocumentPath: live.activePath,
      liveOpenDocuments: live.documents.map(d => ({
        index: d.index,
        path: d.path,
        title: d.title,
        dirty: d.dirty,
      })),
      settings,
    }
  }

  async function readLiveDocumentJson(filePath: string): Promise<Record<string, unknown> | null> {
    const settings = await getSettings()
    const port = settings.controlPort || DEFAULT_CONTROL_PORT
    const live = await probeLiveControl()
    if (!live.connected) return null
    const match = live.documents.find(d => sameFilePath(d.path, filePath))
    if (!match) return null

    try {
      if (!match.active) {
        await runTcpEngineCommand(port, 'document.activate', { index: match.index })
      }
      const res = await runTcpEngineCommand(port, 'document.json', {})
      if (res && typeof res === 'object') {
        return res as Record<string, unknown>
      }
      return null
    } catch {
      return null
    }
  }

  async function openInGui(
    rawFilePath: string,
    artboardIndex?: number,
  ): Promise<{ readonly usedExistingControl: boolean }> {
    const targetPath = normalizeLocalPath(rawFilePath)
    if (!targetPath) {
      throw new FolioError('invalid_path', '文件路径不能为空', 400)
    }
    try {
      await fsp.access(targetPath)
    } catch {
      throw new FolioError('not_found', `文件不存在: ${targetPath}`, 404)
    }

    const settings = await getSettings()
    const port = settings.controlPort || DEFAULT_CONTROL_PORT
    const live = await probeLiveControl()

    if (live.connected) {
      const existing = live.documents.find(d => sameFilePath(d.path, targetPath))
      if (existing) {
        if (!existing.active) {
          await runTcpEngineCommand(port, 'document.activate', { index: existing.index })
        }
      } else {
        await runTcpEngineCommand(port, 'document.open', { path: targetPath })
      }
      if (typeof artboardIndex === 'number' && artboardIndex >= 0) {
        await runTcpEngineCommand(port, 'view.goToArtboard', { index: artboardIndex }).catch(() => {})
      }
      return { usedExistingControl: true }
    }

    const appPath = await resolveExecutable(
      settings.appPath,
      'VECTORCRAFT_APP_PATH',
      DEFAULT_APP_CANDIDATES,
      'vectorcraft',
    )
    if (!appPath) {
      throw new FolioError(
        'vectorcraft_app_not_found',
        '未找到 vectorcraft.exe，请在设置中配置正确的本地程序路径。',
        404,
      )
    }

    await new Promise<void>((resolve, reject) => {
      const child = spawn(appPath, ['--control', String(port), targetPath], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      })
      const onError = (err: Error) => {
        reject(new FolioError('vectorcraft_launch_failed', `启动 VectorCraft 失败: ${err.message}`, 500))
      }
      child.once('error', onError)
      child.once('spawn', () => {
        child.off('error', onError)
        child.unref()
        resolve()
      })
    })

    if (typeof artboardIndex === 'number' && artboardIndex >= 0) {
      // Best-effort wait briefly for TCP control server to come online and focus artboard.
      const deadline = Date.now() + 4000
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 400))
        const probe = await probeLiveControl()
        if (probe.connected && probe.documents.some(d => sameFilePath(d.path, targetPath))) {
          await runTcpEngineCommand(port, 'view.goToArtboard', { index: artboardIndex }).catch(() => {})
          break
        }
      }
    }

    return { usedExistingControl: false }
  }

  return {
    getStatus,
    probeLiveControl,
    readLiveDocumentJson,
    openInGui,
  }
}
