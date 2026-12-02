import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { FolioError, type PluginStorageNamespace } from '@folio/base-contract'
import { formatMaterialSpec, MaterialFieldsSchema } from '@folio/base-contract/material-forms'
import type { MaterialFields } from '@folio/base-contract/materials'
import { buildMaterialFrameScript, MATERIAL_FRAME_GROUP_NAME } from './insert-material-frame.js'
import type { createTraceDrawAdapter } from './mcp-adapter.js'
import {
  buildInPlaceTextUpdateScript,
  buildLosslessTemplateDocument,
  compileStyleGroupToScript,
  findStyleGroup,
  getStyleAnchor,
} from './style-library.js'

export const SCRATCH_TAB_TITLE = 'LocalFolio 模板草稿'

export type WindowWriteMode = 'new' | 'update'

export interface ActiveDocSummary {
  readonly file: string | null
  readonly title: string
  readonly isUnsaved: boolean
  readonly totalObjects: number
  readonly hasMaterialFrame: boolean
  readonly hasAnyFolioGroup: boolean
  readonly groupNames: readonly string[]
  readonly isSafeScratch: boolean
  readonly pageSizeMm: { readonly width: number; readonly height: number } | null
}

export interface WindowSessionStatus {
  readonly connected: boolean
  readonly doc: ActiveDocSummary | null
  readonly lastFields: MaterialFields
  readonly lastNumber: string
  readonly lastStyleId: string | null
  readonly lastHiddenKeys: readonly string[]
  readonly lastValues: Readonly<Record<string, string>>
  readonly updatedAt: number | null
}

export interface WindowWriteResult {
  readonly createdNewTab: boolean
  readonly method?: 'lossless-clone' | 'in-place' | 'script'
  readonly status: WindowSessionStatus
}

export interface WindowTemplateWriteOptions {
  readonly mode: WindowWriteMode
  readonly script: string
  readonly widthMm?: number
  readonly heightMm?: number
  readonly title?: string
  readonly patchState?: {
    readonly number?: string
    readonly fields?: MaterialFields
  }
}

const WindowStateSchema = z
  .object({
    number: z.string().default('01'),
    fields: MaterialFieldsSchema.default(() => MaterialFieldsSchema.parse({})),
    lastStyleId: z.string().nullable().default(null),
    lastHiddenKeys: z.array(z.string()).default([]),
    lastValues: z.record(z.string(), z.string()).default({}),
    updatedAt: z.number().nullable().default(null),
  })
  .passthrough()

