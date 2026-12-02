import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

const setupFiles = ['plugins/base-shell-ui/src/__tests__/react18-setup.ts']

/**
 * 测试分成两个 project，原因是两类的成本结构完全不同：
 *
 * - `server`：Host / 契约 / 纯逻辑测试，node 环境，几乎不吃渲染栈，可以高并发。
 * - `ui`：`.test.tsx` 全部声明 `@vitest-environment happy-dom`，每个文件要拉起重 React + Radix
 *   模块图（单文件启动约 2s）。按 CPU 核数一起铺开时会在 Windows 上互相争抢，
 *   把 1s 级的界面测试顶到 5s 默认超时，出现与代码无关的假失败。
 *
 * 拆开后后端测试能用满核数，界面测试限并发 + 放宽超时，总耗时和稳定性同时改善。
 * 注意：不要关 isolate —— 界面测试依赖每个文件重置的模块状态（HMR 单例测试尤其如此）。
 */
export default defineConfig({
  resolve: {
    alias: {
      'react/jsx-runtime': path.resolve(rootDir, 'node_modules/react/jsx-runtime.js'),
      'react/jsx-dev-runtime': path.resolve(rootDir, 'node_modules/react/jsx-dev-runtime.js'),
      'react-dom/client': path.resolve(rootDir, 'node_modules/react-dom/client.js'),
      'react-dom': path.resolve(rootDir, 'node_modules/react-dom/index.js'),
      react: path.resolve(rootDir, 'node_modules/react/index.js'),
      '@folio/base-ui-kit/client': path.resolve(rootDir, 'plugins/base-ui-kit/src/client.tsx'),
      '@folio/base-ui-kit': path.resolve(rootDir, 'plugins/base-ui-kit/src/client.tsx'),
      '@folio/base-collection-ui/client': path.resolve(rootDir, 'plugins/base-collection-ui/src/client.tsx'),
      '@folio/base-collection-ui': path.resolve(rootDir, 'plugins/base-collection-ui/src/client.tsx'),
      '@folio/base-tasks-ui/client': path.resolve(rootDir, 'plugins/base-tasks-ui/src/client.tsx'),
      '@folio/base-tasks-ui': path.resolve(rootDir, 'plugins/base-tasks-ui/src/client.tsx'),
      '@folio/base-metadata-ui/client': path.resolve(rootDir, 'plugins/base-metadata-ui/src/client.tsx'),
      '@folio/base-metadata-ui': path.resolve(rootDir, 'plugins/base-metadata-ui/src/client.tsx'),
      '@folio/base-files-ui/client': path.resolve(rootDir, 'plugins/base-files-ui/src/client.tsx'),
      '@folio/base-files-ui/client/pane': path.resolve(rootDir, 'plugins/base-files-ui/src/entries/pane.ts'),
      '@folio/base-files-ui/client/left-nav': path.resolve(rootDir, 'plugins/base-files-ui/src/entries/left-nav.ts'),
      '@folio/base-files-ui/client/cards': path.resolve(rootDir, 'plugins/base-files-ui/src/entries/cards.ts'),
      '@folio/base-files-ui/client/inspector': path.resolve(rootDir, 'plugins/base-files-ui/src/entries/inspector.ts'),
      '@folio/base-files-ui/client/ops': path.resolve(rootDir, 'plugins/base-files-ui/src/entries/ops.ts'),
      '@folio/base-files-ui/client/search': path.resolve(rootDir, 'plugins/base-files-ui/src/entries/search.ts'),
      '@folio/base-files-ui/client/menus': path.resolve(rootDir, 'plugins/base-files-ui/src/entries/menus.ts'),
      '@folio/base-files-ui/client/drag': path.resolve(rootDir, 'plugins/base-files-ui/src/entries/drag.ts'),
      '@folio/base-files-ui/client/status': path.resolve(rootDir, 'plugins/base-files-ui/src/entries/status.ts'),
      '@folio/base-files-ui': path.resolve(rootDir, 'plugins/base-files-ui/src/client.tsx'),
      '@': path.resolve(rootDir, 'plugins/base-ui-kit/src'),
    },
    dedupe: ['react', 'react-dom'],
  },
  test: {
    globals: false,
    projects: [
      {
        test: {
          name: 'server',
          include: ['libs/*/src/**/*.test.ts', 'plugins/*/src/**/*.test.ts', 'tests/workspaces/*.test.ts'],
          environment: 'node',
          setupFiles,
          maxWorkers: 10,
          testTimeout: 10_000,
          server: {
            deps: {
              inline: [/zustand/, /react-resizable-panels/, /@radix-ui/, /lucide-react/],
            },
          },
        },
      },
      {
        test: {
          name: 'ui',
          include: ['libs/*/src/**/*.test.tsx', 'plugins/*/src/**/*.test.tsx', 'tests/workspaces/*.test.tsx'],
          environment: 'happy-dom',
          setupFiles,
          maxWorkers: 10,
          testTimeout: 15_000,
          server: {
            deps: {
              inline: [/zustand/, /react-resizable-panels/, /@radix-ui/, /lucide-react/],
            },
          },
        },
      },
    ],
  },
})
