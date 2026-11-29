import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import type { NativePreviewResult } from '@folio/base-contract'
import { resolveExistingPath } from './win-shell.js'

/** Windows 命名管道根目录。 */
export const QUICKLOOK_PIPE_ROOT = '\\\\.\\pipe\\'
/** QL-Win 的管道名前缀，完整形态是 `QuickLook.App.Pipe.<用户 SID>`。 */
export const QUICKLOOK_PIPE_PREFIX = 'QuickLook.App.Pipe.'

/**
 * QL-Win 的管道消息（见 PipeServerManager.PipeMessages）。用 `Invoke` 而不是
 * `Toggle`：`TogglePreview` 在「同一文件已经预览」时会关闭窗口，而
 * `InvokePreview` 对同一路径直接返回，正好是「点击查看」需要的幂等语义。
 */
export const QUICKLOOK_INVOKE = 'QuickLook.App.PipeMessages.Invoke'

/** 启动后等待 QuickLook 注册管道的最长时间。 */
const PIPE_READY_TIMEOUT_MS = 4000
const PIPE_READY_INTERVAL_MS = 120
const PIPE_SEND_TIMEOUT_MS = 800

/**
 * 拼出 QL-Win 的管道消息行：`<message>|<path>|<options>`。
 * 第三段为空也要保留分隔符，与 PipeServerManager.PostMessage 的格式一致。
 */
export function buildQuickLookMessage(message: string, filePath: string): string {
  return `${message}|${filePath}|`
}

/** 系统原生预览的最小抽象，便于在单测里替换掉真实进程与管道。 */
export interface QuickLookTransport {
  /** 列出当前存在的命名管道名（不含 `\\.\pipe\` 前缀）。 */
  listPipes(): readonly string[]
  /** 向指定管道写一行消息，返回是否确认送达。 */
  send(pipeName: string, line: string): Promise<boolean>
  /** 定位 QuickLook.exe，找不到返回 null。 */
  locateExecutable(): string | null
  /** 启动 QuickLook 并让它预览该文件。 */
  launch(executable: string, filePath: string): void
  /** 睡眠，供等待管道就绪使用。 */
  sleep?(ms: number): Promise<void>
}

export interface NativePreviewer {
  preview(targetPath: string): Promise<NativePreviewResult>
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, ms)
  })
}

function listWindowsPipes(): readonly string[] {
  try {
    return fs.readdirSync(QUICKLOOK_PIPE_ROOT)
  } catch {
    return []
  }
}

function sendViaWindowsPipe(pipeName: string, line: string): Promise<boolean> {
  return new Promise<boolean>(resolve => {
    let settled = false
    const socket = net.connect(`${QUICKLOOK_PIPE_ROOT}${pipeName}`)

    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(ok)
    }

    socket.setTimeout(PIPE_SEND_TIMEOUT_MS)
    socket.once('connect', () => {
      socket.write(`${line}\n`)
      socket.end()
      // 服务端用 StreamReader.ReadLine 收行，留出读走最后一行的时间再收尾。
      setTimeout(() => {
        finish(true)
      }, 60)
    })
    socket.once('error', () => {
      finish(false)
    })
    socket.once('timeout', () => {
      finish(false)
    })
  })
}

function quickLookExecutableCandidates(): readonly string[] {
  const localAppData = process.env.LOCALAPPDATA
  const programFiles = process.env.ProgramFiles
  const programFilesX86 = process.env['ProgramFiles(x86)']
  const candidates: string[] = []

  if (localAppData) {
    candidates.push(path.join(localAppData, 'Programs', 'QuickLook', 'QuickLook.exe'))
    candidates.push(path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'QuickLook.exe'))
  }
  if (programFiles) candidates.push(path.join(programFiles, 'QuickLook', 'QuickLook.exe'))
  if (programFilesX86) candidates.push(path.join(programFilesX86, 'QuickLook', 'QuickLook.exe'))

  const pathEntries = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  for (const entry of pathEntries) candidates.push(path.join(entry, 'QuickLook.exe'))

  return candidates
}

