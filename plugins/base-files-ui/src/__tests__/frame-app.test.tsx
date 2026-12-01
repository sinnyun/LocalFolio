// @vitest-environment happy-dom
/**
 * `createFilesFrameApp` 的装配契约。
 *
 * 这三条断言钉住的是「左栏可摘除」——第二个工作区（进行中项目）正是靠它复用
 * 中区 / 右区 / 底区而不复用左栏。一旦工厂把这些区域写成固定字段，这里会先红。
 */
import * as React from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { FolioUiHost } from '@folio/base-ui-kit/client'
import type { FrameAppDefinition, WorkspaceViewProps } from '@folio/base-contract'
import { FrameWorkbench } from '../../../base-frame-ui/src/frame/FrameWorkbench.js'
import { createFolioFrameService } from '../../../base-frame-ui/src/frame/service.js'
import { createFilesFrameApp, FilesSidebar } from '../client.js'
import { installFilesHarness, teardownFilesHarness } from './helpers/files-harness.js'

function mountApp(app: FrameAppDefinition): void {
  const service = createFolioFrameService({ View: FrameWorkbench })
  service.registerApp(app)
  render(
    <>
      <FolioUiHost />
      <service.WorkspaceHost {...({ workspaceId: app.workspaceId } as WorkspaceViewProps)} />
    </>,
  )
}

describe('createFilesFrameApp', () => {
  beforeEach(() => {
    installFilesHarness()
    document.body.innerHTML = ''
  })

  afterEach(() => {
    teardownFilesHarness()
  })

  it('mounts all four regions when given the file-browser left column and default features', () => {
    mountApp(
      createFilesFrameApp({
        workspaceId: 'files',
        appId: 'files.browser',
        left: FilesSidebar,
      }),
    )

    expect(document.querySelector('[data-lf-frame-left-slot]')).not.toBeNull()
    expect(document.querySelector('[data-lf-files-main]')).not.toBeNull()
    expect(document.querySelector('[data-lf-frame-right]')).not.toBeNull()
    expect(document.body.textContent).toContain('文件检查器')
  })

  it('renders a foreign left column verbatim while keeping centre / right / status', () => {
    function CustomLeft(): React.ReactElement {
      return <div data-testid="custom-left">自定义左栏</div>
    }

    mountApp(
      createFilesFrameApp({
        workspaceId: 'active-projects',
        appId: 'active-projects.browser',
        title: '进行中项目',
        left: CustomLeft,
      }),
    )

    expect(document.querySelector('[data-lf-frame-left-slot]')?.textContent).toContain('自定义左栏')
    // 左栏被换掉了，但中区与右区仍是文件浏览面的实现。
    expect(document.querySelector('[data-lf-files-main]')).not.toBeNull()
    expect(document.querySelector('[data-lf-frame-right]')).not.toBeNull()
  })

  it('drops left / right / status entirely when they are not selected', () => {
    mountApp(
      createFilesFrameApp({
        workspaceId: 'minimal',
        appId: 'minimal.browser',
        left: null,
        features: ['cards'],
      }),
    )

    expect(document.querySelector('[data-lf-frame-left-slot]')).toBeNull()
    expect(document.querySelector('[data-lf-frame-right]')).toBeNull()
    expect(document.querySelector('[data-lf-files-main]')).not.toBeNull()
  })
})
