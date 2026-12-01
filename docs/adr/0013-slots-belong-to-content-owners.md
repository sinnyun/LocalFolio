# 功能插槽归内容所有者，框架只管区域几何

需要一种「功能插件往工作区里加一块东西」的机制时，最诱人的做法是给 `@folio/base-frame-ui` 加区域级 slot 数组，让任意插件往左/中/右/底四区追加面板。

不做。理由已经在 [ADR-0003](0003-shell-owns-window-and-workspace-frame-owns-app-regions.md) 里定过：外壳拥有窗口级与工作区级的一切，框架拥有一个 app **内部的区域几何**，内容不归它。往框架里塞业务插槽会让框架知道「文件」「项目」「画板」这些词，而它今天的全部知识只是「四个区、可折叠、可拖宽、几何记忆」。

## 决定

插槽由**拥有该区域内容的那一方**提供：

| 内容 | 所有者 | 插槽 |
|---|---|---|
| 项目库的四区 | `workspace-projects-ui` | `ctx.folioProjects.registerExtension`（10 个 `render*` 钩子） |
| 文件浏览面 | `base-files-ui` | `ctx.folioFiles.registerExtension`（工具条 / 横幅 / 检查器 / 底区 / 卡片徽标 / 右键菜单） |

形状统一成：

```ts
interface SomeUiExtension {
  readonly id: string
  readonly order?: number          // 缺省 100
  renderXxx?(ctx: XxxContext): React.ReactNode
  getXxxActions?(ctx: XxxContext, target: T): readonly XxxContextMenuAction[]
}
```

实现统一成：`Map<id, ext>` + 按 `order ?? 100` 再按 `id` 排序出快照 + `useSyncExternalStore` 订阅 + 注销时**只当 Map 里仍是该实例才删**（同 id 后注册者胜出，先注册者的 disposer 变成 no-op）。

## Consequences

- 框架代码里永远不出现业务名词。`FrameAppDefinition` 除四区组件与 `Provider` 外不再有第三类插入点。
- 新增一种界面能力时，第一个问题固定是「谁拥有这块内容」，而不是「塞进框架哪个数组」。
- 没有注册任何扩展时，六处渲染点的 DOM 与没有这个机制时**完全一致**（`FilesExtensionSlot` 直接返回 `null`）。
- 每个扩展的渲染包在独立的错误边界里：一个扩展崩掉只丢它自己那一块，不会把整个文件浏览面刷成白屏。

## 违反信号

- `base-frame-ui` 目录里出现 `files` / `projects` / `canvas` 之类的业务词。
- 有人给 `FrameAppDefinition` 加第四个可注册数组（`toolbarItems?` 之类）。
- 某个插件绕过注册表，直接 import 另一个工作区的组件来「加一个按钮」。
