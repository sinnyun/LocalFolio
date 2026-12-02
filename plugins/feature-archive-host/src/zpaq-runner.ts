import { execFile, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  FolioError,
  getProjectArchiveStem,
  type ProjectArchiveCompressionMethod,
  type ProjectArchiveLayout,
} from '@folio/base-contract'

export const META_DIR_NAME = '.folio-meta'

export interface MountedArchiveHandle {
  readonly mountPoint: string | null
  readonly pid: number | null
  readonly onExit: Promise<void>
  unmount(): Promise<void>
}

export interface ArchiveCliRunner {
  add(options: {
    readonly binaryPath: string
    readonly projectPath: string
    readonly archiveFileName: string
    readonly entries: readonly string[]
    readonly layout?: ProjectArchiveLayout
    readonly chunkSizeGb?: number
    readonly compressionMethod?: ProjectArchiveCompressionMethod
    readonly signal?: AbortSignal
    readonly onProgress?: (percent: number | null, detail: string) => void
  }): Promise<void>
  test(options: {
    readonly binaryPath: string
    readonly projectPath: string
    readonly archiveFileName: string
    readonly signal?: AbortSignal
    readonly onProgress?: (percent: number | null, detail: string) => void
  }): Promise<void>
  extractFile(options: {
    readonly binaryPath: string
    readonly archiveAbsPath: string
    readonly relPath: string
    readonly destFilePath: string
    readonly signal?: AbortSignal
  }): Promise<void>
  extractAll(options: {
    readonly binaryPath: string
    readonly projectPath: string
    readonly archiveFileName: string
    readonly sequential?: boolean
    readonly recover?: boolean
    readonly signal?: AbortSignal
    readonly onProgress?: (percent: number | null, detail: string) => void
  }): Promise<void>
  mount?(options: {
    readonly binaryPath: string
    readonly projectPath: string
    readonly archiveAbsPath: string
    readonly allVersions?: boolean
    readonly driveLetter?: string
  }): Promise<MountedArchiveHandle>
}

export function sanitizeArchiveSegment(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  return cleaned || 'project'
}

export function buildDefaultArchiveFileName(projectName: string): string {
  return `${sanitizeArchiveSegment(projectName)}.zpaq`
}

export function formatChunkSizeArg(chunkSizeGb: number): string {
  const clamped = Number.isFinite(chunkSizeGb) ? Math.min(1024, Math.max(0.25, chunkSizeGb)) : 8
  if (Number.isInteger(clamped)) {
    return `${clamped}GB`
  }
  const mb = Math.max(256, Math.round(clamped * 1024))
  return `${mb}MB`
}

export function compressionMethodToArg(
  method?: ProjectArchiveCompressionMethod,
): string | null {
  if (method === 'm9') return '-m9'
  if (method === 'm7') return '-m7'
  return null
}

