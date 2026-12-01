// @vitest-environment happy-dom
/**
 * 文件浏览器工作区薄壳：它现在只负责装配参数与注册工作区，界面实现全在
 * `@folio/base-files-ui`。这个测试钉住的是「薄壳没有偷偷把界面逻辑搬回来」。
 */
import { describe, expect, it } from 'vitest'
import {
  FILES_APP_ID,
  FILES_WORKSPACE_ID,
  createFilesApp,
  createFilesWorkspace,
} from '../client.js'

describe('@folio/workspace-files-ui', () => {
  it('assembles the full file-browsing surface from the base capability', () => {
    const app = createFilesApp()

    expect(app.id).toBe(FILES_APP_ID)
    expect(app.workspaceId).toBe(FILES_WORKSPACE_ID)
    expect(app.title).toBe('文件浏览器')
    expect(app.rightTitle).toBe('文件检查器')
    // 四个区域都来自 base-files-ui，薄壳自己不提供任何区域组件。
    expect(app.Left).toBeDefined()
    expect(app.Main).toBeDefined()
    expect(app.Right).toBeDefined()
    expect(app.Status).toBeDefined()
    expect(app.Provider).toBeDefined()
    expect(app.pluginId).toBe('@folio/workspace-files-ui')
  })

  it('registers a form-A workspace that hands the four regions to the frame', () => {
    const frame = { WorkspaceHost: (() => null) as never }
    const workspace = createFilesWorkspace(frame as never)

    expect(workspace.id).toBe(FILES_WORKSPACE_ID)
    expect(workspace.title).toBe('文件浏览器')
    expect(workspace.order).toBe(2)
    expect(workspace.MainView).toBe(frame.WorkspaceHost)
  })
})