function isInsideDir(filePath: string, dirPath: string): boolean {
  const normFile = process.platform === 'win32' ? path.resolve(filePath).toLowerCase() : path.resolve(filePath)
  const normDir = process.platform === 'win32' ? path.resolve(dirPath).toLowerCase() : path.resolve(dirPath)
  const rel = path.relative(normDir, normFile)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

export function parseDocumentInfo(raw: string, stagingDir?: string): ActiveDocSummary {
  const data = JSON.parse(raw) as {
    file?: unknown
    title?: unknown
    pages?: Array<{
      size_mm?: { width?: unknown; height?: unknown }
      layers?: Array<{
        objects?: Array<{ name?: unknown }>
      }>
    }>
  }
  const file = typeof data.file === 'string' && data.file.trim().length > 0 ? data.file : null
  const title = typeof data.title === 'string' ? data.title : ''
  const pages = Array.isArray(data.pages) ? data.pages : []
  let totalObjects = 0
  let hasMaterialFrame = false
  let hasAnyFolioGroup = false
  const groupNames: string[] = []

  for (const page of pages) {
    const layers = Array.isArray(page.layers) ? page.layers : []
    for (const layer of layers) {
      const objects = Array.isArray(layer.objects) ? layer.objects : []
      totalObjects += objects.length
      for (const obj of objects) {
        if (typeof obj.name === 'string') {
          if (obj.name === MATERIAL_FRAME_GROUP_NAME) hasMaterialFrame = true
          if (obj.name.startsWith('LF_')) {
            hasAnyFolioGroup = true
            if (!groupNames.includes(obj.name)) groupNames.push(obj.name)
          }
        }
      }
    }
  }

  const firstSize = pages[0]?.size_mm
  const pageSizeMm =
    firstSize && typeof firstSize.width === 'number' && typeof firstSize.height === 'number'
      ? { width: firstSize.width, height: firstSize.height }
      : null
  const isUnsaved = file === null
  const isStagingFile = Boolean(file && stagingDir && isInsideDir(file, stagingDir))
  const isSafeScratch =
    (isUnsaved || isStagingFile) && (title === SCRATCH_TAB_TITLE || totalObjects === 0 || hasAnyFolioGroup)

  return {
    file,
    title,
    isUnsaved,
    totalObjects,
    hasMaterialFrame,
    hasAnyFolioGroup,
    groupNames,
    isSafeScratch,
    pageSizeMm,
  }
}

function buildFallbackQuickTextScript(text: string, xMm: number, yMm: number, targetGroupName: string): string {
  return [
    `(() => {`,
    `if (!ActiveDocument) throw new Error('请先在 TraceDraw 中打开图稿');`,
    `if (!ActiveLayer) throw new Error('没有可写的活动图层');`,
    `const s = ActiveLayer.CreateArtisticText(${Number(xMm.toFixed(3))}, ${Number(yMm.toFixed(3))}, ${JSON.stringify(text)}, 'Microsoft YaHei', 14);`,
    `s.Fill.ApplyUniformFill(Color.RGB(15, 23, 42));`,
    `s.Name = '$文本';`,
    `s.CreateSelection();`,
    `const group = ActiveSelection.Group();`,
    `group.Name = ${JSON.stringify(targetGroupName)};`,
    `group.CreateSelection();`,
    `print(JSON.stringify({ name: group.Name, x: ${Number(xMm.toFixed(3))}, y: ${Number(yMm.toFixed(3))} }));`,
    `})();`,
  ].join('\n')
}

export function createTraceDrawWindowService(options: {
  readonly namespace: PluginStorageNamespace
  readonly adapter: Pick<ReturnType<typeof createTraceDrawAdapter>, 'state' | 'connect' | 'callTool' | 'runScript'>
  readonly executable: () => Promise<string>
}) {
  const { namespace, adapter } = options
  const stagingDir = namespace.cacheDir
  const stateStore = namespace.jsonStore('window-state.json', WindowStateSchema, () => ({
    number: '01',
    fields: MaterialFieldsSchema.parse({}),
    lastStyleId: null,
    lastHiddenKeys: [],
    lastValues: {},
    updatedAt: null,
  }))

  let queue: Promise<unknown> = Promise.resolve()
  let disposed = false

  function exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(() => {
      if (disposed) throw new FolioError('disposed', '工作区已停用', 503)
      return operation()
    })
    queue = result.catch(() => {})
    return result
  }

  async function ensureConnected(signal?: AbortSignal): Promise<void> {
    if (adapter.state().state !== 'connected') {
      await adapter.connect(await options.executable(), signal)
    }
  }

  async function inspectActiveDoc(signal?: AbortSignal): Promise<ActiveDocSummary | null> {
    if (adapter.state().state !== 'connected') return null
    try {
      const raw = await adapter.callTool('document_info', {}, signal)
      return parseDocumentInfo(raw, stagingDir)
    } catch {
      return null
    }
  }

  async function getStatus(signal?: AbortSignal): Promise<WindowSessionStatus> {
    const [state, doc] = await Promise.all([stateStore.read(), inspectActiveDoc(signal)])
    return {
      connected: adapter.state().state === 'connected',
      doc,
      lastFields: state.fields,
      lastNumber: state.number,
      lastStyleId: state.lastStyleId,
      lastHiddenKeys: state.lastHiddenKeys,
      lastValues: state.lastValues,
      updatedAt: state.updatedAt,
    }
  }

  async function writeStagingAndOpen(buffer: Buffer, signal?: AbortSignal): Promise<string> {
    await fsp.mkdir(stagingDir, { recursive: true })
    const fileName = `staging-${Date.now()}-${crypto.randomUUID().slice(0, 6)}.tdraw`
    const stagingPath = namespace.cachePath(fileName)
    await fsp.writeFile(stagingPath, buffer)

    // Keep at most the latest 3 staging files; ignore unlink failures if older tabs are open.
    try {
      const entries = await fsp.readdir(stagingDir)
      const oldStaging = entries.filter(n => n.startsWith('staging-') && n.endsWith('.tdraw') && n !== fileName).sort()
      for (const stale of oldStaging.slice(0, Math.max(0, oldStaging.length - 2))) {
        await fsp.unlink(path.join(stagingDir, stale)).catch(() => {})
      }
    } catch {
      // ignore cleanup errors
    }

    await adapter.callTool('open', { path: stagingPath }, signal)
    return stagingPath
  }

  /**
   * 通用窗口空白页脚本写入入口，供脚本型自定义插件复用。
   * 对已保存文件或用户自绘未保存页绝不原地修改，自动通过 `new_document` 新建空白页写入。
   */
  async function writeTemplate(
    input: WindowTemplateWriteOptions,
    signal?: AbortSignal,
  ): Promise<WindowWriteResult> {
    return exclusive(async () => {
      await ensureConnected(signal)
      const currentDoc = await inspectActiveDoc(signal)
      const shouldCreateNew = input.mode === 'new' || !currentDoc || !currentDoc.isSafeScratch

      if (shouldCreateNew) {
        await adapter.callTool(
          'new_document',
          {
            width_mm: input.widthMm ?? 420,
            height_mm: input.heightMm ?? 297,
            title: input.title ?? SCRATCH_TAB_TITLE,
          },
          signal,
        )
      }

      await adapter.runScript(input.script, signal)

      if (input.patchState) {
        await stateStore.update(curr => ({
          ...curr,
          number: input.patchState?.number ?? curr.number,
          fields: input.patchState?.fields ?? curr.fields,
          updatedAt: Date.now(),
        }))
      }

      const status = await getStatus(signal)
      return {
        createdNewTab: shouldCreateNew,
        method: 'script',
        status,
      }
    })
  }

  /**
   * 通用 100% 无损样式组写入与原地更新入口：
   * - 新建 / 切样式 / 显隐变更 / 原页面为受保护项目文件 → 无损克隆 `.tdraw` 并在新标签页打开；
   * - 同样式同结构在安全草稿页更新 → 仅原地修改 `$变量` 文本，100% 保留对齐、图片与自定义图层。
   */
  async function writeStyleTemplate(
    input: {
      readonly mode: WindowWriteMode
      readonly styleId: string
      readonly libraryPath: string
      readonly values: Readonly<Record<string, string | null>>
      readonly targetGroupName?: string
    },
    signal?: AbortSignal,
  ): Promise<WindowWriteResult> {
    const targetGroupName = input.targetGroupName ?? MATERIAL_FRAME_GROUP_NAME
    return exclusive(async () => {
      await ensureConnected(signal)
      const [currentDoc, prevState] = await Promise.all([inspectActiveDoc(signal), stateStore.read()])
      const hiddenKeys = Object.entries(input.values)
        .filter(([, v]) => v === null)
        .map(([k]) => k)
        .sort()
      const sameStructure =
        prevState.lastStyleId === input.styleId &&
        JSON.stringify(prevState.lastHiddenKeys) === JSON.stringify(hiddenKeys)
      const canInPlace =
        input.mode === 'update' &&
        Boolean(currentDoc?.isSafeScratch) &&
        Boolean(currentDoc?.groupNames.includes(targetGroupName)) &&
        sameStructure

      const textValues: Record<string, string> = {}
      for (const [k, v] of Object.entries(input.values)) {
        if (typeof v === 'string') textValues[k] = v
      }

      let createdNewTab = false
      let method: 'lossless-clone' | 'in-place' = 'lossless-clone'

      if (canInPlace) {
        await adapter.runScript(buildInPlaceTextUpdateScript(targetGroupName, textValues), signal)
        createdNewTab = false
        method = 'in-place'
      } else {
        const { buffer } = await buildLosslessTemplateDocument(input.libraryPath, input.styleId, {
          values: input.values,
          targetGroupName,
          title: SCRATCH_TAB_TITLE,
        })
        await writeStagingAndOpen(buffer, signal)
        createdNewTab = true
        method = 'lossless-clone'
      }

      await stateStore.update(curr => ({
        ...curr,
        lastStyleId: input.styleId,
        lastHiddenKeys: hiddenKeys,
        lastValues: { ...curr.lastValues, ...textValues },
        updatedAt: Date.now(),
      }))

      return {
        createdNewTab,
        method,
        status: await getStatus(signal),
      }
    })
  }

  async function writeMaterial(
    input: {
      readonly mode: WindowWriteMode
      readonly fields: MaterialFields
      readonly number: string
      readonly styleId?: string
      readonly libraryPath?: string
    },
    signal?: AbortSignal,
  ): Promise<WindowWriteResult> {
    const fields = MaterialFieldsSchema.parse(input.fields)
    if (input.styleId && input.libraryPath) {
      const hit = await findStyleGroup(input.libraryPath, input.styleId)
      if (hit) {
        const projectName = fields.showProjectName ? fields.projectNameOverride.trim() : null
        const titleText = fields.title.trim() || '物料'
        const specText = formatMaterialSpec(fields) || '待填写物料信息'
        const values: Record<string, string | null> = {
          $序号: input.number,
          $标题: titleText,
          $项目名称: projectName || null,
          $规格: specText,
          $材质: fields.material.trim(),
          $工艺: fields.craft.trim(),
          $尺寸: fields.size.trim(),
          $数量: fields.quantity.trim(),
          $备注: fields.note.trim(),
          LF_PAGE_NUMBER: input.number,
          LF_PAGE_TITLE: titleText,
          LF_PROJECT_NAME: projectName || null,
          LF_MATERIAL_SPEC: specText,
          LF_FIELD_MATERIAL: fields.material.trim(),
          LF_FIELD_CRAFT: fields.craft.trim(),
          LF_FIELD_SIZE: fields.size.trim(),
          LF_FIELD_QUANTITY: fields.quantity.trim(),
          LF_FIELD_NOTE: fields.note.trim(),
        }
        const res = await writeStyleTemplate(
          {
            mode: input.mode,
            styleId: input.styleId,
            libraryPath: input.libraryPath,
            values,
            targetGroupName: MATERIAL_FRAME_GROUP_NAME,
          },
          signal,
        )
        await stateStore.update(curr => ({ ...curr, number: input.number, fields }))
        return res
      }
    }

    const script = buildMaterialFrameScript(fields, input.number, {
      groupName: MATERIAL_FRAME_GROUP_NAME,
      replaceExisting: input.mode === 'update',
    })
    return writeTemplate(
      {
        mode: input.mode,
        script,
        widthMm: 420,
        heightMm: 297,
        title: SCRATCH_TAB_TITLE,
        patchState: { number: input.number, fields },
      },
      signal,
    )
  }

  async function writeQuickText(
    input: {
      readonly mode: 'new' | 'append'
      readonly text: string
      readonly xMm: number
      readonly yMm: number
      readonly styleId?: string
      readonly libraryPath?: string
    },
    signal?: AbortSignal,
  ): Promise<WindowWriteResult> {
    const targetGroupName = `LF_QUICK_TEXT_${crypto.randomUUID()}`

    return exclusive(async () => {
      await ensureConnected(signal)
      const currentDoc = await inspectActiveDoc(signal)
      const needsNewTab = input.mode === 'new' || !currentDoc || !currentDoc.isSafeScratch

      if (needsNewTab && input.styleId && input.libraryPath) {
        const hit = await findStyleGroup(input.libraryPath, input.styleId)
        if (hit) {
          const anchor = getStyleAnchor(hit.group)
          const { buffer } = await buildLosslessTemplateDocument(input.libraryPath, input.styleId, {
            values: { $文本: input.text, LF_TEXT_CONTENT: input.text },
            targetGroupName,
            title: SCRATCH_TAB_TITLE,
            offset: { x: input.xMm - anchor.x, y: input.yMm - anchor.y },
          })
          await writeStagingAndOpen(buffer, signal)
          return {
            createdNewTab: true,
            method: 'lossless-clone',
            status: await getStatus(signal),
          }
        }
      }

      if (needsNewTab) {
        await adapter.callTool(
          'new_document',
          { width_mm: 420, height_mm: 297, title: SCRATCH_TAB_TITLE },
          signal,
        )
      }

      let script: string | null = null
      if (input.styleId && input.libraryPath) {
        const hit = await findStyleGroup(input.libraryPath, input.styleId)
        if (hit) {
          const anchor = getStyleAnchor(hit.group)
          script = compileStyleGroupToScript(hit.group, {
            replacements: { $文本: input.text, LF_TEXT_CONTENT: input.text },
            targetGroupName,
            replaceExisting: false,
            offset: { x: input.xMm - anchor.x, y: input.yMm - anchor.y },
          })
        }
      }
      script ??= buildFallbackQuickTextScript(input.text, input.xMm, input.yMm, targetGroupName)
      await adapter.runScript(script, signal)

      return {
        createdNewTab: needsNewTab,
        method: 'script',
        status: await getStatus(signal),
      }
    })
  }

  async function newBlankTab(signal?: AbortSignal): Promise<WindowSessionStatus> {
    return exclusive(async () => {
      await ensureConnected(signal)
      await adapter.callTool(
        'new_document',
        {
          width_mm: 420,
          height_mm: 297,
          title: SCRATCH_TAB_TITLE,
        },
        signal,
      )
      return getStatus(signal)
    })
  }

  async function openFileInWindow(filePath: string, signal?: AbortSignal): Promise<boolean> {
    return exclusive(async () => {
      try {
        if (adapter.state().state !== 'connected') {
          const exe = (await options.executable()).trim()
          if (!exe) return false
          await adapter.connect(exe, signal)
        }
        await adapter.callTool('open', { path: filePath }, signal)
        return true
      } catch {
        return false
      }
    })
  }

  async function openBatchDocument(buffer: Buffer, signal?: AbortSignal): Promise<void> {
    await exclusive(async () => {
      signal?.throwIfAborted()
      await ensureConnected(signal)
      await writeStagingAndOpen(buffer, signal)
    })
  }

  return {
    getStatus,
    openBatchDocument,
    writeTemplate,
    writeStyleTemplate,
    writeMaterial,
    writeQuickText,
    newBlankTab,
    openFileInWindow,
    exclusive,
    dispose() {
      disposed = true
    },
  }
}
