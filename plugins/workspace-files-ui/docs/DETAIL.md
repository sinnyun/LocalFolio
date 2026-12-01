# @folio/workspace-files-ui · 文件浏览器

文件浏览器工作区现在是一个**薄壳**：它只负责两件事——把装配参数交给 `@folio/base-files-ui`，然后注册工作区。

```ts
const app = createFilesFrameApp({
  workspaceId: 'files',
  appId: 'files.browser',
  title: '文件浏览器',
  subtitle: '本地文件与缩略图',
  left: FilesSidebar,          // 左栏沿用文件浏览器自己的五个分区
  // features 缺省 = 全部
})
frame.registerApp(app)
shell.registerWorkspace({ id: 'files', title: '文件浏览器', order: 2, MainView: frame.WorkspaceHost })
```

**界面实现、四区内容、集合视图、检查器、操作对话框、右键菜单、拖拽全部在 `@folio/base-files-ui`。** 这里的原文件已随 `0.3.0-alpha.24` 搬走，不要往这个包里加界面逻辑——加了就等于给「进行中项目」工作区做了第二个分叉。

- 界面与能力的说明见 [base-files-ui DETAIL](../../base-files-ui/docs/DETAIL.md)。
- 为什么这么拆见 [ADR-0012](../../../docs/adr/0012-file-browsing-surface-is-a-base-capability.md)。
- 磁盘侧能力见 [base-files-host DETAIL](../../base-files-host/docs/DETAIL.md)。
- 原有 18 个界面用例已随实现搬进 `base-files-ui`，一行未改；本包只保留 2 个薄壳用例（四区都来自基础能力、注册的是形态 A 工作区）。

```powershell
pnpm test:plugin workspace-files-ui
```
