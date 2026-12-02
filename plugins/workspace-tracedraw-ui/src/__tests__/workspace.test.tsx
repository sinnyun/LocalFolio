// @vitest-environment happy-dom
import * as React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { MaterialFieldsSchema } from '@folio/base-contract/material-forms'
import { SidebarProvider } from '@folio/base-ui-kit/client'
import { createMaterialFormsService } from '../../../base-material-forms-ui/src/client.js'
import { TableEditor } from '../../../base-table-editor-ui/src/TableEditor.js'
import { TraceDrawMain } from '../components/TraceDrawMain.js'
import { TraceDrawRightPanel } from '../components/TraceDrawRightPanel.js'
import { TraceDrawSidebar } from '../components/TraceDrawSidebar.js'
import { TraceDrawStatusBar } from '../components/TraceDrawStatusBar.js'
import { TraceDrawProvider } from '../context.js'

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('@folio/base-contract/rpc', () => ({ rpcCall: rpc }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

const dummyFrame = {
  appId: 'tracedraw.workbench',
  layout: {
    leftCollapsed: false,
    leftWidth: 248,
    rightCollapsed: false,
    rightWidth: 300,
  },
  listApps: () => [],
  activateApp: () => {},
  setLeftCollapsed: () => {},
  setRightCollapsed: () => {},
  toggleLeft: () => {},
  toggleRight: () => {},
  setLeftWidth: () => {},
  setRightWidth: () => {},
  resetLayout: () => {},
}

function fixture(initialConnected = false) {
  let connState = initialConnected ? 'connected' : 'disconnected'
  let doc: {
    file: string | null
    title: string
    isUnsaved: boolean
    totalObjects: number
    hasMaterialFrame: boolean
    hasAnyFolioGroup: boolean
    groupNames: string[]
    isSafeScratch: boolean
    pageSizeMm: { width: number; height: number }
  } | null = null
  let lastStyleId: string | null = null
  let lastHiddenKeys: string[] = []
  let lastValues: Record<string, string> = {}
  let updatedAt: number | null = null

  const stylesResponse = {
    libraryPath: 'C:/LocalFolio/plugins/workspace-tracedraw-host/data/style-library.tdraw',
    isCustomPath: false,
    groups: [
      {
        id: 'TPL_MATERIAL_经典蓝',
        category: 'material',
        categoryId: 'material',
        categoryLabel: '物料',
        label: '经典蓝',
        pageName: '物料模板样式',
        pageSizeMm: { width: 420, height: 297 },
        childCount: 6,
        placeholders: ['$序号', '$标题', '$规格'],
        variables: [
          { key: '$序号', label: '序号', defaultValue: '01', catalogCategory: null, align: 'left', verticalAlign: 'top', fontFamily: 'Microsoft YaHei', sizePt: 12, colorHex: '#1e40af' },
          { key: '$标题', label: '标题', defaultValue: '物料标题', catalogCategory: 'title', align: 'left', verticalAlign: 'top', fontFamily: 'Microsoft YaHei', sizePt: 16, colorHex: '#0f172a' },
          { key: '$规格', label: '规格', defaultValue: '材质 | 工艺', catalogCategory: null, align: 'left', verticalAlign: 'top', fontFamily: 'Microsoft YaHei', sizePt: 11, colorHex: '#0f172a' },
        ],
        staticSummary: { rects: 2, ellipses: 0, images: 0, curves: 0, texts: 0, others: 0 },
        previewColors: ['#eef4fd', '#1e40af'],
        sampleText: '物料标题',
      },
      {
        id: 'TPL_MATERIAL_醒目红',
        category: 'material',
        categoryId: 'material',
        categoryLabel: '物料',
        label: '醒目红',
        pageName: '物料模板样式',
        pageSizeMm: { width: 420, height: 297 },
        childCount: 5,
        placeholders: ['$标题', '$材质'],
        variables: [
          { key: '$标题', label: '标题', defaultValue: '红标标题', catalogCategory: 'title', align: 'right', verticalAlign: 'center', fontFamily: 'Microsoft YaHei', sizePt: 16, colorHex: '#dc2626' },
          { key: '$材质', label: '材质', defaultValue: '安迪板', catalogCategory: 'material', align: 'right', verticalAlign: 'center', fontFamily: 'Microsoft YaHei', sizePt: 11, colorHex: '#7f1d1d' },
        ],
        staticSummary: { rects: 2, ellipses: 1, images: 1, curves: 0, texts: 0, others: 0 },
        previewColors: ['#fef2f2', '#dc2626'],
        sampleText: '红标标题',
      },
      {
        id: 'TPL_工作证_访客横版',
        category: 'other',
        categoryId: '工作证',
        categoryLabel: '工作证',
        label: '访客横版',
        pageName: '工作证样式',
        pageSizeMm: { width: 90, height: 54 },
        childCount: 4,
        placeholders: ['$姓名', '$部门'],
        variables: [
          { key: '$姓名', label: '姓名', defaultValue: '张三', catalogCategory: null, align: 'center', verticalAlign: 'center', fontFamily: 'Microsoft YaHei', sizePt: 18, colorHex: '#0f172a' },
          { key: '$部门', label: '部门', defaultValue: '会务组', catalogCategory: null, align: 'center', verticalAlign: 'center', fontFamily: 'Microsoft YaHei', sizePt: 12, colorHex: '#475569' },
        ],
        staticSummary: { rects: 1, ellipses: 0, images: 1, curves: 0, texts: 1, others: 0 },
        previewColors: ['#0f172a'],
        sampleText: '张三',
      },
      {
        id: 'TPL_TEXT_标注蓝字',
        category: 'text',
        categoryId: 'text',
        categoryLabel: '文本',
        label: '标注蓝字',
        pageName: '文本标注样式',
        pageSizeMm: { width: 420, height: 297 },
        childCount: 1,
        placeholders: ['$文本'],
        variables: [
          { key: '$文本', label: '文本', defaultValue: '工艺标注蓝字', catalogCategory: null, align: 'left', verticalAlign: 'top', fontFamily: 'Microsoft YaHei', sizePt: 11, colorHex: '#2563eb' },
        ],
        staticSummary: { rects: 0, ellipses: 0, images: 0, curves: 0, texts: 0, others: 0 },
        previewColors: ['#2563eb'],
        sampleText: '工艺标注蓝字',
      },
    ],
  }

  const getWindowStatus = () => ({
    connected: connState === 'connected',
    doc,
    lastFields: MaterialFieldsSchema.parse({}),
    lastNumber: '01',
    lastStyleId,
    lastHiddenKeys,
    lastValues,
    updatedAt,
  })

  rpc.mockImplementation(async (action: string, input: Record<string, unknown>) => {
    if (action === 'tracedraw.status') {
      return { executable: 'C:/TraceDraw/tracedraw.exe', connection: { state: connState } }
    }
    if (action === 'tracedraw.window.status') return getWindowStatus()
    if (action === 'tracedraw.styles.list') return stylesResponse
    if (action === 'tracedraw.catalog.get') {
      return {
        defaultOptions: [
          { id: 'opt-1', category: 'material', label: '10mm 安迪板', value: '10mm 安迪板', description: '', sortOrder: 1, createdAt: 1, updatedAt: 1 },
        ],
        defaultTemplates: [],
        projectOptions: [],
        projectTemplates: [],
      }
    }
    if (action === 'tracedraw.batch.preview') {
      return { revision: 'a'.repeat(64), width: 100, height: 50, frameWidth: 90, frameHeight: 40, positions: [{ x: 5, y: 5 }] }
    }
    if (action === 'tracedraw.batch.generate') return { id: 'task-1' }
    if (action === 'tracedraw.template.write') {
      connState = 'connected'
      const mode = input.mode as 'new' | 'update'
      const styleId = String(input.styleId)
      const values = input.values as Record<string, string | null>
      const isInPlace = mode === 'update' && Boolean(doc?.isSafeScratch) && lastStyleId === styleId
      doc = {
        file: 'C:/LocalFolio/cache/staging-1.tdraw',
        title: 'LocalFolio 模板草稿',
        isUnsaved: false,
        totalObjects: 1,
        hasMaterialFrame: true,
        hasAnyFolioGroup: true,
        groupNames: ['LF_MATERIAL_FRAME'],
        isSafeScratch: true,
        pageSizeMm: { width: 420, height: 297 },
      }
      lastStyleId = styleId
      lastHiddenKeys = Object.entries(values).filter(([, v]) => v === null).map(([k]) => k)
      lastValues = Object.fromEntries(Object.entries(values).filter((e): e is [string, string] => typeof e[1] === 'string'))
      updatedAt = Date.now()
      return {
        createdNewTab: !isInPlace,
        method: isInPlace ? 'in-place' : 'lossless-clone',
        status: getWindowStatus(),
      }
    }
    if (action === 'tracedraw.text.insert') {
      connState = 'connected'
      doc = {
        file: 'C:/LocalFolio/cache/staging-2.tdraw',
        title: 'LocalFolio 模板草稿',
        isUnsaved: false,
        totalObjects: 1,
        hasMaterialFrame: false,
        hasAnyFolioGroup: true,
        groupNames: ['LF_QUICK_TEXT_1'],
        isSafeScratch: true,
        pageSizeMm: { width: 420, height: 297 },
      }
      return { createdNewTab: true, method: 'lossless-clone', status: getWindowStatus() }
    }
    throw new Error(`Unexpected action: ${action}`)
  })

  return render(
    <SidebarProvider>
      <TraceDrawProvider forms={createMaterialFormsService()} tableEditor={{ Editor: TableEditor }}>
        <div className="flex">
          <TraceDrawSidebar appId="tracedraw.workbench" frame={dummyFrame} />
          <TraceDrawMain appId="tracedraw.workbench" frame={dummyFrame} />
          <TraceDrawRightPanel appId="tracedraw.workbench" frame={dummyFrame} />
          <TraceDrawStatusBar appId="tracedraw.workbench" frame={dummyFrame} />
        </div>
      </TraceDrawProvider>
    </SidebarProvider>,
  )
}

describe('TraceDraw variable-driven lossless workspace', () => {
  it('pastes a table, matches columns, and sends only selected rows to generation', async () => {
    const view = fixture(true)
    fireEvent.click(await view.findByRole('button', { name: '批量生成' }))
    fireEvent.paste(view.getByLabelText('粘贴表格'), {
      clipboardData: { getData: () => '标题\t序号\n甲\t001\n乙\t002' },
    })
    fireEvent.click(view.getByLabelText('选择第 1 行'))
    fireEvent.change(view.getByLabelText('第 2 行 标题'), { target: { value: '编辑后的标题' } })
    const generate = view.getByRole('button', { name: '生成单页图稿' }) as HTMLButtonElement
    await waitFor(() => expect(generate.disabled).toBe(false))
    fireEvent.click(generate)
    await waitFor(() => expect(rpc).toHaveBeenCalledWith(
      'tracedraw.batch.generate',
      expect.objectContaining({
        records: [{ rowNumber: 2, values: { $标题: '编辑后的标题', $序号: '002', $规格: '材质 | 工艺' } }],
      }),
      expect.anything(),
    ))
  })

  it('renders dynamic variable form, supports catalog picking, visibility toggle, and lossless template writes', async () => {
    const view = fixture(false)
    await waitFor(() => expect(view.getByRole('radio', { name: /醒目红/ })).toBeTruthy())

    // Dynamic category discovered from style library
    expect(view.getByRole('button', { name: /工作证/ })).toBeTruthy()
    expect(view.getByText(/动态图片变量替换/)).toBeTruthy()

    // Switch style to 醒目红 -> form updates dynamically to $标题 + $材质 (and hides $序号/$规格)
    fireEvent.click(view.getByRole('radio', { name: /醒目红/ }))
    await waitFor(() => expect(view.getByLabelText('材质')).toBeTruthy())
    expect(view.queryByLabelText('序号')).toBeNull()

    // Pick from shared catalog dropdown & fill title
    fireEvent.change(view.getByLabelText('材质词库筛选'), { target: { value: '10mm 安迪板' } })
    fireEvent.change(view.getByLabelText('标题'), { target: { value: '无损红标物料' } })
    fireEvent.click(view.getByRole('button', { name: '新建空白页并写入（100% 无损）' }))

    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        'tracedraw.template.write',
        expect.objectContaining({
          mode: 'new',
          styleId: 'TPL_MATERIAL_醒目红',
          values: { $标题: '无损红标物料', $材质: '10mm 安迪板' },
        }),
        expect.anything(),
      ),
    )
    await waitFor(() => expect(view.getByRole('status').textContent).toContain('100% 无损克隆样式组'))

    // In-place update on same staging tab
    fireEvent.change(view.getByLabelText('标题'), { target: { value: '原地改字' } })
    fireEvent.click(view.getByRole('button', { name: '原地更新当前空白页文字' }))
    await waitFor(() => expect(view.getByRole('status').textContent).toContain('原地无损更新'))
  })

  it('switches to custom category and filters variables cleanly', async () => {
    const view = fixture(true)
    await waitFor(() => expect(view.getByRole('button', { name: /工作证/ })).toBeTruthy())

    fireEvent.click(view.getByRole('button', { name: /工作证/ }))
    await waitFor(() => expect(view.getByLabelText('姓名')).toBeTruthy())
    expect(view.getByLabelText('部门')).toBeTruthy()

    // Filter variables by search
    fireEvent.change(view.getByLabelText('筛选变量'), { target: { value: '姓名' } })
    expect(view.getByLabelText('姓名')).toBeTruthy()
    expect(view.queryByLabelText('部门')).toBeNull()

    // Switch to quick-text and trigger right-click
    fireEvent.click(view.getByRole('button', { name: /右键添加文本/ }))
    await waitFor(() => expect(view.getByLabelText('右键定位画布')).toBeTruthy())
    fireEvent.contextMenu(view.getByLabelText('右键定位画布'))
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('tracedraw.text.insert', expect.anything(), expect.anything()))
  })
})