function runZpaqProcess(options: {
  readonly binaryPath: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly signal?: AbortSignal
  readonly onOutput?: (line: string, percent: number | null) => void
  readonly errorCode: string
  readonly errorPrefix: string
}): Promise<void> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new FolioError('aborted', '归档任务已取消', 499))
      return
    }

    const child = spawn(options.binaryPath, [...options.args], {
      cwd: options.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })

    let tailLines: string[] = []
    let stdoutBuffer = ''
    let stderrBuffer = ''
    const skippedLines = new Set<string>()
    const skippedPaths = new Set<string>()
    const isPackCommand = options.errorCode === 'archive_pack_failed'
    let settled = false

    const handleLine = (rawLine: string): void => {
      const line = rawLine.trim()
      if (!line) return
      tailLines.push(line)
      if (tailLines.length > 20) tailLines = tailLines.slice(-20)
      if (isPackCommand && /\bnot archived\b|:\s*skipped\b/i.test(line)) {
        skippedLines.add(line)
        const pathInBrackets = /<<(.+?)>>/.exec(line)?.[1]?.trim()
        if (pathInBrackets) skippedPaths.add(pathInBrackets)
      }
      const pctMatch = /(\d{1,3}(?:\.\d+)?)%/.exec(line)
      const percent = pctMatch ? Math.min(100, Math.max(0, Number(pctMatch[1]))) : null
      options.onOutput?.(line, percent)
    }

    const handleText = (chunk: string, stream: 'stdout' | 'stderr'): void => {
      const buffer = stream === 'stdout' ? stdoutBuffer + chunk : stderrBuffer + chunk
      const lines = buffer.split(/\r?\n/)
      const remainder = lines.pop() ?? ''
      if (stream === 'stdout') stdoutBuffer = remainder
      else stderrBuffer = remainder
      for (const line of lines) handleLine(line)
    }

    const flushOutput = (): void => {
      handleLine(stdoutBuffer)
      handleLine(stderrBuffer)
      stdoutBuffer = ''
      stderrBuffer = ''
    }

    const formatSkippedDetails = (): string => {
      if (skippedLines.size === 0) return ''
      const lines = [...skippedLines]
      const paths = [...skippedPaths]
      const visiblePaths = paths.slice(0, 200)
      const remainder = paths.length - visiblePaths.length
      const reportedCount = lines
        .map(line => /(?:^|\s)(\d+)\s+files?\/folders?\s+NOT archived/i.exec(line)?.[1])
        .map(value => Number(value))
        .find(Number.isFinite)
      const listed = visiblePaths.length
        ? visiblePaths.map(filePath => `  - ${filePath}`).join('\n')
        : lines.filter(line => /\bskipped\b/i.test(line)).map(line => `  - ${line}`).join('\n')
      const count = reportedCount ?? (paths.length || lines.length)
      return [
        `\n未正确归档的文件（${count} 个）：`,
        listed,
        remainder > 0 ? `  …另有 ${remainder} 个文件未展开` : '',
        '请按路径手动重命名、移除或修复文件后，重试本次打包/增量追加。归档未通过校验，源文件未清理。',
      ].filter(Boolean).join('\n')
    }

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => handleText(chunk, 'stdout'))
    child.stderr.on('data', (chunk: string) => handleText(chunk, 'stderr'))

    const onAbort = (): void => {
      if (settled) return
      settled = true
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
      reject(new FolioError('aborted', '归档任务已取消', 499))
    }

    options.signal?.addEventListener('abort', onAbort, { once: true })

    child.on('error', err => {
      options.signal?.removeEventListener('abort', onAbort)
      if (settled) return
      settled = true
      reject(new FolioError(options.errorCode, `${options.errorPrefix}: ${err.message}`, 500))
    })

    child.on('close', code => {
      options.signal?.removeEventListener('abort', onAbort)
      if (settled) return
      flushOutput()
      settled = true
      if (code === 0 && skippedLines.size === 0) {
        resolve()
        return
      }
      const tail = tailLines.slice(-4).join(' | ')
      const skippedDetails = formatSkippedDetails()
      reject(
        new FolioError(
          options.errorCode,
          `${options.errorPrefix} (exit=${code})${tail ? `: ${tail}` : ''}${skippedDetails}`,
          500,
        ),
      )
    })
  })
}

