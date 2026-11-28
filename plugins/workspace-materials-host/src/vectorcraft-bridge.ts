import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { FolioError } from '@folio/base-contract'
import { normalizeLocalPath } from './dialogs.js'
import {
  A3_LANDSCAPE_HEIGHT_PT,
  A3_LANDSCAPE_WIDTH_PT,
  ARTBOARD_SPACING_PT,
  DEFAULT_CONTROL_PORT,
  type ExportedFileItem,
  type ExportFormat,
  type MaterialsSettings,
  type VectorCraftStatus,
  type VectorCraftSymbolicCommand,
} from './types.js'
import {
  createVectorCraftSession,
  requireCliPath,
  runCliCommand,
  runTcpEngineCommand,
  sameFilePath,
  type LiveProbeResult,
} from './vectorcraft-session.js'

export type { LiveDocumentSummary, LiveProbeResult } from './vectorcraft-session.js'

export interface VectorCraftBridge {
  getStatus(): Promise<VectorCraftStatus>
  probeLiveControl(): Promise<LiveProbeResult>
  readLiveDocumentJson(filePath: string): Promise<Record<string, unknown> | null>
  createA3Document(options: {
    readonly filePath: string
    readonly title: string
    readonly artboardCount?: number
  }): Promise<void>
  runBatchOnFile(
    filePath: string,
    steps: readonly VectorCraftSymbolicCommand[],
    options?: { readonly save?: boolean; readonly preferLive?: boolean },
  ): Promise<{ readonly results: readonly unknown[]; readonly usedLiveControl: boolean }>
  renderArtboardPng(options: {
    readonly filePath: string
    readonly artboardIndex: number
    readonly ppi: number
    readonly outputPath: string
  }): Promise<void>
  exportPages(options: {
    readonly items: readonly {
      readonly filePath: string
      readonly fileName: string
      readonly artboardIndex: number
      readonly pageNumber: string
      readonly pageTitle: string
    }[]
    readonly format: ExportFormat
    readonly outputDir: string
    readonly ppi: number
    readonly mergedPdfFileName?: string
    readonly onProgress?: (done: number, item: string) => void
  }): Promise<readonly ExportedFileItem[]>
  openInGui(filePath: string, artboardIndex?: number): Promise<{ readonly usedExistingControl: boolean }>
  dispose(): void
}

function resolveRefTokens(value: unknown, refMap: ReadonlyMap<string, unknown>): unknown {
  if (typeof value === 'string' && value.startsWith('$ref:')) {
    const key = value.slice(5)
    if (!refMap.has(key)) {
      throw new Error(`未解析的 VectorCraft 引用标记: ${value}`)
    }
    return refMap.get(key)
  }
  if (Array.isArray(value)) {
    return value.map(item => resolveRefTokens(item, refMap))
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = resolveRefTokens(v, refMap)
      }
    }
    return out
  }
  return value
}

export function compileCliCommands(
  steps: readonly VectorCraftSymbolicCommand[],
  stepOffset: number,
): { readonly command: string; readonly params: Record<string, unknown> }[] {
  const refMap = new Map<string, string>()
  return steps.map((step, idx) => {
    const resolvedParams = resolveRefTokens(step.params, refMap) as Record<string, unknown>
    if (step.captureAs) {
      refMap.set(step.captureAs, `$${idx + stepOffset}.id`)
    }
    return {
      command: step.command,
      params: resolvedParams,
    }
  })
}

function sanitizeFileNamePart(raw: string): string {
  return raw
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .slice(0, 64)
}

function buildPageRangeString(zeroBasedIndices: readonly number[]): string {
  const sorted = Array.from(new Set(zeroBasedIndices)).sort((a, b) => a - b)
  const ranges: string[] = []
  let start = -1
  let prev = -1
  for (const idx of sorted) {
    const oneBased = idx + 1
    if (start < 0) {
      start = oneBased
      prev = oneBased
    } else if (oneBased === prev + 1) {
      prev = oneBased
    } else {
      ranges.push(start === prev ? String(start) : `${start}-${prev}`)
      start = oneBased
      prev = oneBased
    }
  }
  if (start >= 0) {
    ranges.push(start === prev ? String(start) : `${start}-${prev}`)
  }
  return ranges.join(',')
}

