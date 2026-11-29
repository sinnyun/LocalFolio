import type { Context } from '@deepseek-ai/cordis'
import { Button } from '@folio/base-ui-kit/client'
import { ShieldCheck } from 'lucide-react'
import { EnvCheckPanel } from './EnvCheckPanel.js'

export const name = 'base-env-check-ui'
export const inject = ['folioShell'] as const

const PANEL_ID = 'envcheck.dependencies'

function EnvCheckIcon({ size = 14 }: { readonly size?: number }): React.ReactElement {
  return <ShieldCheck size={size} aria-hidden="true" />
}

/**
 * 环境依赖检测只以悬浮面板形态存在：它是跨工作区的排障入口，
 * 不该占一个工作区位置，也不参与四区布局。
 */
export function apply(ctx: Context): void {
  ctx.effect(() => {
    const shell = ctx.folioShell

    const disposePanel = shell.registerFloatingPanel({
      id: PANEL_ID,
      title: '本地依赖检测',
      pluginId: '@folio/base-env-check-ui',
      defaultWidth: 780,
      defaultHeight: 580,
      minWidth: 520,
      minHeight: 360,
      Component: EnvCheckPanel,
    })

    const disposeCaption = shell.registerCaptionAction({
      id: 'envcheck.toggle',
      order: 25,
      Component: () => (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-6 w-6 shrink-0"
          title="本地依赖检测"
          aria-label="本地依赖检测"
          onClick={() => shell.toggleFloatingPanel(PANEL_ID)}
        >
          <EnvCheckIcon />
        </Button>
      ),
    })

    return () => {
      disposeCaption()
      disposePanel()
    }
  }, 'base-env-check-ui: dependency check floating panel & caption action')
}

export default { name, inject, apply }
export { EnvCheckPanel } from './EnvCheckPanel.js'