function locateWindowsQuickLook(): string | null {
  for (const candidate of quickLookExecutableCandidates()) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate
    } catch {
      // 候选路径不存在就继续下一个
    }
  }
  return null
}

function launchWindowsQuickLook(executable: string, filePath: string): void {
  // 传路径启动：新实例若发现已有实例，会把请求转发过去再自行退出。
  const child = spawn(executable, [filePath], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  })
  child.once('error', () => {
    // 启动失败由调用方的 reason 反映，这里不抛出以免打断 UI 流程。
  })
  child.unref()
}

export function createDefaultQuickLookTransport(): QuickLookTransport {
  return {
    listPipes: listWindowsPipes,
    send: sendViaWindowsPipe,
    locateExecutable: locateWindowsQuickLook,
    launch: launchWindowsQuickLook,
  }
}

function findQuickLookPipe(transport: QuickLookTransport): string | null {
  const pipe = transport.listPipes().find(name => name.startsWith(QUICKLOOK_PIPE_PREFIX))
  return pipe ?? null
}

async function waitForQuickLookPipe(transport: QuickLookTransport): Promise<string | null> {
  const sleep = transport.sleep ?? defaultSleep
  const deadline = Date.now() + PIPE_READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    const pipe = findQuickLookPipe(transport)
    if (pipe) return pipe
    await sleep(PIPE_READY_INTERVAL_MS)
  }
  return null
}

export interface CreateQuickLookPreviewerOptions {
  readonly transport?: QuickLookTransport
}

/**
 * Windows 侧 Quick Look 预览器。
 *
 * 顺序：先找已注册的管道直接发幂等的 `Invoke`；管道不在（QuickLook 没运行）
 * 就定位可执行文件启动它并等管道就绪；两样都拿不到才算未安装。
 */
export function createWindowsQuickLookPreviewer(
  options: CreateQuickLookPreviewerOptions = {},
): NativePreviewer {
  const transport = options.transport ?? createDefaultQuickLookTransport()

  return {
    async preview(rawPath: string): Promise<NativePreviewResult> {
      let normalized: string
      try {
        normalized = (await resolveExistingPath(rawPath)).normalized
      } catch {
        return { supported: false, previewedPath: null, reason: 'not-found' }
      }

      const line = buildQuickLookMessage(QUICKLOOK_INVOKE, normalized)

      const runningPipe = findQuickLookPipe(transport)
      if (runningPipe && (await transport.send(runningPipe, line))) {
        return { supported: true, previewedPath: normalized, reason: 'ok' }
      }

      const executable = transport.locateExecutable()
      if (!executable) {
        return { supported: false, previewedPath: null, reason: 'not-installed' }
      }

      transport.launch(executable, normalized)
      const readyPipe = await waitForQuickLookPipe(transport)
      if (readyPipe) await transport.send(readyPipe, line)

      return { supported: true, previewedPath: normalized, reason: 'ok' }
    },
  }
}

/** macOS 的 Quick Look：`qlmanage -p` 就是 Spotlight 关掉后仍可用的预览入口。 */
export function createDarwinQuickLookPreviewer(): NativePreviewer {
  return {
    async preview(rawPath: string): Promise<NativePreviewResult> {
      let normalized: string
      try {
        normalized = (await resolveExistingPath(rawPath)).normalized
      } catch {
        return { supported: false, previewedPath: null, reason: 'not-found' }
      }

      return new Promise<NativePreviewResult>(resolve => {
        const child = spawn('qlmanage', ['-p', normalized], {
          detached: true,
          stdio: 'ignore',
        })
        child.once('error', () => {
          resolve({ supported: false, previewedPath: null, reason: 'not-installed' })
        })
        child.once('spawn', () => {
          child.unref()
          resolve({ supported: true, previewedPath: normalized, reason: 'ok' })
        })
      })
    },
  }
}

/** 不支持的平台：明确告知调用方，而不是静默失败。 */
export function createUnsupportedPreviewer(): NativePreviewer {
  return {
    async preview(): Promise<NativePreviewResult> {
      return { supported: false, previewedPath: null, reason: 'unsupported' }
    },
  }
}
