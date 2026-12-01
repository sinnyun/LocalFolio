# `@folio/base-files-ui` · 文件浏览面

LocalFolio 的**通用文件浏览界面**。它不注册任何工作区——注册工作区是 `workspace-files-ui`（文件浏览器）与 `workspace-active-ui`（进行中项目）的事。两个工作区共用这一份实现，所以中区 / 右区 / 底区的功能只写一次。

## 1. 装配入口

```ts
import { createFilesFrameApp } from '@folio/base-files-ui/client'

const app = createFilesFrameApp({
  workspaceId: 'active-projects',
  title: '进行中项目',
  left: MySidebar,          // 左栏整块替换；传 null 不要左区
  features: ['cards', 'inspector', 'ops', 'search', 'menus', 'drag', 'status'],
})
```

| 参数 | 作用 |
|---|---|
| `workspaceId` / `appId` | 框架按 `appId`（缺省 `${workspaceId}.browser`）记忆四区几何 |
| `left` | 左栏组件；缺省 `FilesSidebar`，传 `null` 表示不要左区 |
| `features` | 启用哪些能力，缺省全部。左栏不参与这个选择 |
| `getInteractions` | 习惯写 `() => ctx.get('folioInteractions')` |

`features` 的三个开关是**结构性**的：`inspector` 关掉 → 不注册右区、`rightTitle` 不设；`status` 关掉 → 不注册底区；`cards` 关掉 → 中区换成一句明确占位，不是白屏。`ops` / `search` / `menus` / `drag` 目前只预留了语义，逐点接线见 §7。

## 2. 能力边界（`src/entries/`）

| 模块 | 包含什么 | 谁用 |
|---|---|---|
| `pane` | `FilesMain`、`FilePane`、`FilePaneToolbar` | 两个工作区 |
| `left-nav` | `FilesSidebar`、收藏夹 / 标签 / 快捷文件夹管理器、`SidebarSection` | **只有**文件浏览器 |
| `cards` | `FileEntryCard`、`FileThumbnail`、条目交互 | 两个工作区 |
| `inspector` | `FilesInspector` | 两个工作区 |
| `ops` | `FileOpsDialogs`、`useFilesOps` | 两个工作区 |
| `search` | 递归搜索（目前并在 `useFilesNavigation` 里） | 两个工作区 |
| `menus` | 右键菜单解析（`useFilesSync`） | 两个工作区 |
| `drag` | 拖出会话与 `materialize` | 两个工作区 |
| `status` | `FilesStatus` | 两个工作区 |

> 为什么子入口不进 `package.json` 的 `exports`：DSH 的浏览器模块加载器按 `<包名>/client` 注册模块（`scripts/build.mjs` 的 `wrapClientBundle`），再下一层子路径不会被解析。所以 `src/entries/*` 是**源码层的边界**，运行时入口只有 `@folio/base-files-ui/client` 一个，`client.tsx` 统一再导出。

## 3. 左栏是唯一的分叉点

文件浏览器的左栏是「收藏夹 / 标签 / 快捷文件夹 / 驱动器 / 文件树」五个可折叠分区；进行中项目的左栏是「项目下拉 + 项目树」。所以左栏不做成参数化分区，而是整块替换。

工作区自己的左栏渲染在 `FilesProvider` **内部**，因此可以直接用这些 hook 驱动文件浏览面：

```ts
const actions = useFilesActions()
await actions.navigatePane('left', projectPath)   // 切项目时把左栏送到项目根
const leftPane = useFilesPane('left')             // 当前目录，用于高亮与「是否在项目外」
```

## 4. 扩展点：`ctx.folioFiles`

只对某一个工作区有意义的补充，运行期注册，不参与打包：

```ts
const files = ctx.folioFiles!
files.registerExtension({
  id: 'my-tools',
  order: 10,
  renderToolbarActions: ctx =>
    ctx.workspaceId === 'active-projects' ? <MyButtons ctx={ctx} /> : null,
})
```

可用钩子：`renderToolbarActions` / `renderBannerActions` / `renderInspectorSection` / `renderStatusItems` / `renderCardBadges` / `getFileContextMenuActions`。

`FilesUiExtensionContext` 提供 `workspaceId`、`currentPath`、`selectedPaths`、`notify`、`refreshCurrentPane`、`navigateTo`。

**已接线的渲染位**：中区工具条（仅左栏一侧渲染一次）、底区。
**尚未接线的渲染位**：横幅、检查器段、卡片徽标、条目右键菜单——API 已定形，等 `issues/04` 把 `use-files-sync` 与 `FileEntryRow` 拆开后再接。没有注册任何扩展时，所有渲染位都返回 `null`，DOM 与没有这个机制时完全一致。

每个扩展的渲染包在独立错误边界里：一个扩展崩掉只丢它自己那一块。

## 5. 状态与持久化

本包**不新增任何持久化**。视图偏好仍然是 `localStorage['folio.files.ui.v1']`、侧栏折叠仍然是 `localStorage['folio.files.sidebar.sections.v1']`；磁盘相关的一切在 `@folio/base-files-host`。

## 6. 与 Host 的分工

界面不持有磁盘事实：列目录、驱动器容量、分类、系统缩略图、媒体流、写操作、复制任务、收藏与标签落盘全在 `@folio/base-files-host`（见 [base-files-host DETAIL](../../base-files-host/docs/DETAIL.md)）。本包只负责调用与渲染。

## 7. 限制与边界

- **不注册工作区**。它是 `base-*`，语义是能力。
- **禁止复制**：第二个工作区需要不一样的卡片或工具栏时，先看能不能参数化，再看要不要走注册表。见 [ADR-0012](../../../docs/adr/0012-file-browsing-surface-is-a-base-capability.md)。
- `features` 是**装配期**配置，不支持运行期切换——运行期可变会让状态语义复杂化。
- 双栏是两栏各自的位置；扩展渲染位只在左栏侧渲染一次，避免双栏时出现两个同样的按钮。
- 副作用的超时不由本包管：所有 RPC 的 `AbortSignal` 由调用方（工作区 / 扩展）提供。

## 8. 验证

```powershell
pnpm test:plugin base-files-ui
```