function escapeRegExpLiteral(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Resolves the archive filename to pass to `zpaqfranz` read commands (`t`, `x`, `xx`, `mount`).
 * For `backup -chunk` archives (`<stem>_00000001.zpaq`, …), returns `<stem>_????????.zpaq`
 * (matching the actual digit width) so operations succeed reliably even if `_00000000_backup.index`
 * is absent or when extracting from another working directory.
 * For legacy single-file archives (`<stem>.zpaq`), returns `archiveFileName` unchanged.
 */
export async function resolveArchiveReadFileName(
  projectPath: string,
  archiveFileName: string,
): Promise<string> {
  const stem = getProjectArchiveStem(archiveFileName)
  if (!stem) return archiveFileName
  const entries = await fsp.readdir(projectPath, { withFileTypes: true }).catch(() => [])
  const numberedRe = new RegExp(`^${escapeRegExpLiteral(stem)}_(\\d+)\\.zpaq$`, 'i')
  let digitWidth = 0
  let hasSingleFile = false
  const lowerArchive = archiveFileName.trim().toLowerCase()

  for (const entry of entries) {
    if (!entry.isFile()) continue
    if (entry.name.toLowerCase() === lowerArchive) {
      hasSingleFile = true
    }
    const m = numberedRe.exec(entry.name)
    if (m?.[1]) {
      digitWidth = Math.max(digitWidth, m[1].length)
    }
  }

  if (digitWidth > 0) {
    return `${stem}_${'?'.repeat(digitWidth)}.zpaq`
  }
  return hasSingleFile ? archiveFileName : archiveFileName
}

export async function resolveArchiveReadPath(archiveAbsPath: string): Promise<string> {
  const dir = path.dirname(archiveAbsPath)
  const base = path.basename(archiveAbsPath)
  const resolvedName = await resolveArchiveReadFileName(dir, base)
  return path.join(dir, resolvedName)
}

export function createZpaqfranzRunner(): ArchiveCliRunner {
  return {
    async add({
      binaryPath,
      projectPath,
      archiveFileName,
      entries,
      layout = 'backup-chunk',
      chunkSizeGb = 8,
      compressionMethod = 'default',
      signal,
      onProgress,
    }) {
      const stem = getProjectArchiveStem(archiveFileName)
      const methodArg = compressionMethodToArg(compressionMethod)
      const args: string[] =
        layout === 'backup-chunk'
          ? [
              'backup',
              archiveFileName,
              ...entries,
              '-chunk',
              formatChunkSizeArg(chunkSizeGb),
              ...(methodArg ? [methodArg] : []),
              '-longpath',
              '-not',
              META_DIR_NAME,
              '-not',
              `${META_DIR_NAME}/*`,
              '-not',
              archiveFileName,
              '-not',
              `${stem}_*.zpaq`,
              '-not',
              `${stem}_backup.txt`,
              '-not',
              `${stem}_backup.index`,
              '-not',
              `${stem}_*_backup.txt`,
              '-not',
              `${stem}_*_backup.index`,
              '-not',
              '*.tmp',
              '-not',
              '*.spaz',
              '-not',
              'Thumbs.db',
              '-not',
              'desktop.ini',
            ]
          : [
              'a',
              archiveFileName,
              ...entries,
              ...(methodArg ? [methodArg] : []),
              '-longpath',
              '-not',
              META_DIR_NAME,
              '-not',
              `${META_DIR_NAME}/*`,
              '-not',
              archiveFileName,
              '-not',
              '*.tmp',
              '-not',
              '*.spaz',
              '-not',
              'Thumbs.db',
              '-not',
              'desktop.ini',
            ]

      await runZpaqProcess({
        binaryPath,
        args,
        cwd: projectPath,
        signal,
        onOutput: (line, pct) => onProgress?.(pct, line),
        errorCode: 'archive_pack_failed',
        errorPrefix: 'zpaqfranz 打包失败',
      })
    },

    async test({ binaryPath, projectPath, archiveFileName, signal, onProgress }) {
      const readTarget = await resolveArchiveReadFileName(projectPath, archiveFileName)
      await runZpaqProcess({
        binaryPath,
        args: ['t', readTarget],
        cwd: projectPath,
        signal,
        onOutput: (line, pct) => onProgress?.(pct, line),
        errorCode: 'archive_verify_failed',
        errorPrefix: 'zpaqfranz 完整性校验失败',
      })
    },

    async extractFile({ binaryPath, archiveAbsPath, relPath, destFilePath, signal }) {
      const posixRel = relPath.split(path.sep).join('/')
      const destDir = path.dirname(destFilePath)
      const readTargetAbs = await resolveArchiveReadPath(archiveAbsPath)
      await fsp.mkdir(destDir, { recursive: true })

      try {
        await runZpaqProcess({
          binaryPath,
          args: ['x', readTargetAbs, posixRel, '-to', destFilePath, '-force'],
          cwd: destDir,
          signal,
          errorCode: 'archive_extract_failed',
          errorPrefix: 'zpaqfranz 单文件提取失败',
        })
        const st = await fsp.stat(destFilePath).catch(() => null)
        if (st?.isFile()) return
      } catch (err) {
        if (signal?.aborted) throw err
      }

      const stageDir = path.join(destDir, `.stage-${crypto.randomUUID().slice(0, 8)}`)
      await fsp.mkdir(stageDir, { recursive: true })
      try {
        await runZpaqProcess({
          binaryPath,
          args: ['x', readTargetAbs, '-only', posixRel, '-force'],
          cwd: stageDir,
          signal,
          errorCode: 'archive_extract_failed',
          errorPrefix: 'zpaqfranz 单文件提取失败',
        })
        const extractedInStage = path.join(stageDir, ...posixRel.split('/'))
        const st = await fsp.stat(extractedInStage).catch(() => null)
        if (!st?.isFile()) {
          throw new FolioError(
            'archive_extract_missing',
            `归档包内未找到目标文件: ${posixRel}`,
            404,
          )
        }
        await fsp.rename(extractedInStage, destFilePath)
      } finally {
        await fsp.rm(stageDir, { recursive: true, force: true }).catch(() => {})
      }
    },

    async extractAll({
      binaryPath,
      projectPath,
      archiveFileName,
      sequential = true,
      recover = false,
      signal,
      onProgress,
    }) {
      const readTarget = await resolveArchiveReadFileName(projectPath, archiveFileName)
      const args = recover
        ? ['x', readTarget, '-recover', '-force']
        : [sequential ? 'xx' : 'x', readTarget, '-force']

      await runZpaqProcess({
        binaryPath,
        args,
        cwd: projectPath,
        signal,
        onOutput: (line, pct) => onProgress?.(pct, line),
        errorCode: recover ? 'archive_recover_failed' : 'archive_restore_failed',
        errorPrefix: recover ? 'zpaqfranz 坏包抢救失败' : 'zpaqfranz 解包还原失败',
      })
    },

    async mount({ binaryPath, projectPath, archiveAbsPath, allVersions = false, driveLetter }) {
      const normalizedDrive = driveLetter?.trim()
      const readTargetAbs = await resolveArchiveReadPath(archiveAbsPath)
      const args = [
        'mount',
        readTargetAbs,
        ...(normalizedDrive ? [normalizedDrive] : []),
        ...(allVersions ? ['-all'] : []),
      ]

      return await new Promise<MountedArchiveHandle>((resolve, reject) => {
        const child = spawn(binaryPath, args, {
          cwd: projectPath,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        })

        let settled = false
        let exited = false
        let detectedMountPoint: string | null = normalizedDrive || null
        let tailLines: string[] = []
        let resolveExit: () => void = () => {}
        const onExit = new Promise<void>(res => {
          resolveExit = res
        })

        const buildHandle = (): MountedArchiveHandle => ({
          mountPoint: detectedMountPoint,
          pid: child.pid ?? null,
          onExit,
          async unmount() {
            if (exited) return
            try {
              child.kill('SIGINT')
            } catch {
              // ignore
            }
            const timer = setTimeout(() => {
              if (exited) return
              try {
                child.kill('SIGTERM')
              } catch {
                // ignore
              }
              if (process.platform === 'win32' && child.pid) {
                execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {})
              }
            }, 1500)
            await Promise.race([
              onExit,
              new Promise<void>(res => setTimeout(res, 3500)),
            ])
            clearTimeout(timer)
          },
        })

        const finishSuccess = (): void => {
          if (settled) return
          settled = true
          clearTimeout(startupTimer)
          resolve(buildHandle())
        }

        const startupTimer = setTimeout(() => {
          finishSuccess()
        }, 1800)

        const handleText = (chunk: string): void => {
          const lines = chunk.split(/\r?\n/)
          for (const raw of lines) {
            const line = raw.trim()
            if (!line) continue
            tailLines.push(line)
            if (tailLines.length > 20) tailLines = tailLines.slice(-20)
            const mountMatch =
              /(?:mount(?:ed)?(?:\s+(?:on|at|to))?\s+|drive\s+)([D-Z]:\\?|\/[^\s]+)/i.exec(line) ??
              /\b([D-Z]:\\)\b/.exec(line)
            if (mountMatch?.[1]) {
              detectedMountPoint = mountMatch[1].toUpperCase().endsWith(':')
                ? `${mountMatch[1].toUpperCase()}\\`
                : mountMatch[1]
              finishSuccess()
            }
          }
        }

        child.stdout.setEncoding('utf8')
        child.stderr.setEncoding('utf8')
        child.stdout.on('data', handleText)
        child.stderr.on('data', handleText)

        child.on('error', err => {
          exited = true
          clearTimeout(startupTimer)
          resolveExit()
          if (settled) return
          settled = true
          reject(
            new FolioError(
              'archive_mount_failed',
              `启动虚拟盘挂载失败: ${err.message}`,
              500,
            ),
          )
        })

        child.on('close', code => {
          exited = true
          clearTimeout(startupTimer)
          resolveExit()
          if (settled) return
          settled = true
          const tail = tailLines.slice(-4).join(' | ')
          const hint =
            /winfsp|fuse|unknown command|not supported/i.test(tail)
              ? '（请确认已更新为 zpaqfranz-full.exe 并已安装 WinFsp 驱动）'
              : ''
          reject(
            new FolioError(
              'archive_mount_failed',
              `虚拟盘挂载失败 (exit=${code})${tail ? `: ${tail}` : ''}${hint}`,
              500,
            ),
          )
        })
      })
    },
  }
}
