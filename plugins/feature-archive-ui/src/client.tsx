import type { Context } from '@deepseek-ai/cordis'
import { openDependencyCheckPanel } from '@folio/base-contract'
import { createArchiveProjectsExtension } from './archive-extension.js'

export const name = 'feature-archive-ui'
export const inject = ['folioProjects', 'folioShell'] as const

export function apply(ctx: Context): void {
  ctx.effect(() => {
    // 引擎的安装与路径配置归「本地依赖检测」面板，这里只保留跳转。
    const extension = createArchiveProjectsExtension({
      openDependencyCheck: () => openDependencyCheckPanel(ctx.folioShell),
    })
    return ctx.folioProjects.registerExtension(extension)
  }, 'feature-archive-ui: register archive extension onto folioProjects')
}

export { createArchiveProjectsExtension } from './archive-extension.js'
export { resetArchiveStoreForTests } from './archive-store.js'
export * from './types.js'
export default { name, inject, apply }