export function createRealVectorCraftBridge(
  getSettings: () => Promise<MaterialsSettings>,
  hooks?: {
    readonly onBeforeWrite?: (filePath: string) => void
  },
): VectorCraftBridge {
  const fileLocks = new Map<string, Promise<unknown>>()
  const session = createVectorCraftSession(getSettings)

  function withFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
    const key = normalizeLocalPath(filePath).toLowerCase()
    const prev = fileLocks.get(key) ?? Promise.resolve()
    const next = prev.then(fn, fn)
    const tracked = next.then(
      () => {
        if (fileLocks.get(key) === tracked) fileLocks.delete(key)
      },
      () => {
        if (fileLocks.get(key) === tracked) fileLocks.delete(key)
      },
    )
    fileLocks.set(key, tracked)
    return next
  }

  async function createA3Document(options: {
    readonly filePath: string
    readonly title: string
    readonly artboardCount?: number
  }): Promise<void> {
    const targetPath = normalizeLocalPath(options.filePath)
    if (!targetPath) {
      throw new FolioError('invalid_path', '目标文件路径不能为空', 400)
    }
    await withFileLock(targetPath, async () => {
      const cliPath = await requireCliPath(getSettings)
      await fsp.mkdir(path.dirname(targetPath), { recursive: true })
      const count = Math.max(1, Math.min(100, options.artboardCount ?? 1))
      const cmds = [
        {
          command: 'file.new',
          params: {
            title: options.title.trim() || path.basename(targetPath, '.vectorcraft'),
            width: A3_LANDSCAPE_WIDTH_PT,
            height: A3_LANDSCAPE_HEIGHT_PT,
            units: 'Points',
            backgroundContents: 'white',
            artboards: count,
            artboardLayout: {
              layout: 'row',
              spacing: ARTBOARD_SPACING_PT,
            },
          },
        },
        {
          command: 'document.save',
          params: { path: targetPath },
        },
      ]
      hooks?.onBeforeWrite?.(targetPath)
      await runCliCommand(cliPath, ['run', '--commands', '-'], JSON.stringify(cmds))
    })
  }

  async function runBatchOnFile(
    rawPath: string,
    steps: readonly VectorCraftSymbolicCommand[],
    options: { readonly save?: boolean; readonly preferLive?: boolean } = {},
  ): Promise<{ readonly results: readonly unknown[]; readonly usedLiveControl: boolean }> {
    const targetPath = normalizeLocalPath(rawPath)
    const save = options.save !== false
    const preferLive = options.preferLive !== false

    return withFileLock(targetPath, async () => {
      const settings = await getSettings()
      const port = settings.controlPort || DEFAULT_CONTROL_PORT

      if (preferLive) {
        const live = await session.probeLiveControl()
        const liveDoc = live.connected
          ? live.documents.find(d => sameFilePath(d.path, targetPath))
          : undefined

        if (liveDoc) {
          if (!liveDoc.active) {
            await runTcpEngineCommand(port, 'document.activate', { index: liveDoc.index })
          }
          const refMap = new Map<string, unknown>()
          const results: unknown[] = []
          for (const step of steps) {
            const resolvedParams = resolveRefTokens(step.params, refMap) as Record<string, unknown>
            const res = await runTcpEngineCommand(port, step.command, resolvedParams)
            results.push(res)
            if (step.captureAs && res && typeof res === 'object' && 'id' in res) {
              refMap.set(step.captureAs, (res as { id: unknown }).id)
            }
          }
          if (save) {
            hooks?.onBeforeWrite?.(targetPath)
            await runTcpEngineCommand(port, 'document.save', { path: targetPath })
          }
          return { results, usedLiveControl: true }
        }
      }

      const cliPath = await requireCliPath(getSettings)
      const allSteps: VectorCraftSymbolicCommand[] = save
        ? [...steps, { command: 'document.save', params: { path: targetPath } }]
        : [...steps]
      const compiled = compileCliCommands(allSteps, 0)
      if (save) {
        hooks?.onBeforeWrite?.(targetPath)
      }
      const stdout = await runCliCommand(
        cliPath,
        ['run', '--in', targetPath, '--commands', '-'],
        JSON.stringify(compiled),
      )
      const parsed = stdout
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map(line => {
          try {
            const obj = JSON.parse(line) as { result?: unknown }
            return obj.result
          } catch {
            return null
          }
        })
      return {
        results: parsed,
        usedLiveControl: false,
      }
    })
  }

  async function renderArtboardPng(options: {
    readonly filePath: string
    readonly artboardIndex: number
    readonly ppi: number
    readonly outputPath: string
  }): Promise<void> {
    const cliPath = await requireCliPath(getSettings)
    const targetPath = normalizeLocalPath(options.filePath)
    const outputPath = normalizeLocalPath(options.outputPath)
    await fsp.mkdir(path.dirname(outputPath), { recursive: true })
    await runCliCommand(cliPath, [
      'convert',
      targetPath,
      outputPath,
      '--artboard',
      String(Math.max(0, options.artboardIndex)),
      '--ppi',
      String(Math.max(36, Math.min(300, options.ppi))),
    ])
  }

  async function exportPages(options: {
    readonly items: readonly {
      readonly filePath: string
      readonly fileName: string
      readonly artboardIndex: number
      readonly pageNumber: string
      readonly pageTitle: string
    }[]
    readonly format: ExportFormat
    readonly outputDir: string
    readonly ppi: number
    readonly mergedPdfFileName?: string
    readonly onProgress?: (done: number, item: string) => void
  }): Promise<readonly ExportedFileItem[]> {
    const cliPath = await requireCliPath(getSettings)
    const outDir = normalizeLocalPath(options.outputDir)
    await fsp.mkdir(outDir, { recursive: true })
    const exported: ExportedFileItem[] = []
    const usedNames = new Set<string>()

    const claimPath = (baseName: string, ext: string): string => {
      const cleanBase = sanitizeFileNamePart(baseName) || 'export'
      let candidate = `${cleanBase}.${ext}`
      let suffix = 2
      while (usedNames.has(candidate.toLowerCase()) || fs.existsSync(path.join(outDir, candidate))) {
        candidate = `${cleanBase}-${suffix}.${ext}`
        suffix += 1
      }
      usedNames.add(candidate.toLowerCase())
      return path.join(outDir, candidate)
    }

    if (options.format === 'pdf-merged') {
      let donePages = 0
      const byFile = new Map<string, { fileName: string; indices: number[] }>()
      for (const item of options.items) {
        const key = normalizeLocalPath(item.filePath).toLowerCase()
        const group = byFile.get(key) ?? { fileName: item.fileName, indices: [] }
        group.indices.push(item.artboardIndex)
        byFile.set(key, group)
      }

      const customBase = (options.mergedPdfFileName ?? '').replace(/\.pdf$/i, '').trim()
      const multiFile = byFile.size > 1
      for (const group of byFile.values()) {
        const sourcePath = options.items.find(
          it => it.fileName === group.fileName,
        )!.filePath
        const fileStem = path.basename(group.fileName, path.extname(group.fileName))
        const baseName = customBase
          ? (multiFile ? `${customBase}_${fileStem}` : customBase)
          : `${fileStem}_物料合并`
        const outPath = claimPath(baseName, 'pdf')
        const range = buildPageRangeString(group.indices)
        const stdout = await runCliCommand(cliPath, [
          'convert',
          normalizeLocalPath(sourcePath),
          outPath,
          '--range',
          range,
        ])
        const parsed = JSON.parse(stdout.trim()) as {
          bytes?: number
          format?: string
          warnings?: string[]
        }
        exported.push({
          path: outPath,
          format: parsed.format ?? 'pdf',
          bytes: parsed.bytes ?? 0,
          warnings: parsed.warnings ?? [],
        })
        donePages += group.indices.length
        options.onProgress?.(donePages, path.basename(outPath))
      }
      return exported
    }

    const ext = options.format === 'pdf-separate' ? 'pdf' : options.format
    const includeFilePrefix = new Set(options.items.map(i => i.filePath.toLowerCase())).size > 1
    for (const item of options.items) {
      const fileStem = path.basename(item.fileName, path.extname(item.fileName))
      const titlePart = sanitizeFileNamePart(item.pageTitle) || `第${item.pageNumber}页`
      const baseName = includeFilePrefix
        ? `${fileStem}_${item.pageNumber}_${titlePart}`
        : `${item.pageNumber}_${titlePart}`
      const outPath = claimPath(baseName, ext)
      const args = [
        'convert',
        normalizeLocalPath(item.filePath),
        outPath,
        '--artboard',
        String(item.artboardIndex),
      ]
      if (ext === 'png' || ext === 'jpg' || ext === 'webp') {
        args.push('--ppi', String(Math.max(36, Math.min(600, options.ppi))))
      }
      const stdout = await runCliCommand(cliPath, args)
      const parsed = JSON.parse(stdout.trim()) as {
        bytes?: number
        format?: string
        warnings?: string[]
      }
      exported.push({
        path: outPath,
        format: parsed.format ?? ext,
        bytes: parsed.bytes ?? 0,
        warnings: parsed.warnings ?? [],
      })
      options.onProgress?.(exported.length, path.basename(outPath))
    }

    return exported
  }

  return {
    getStatus: session.getStatus,
    probeLiveControl: session.probeLiveControl,
    readLiveDocumentJson: session.readLiveDocumentJson,
    createA3Document,
    runBatchOnFile,
    renderArtboardPng,
    exportPages,
    openInGui: session.openInGui,
    dispose() {
      // stateless
    },
  }
}

export function createTempWorkPath(prefix: string, ext: string): string {
  return path.join(os.tmpdir(), `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`)
}
