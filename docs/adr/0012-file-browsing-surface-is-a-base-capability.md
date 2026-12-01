# 文件浏览面是通用能力，由 `base-files-ui` 以 `/client` 库形态提供

「进行中项目」工作区需要和文件浏览器**一模一样**的中区、右区、底区：双栏、集合视图、卡片、检查器、操作对话框、右键菜单、拖拽。此前这套实现整体关在 `workspace-files-ui` 里，只有一个 `createFilesApp()` 出口，没有组件出口。

三条路都试过为什么不行：

- **让第二个工作区 import `workspace-files-ui`**：AGENTS.md 禁止跨插件直接 import。而且它会让两个工作区之间出现一条没人管的耦合边。
- **把界面通过 Cordis service 暴露**：`ctx.folioFrame.WorkspaceHost` 确实这么干，但它传的是「一个已经成型的 `MainView`」。文件浏览面要往外传的是**十几个组件加一份四区装配逻辑**，走 service 就得在契约层再定义一遍它们的 props——多一层转发，零收益。
- **复制一份**：这正是要避免的。文件浏览器的每一次改动都得手工同步到第二个工作区，漏一次就是「两个工作区行为不一样」。

## 决定

把实现搬到 `@folio/base-files-ui`，照 `@folio/base-collection-ui` 的做法，以 `dsh.client.external` + `@folio/base-files-ui/client` **直接 import 的库形态**提供：

- `createFilesFrameApp({ workspaceId, left, features })` 装配四区；
- 九个 `src/entries/*` 模块声明能力边界，`client.tsx` 统一再导出；
- 工作区通过 `features` **挑选**能力，通过 `left` 替换左栏——左栏是两个工作区唯一的分叉点；
- 只服务某一个工作区的补充走 `ctx.folioFiles.registerExtension`（运行期注册，不参与打包）。

## Consequences

- 文件浏览器新增中区 / 右区 / 底区功能时，进行中项目工作区**自动获得**。这不是约定，是同一份代码。
- 卡片、工具栏、检查器**禁止复制**。第二个工作区需要不一样的地方，先问「这是不是应该参数化」。
- `base-files-ui` 不得注册任何工作区。它是 `base-*`，语义是「能力」，注册工作区会让 `workspace-*` 这个前缀失去意义。
- 左栏的差异由 `left` 参数承担，所以「文件浏览器加了一个左栏分区」不会自动出现在进行中项目里——这是想要的效果。

## 违反信号

- 仓库里出现第二份 `FileEntryCard` 或第二套四视图几何。
- `workspace-active-ui` 里出现目录列表实现（它应该只有项目下拉与项目树）。
- 有人把 `base-files-ui` 改成 service 转发壳。
- 有人往 `base-files-ui` 里加「如果工作区是 active-projects 就……」这类分支——那说明该参数化或者该走注册表。
