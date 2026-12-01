# @folio/workspace-tracedraw-host

通过 DSH `mcpManager` 启动 `tracedraw.exe --mcp-window`，经 `tools.execute` 与运行中的 TraceDraw 桌面窗口通信，并提供「`$` 变量驱动的 100% 无损 `.tdraw` 样式库引擎」。

## `.tdraw` 样式库与无损克隆（`style-library.ts`）

- **自动分类与变量扫描**：
  - 顶层编组名按 `TPL_<分类>_<样式名>` 归类（`TPL_MATERIAL_*` 归入物料模板、`TPL_TEXT_*` 供右键添加文本使用，其余如 `TPL_工作证_访客横版` 自动暴露为新分类）。
  - 组内以 `$` 开头的文本图层（如 `$标题`、`$材质`、`$姓名`）自动提取为可编辑变量，同时向下兼容 `LF_*` 命名；命中 `标题`/`材质`/`工艺`/`尺寸`/`数量`/`备注` 时自动关联全局物料词库。
  - 其余不带 `$` 的矩形、椭圆、图片 `blobs`、曲线、渐变、特效与固定文本一律作为静态设计元素 100% 无损保留。
- **双路径无损写入**：
  - **100% 无损克隆（`buildLosslessTemplateDocument`）**：首次写入、切换样式、变更变量显隐或当前页为受保护项目文件时，直接深拷贝样式组及文档 `blobs`/`defaults`/`metadata`，仅替换/移除目标变量文本节点，写入插件缓存 `staging-*.tdraw` 并经 `--mcp-window` `open` 打开新标签页，完整保留右对齐、垂直居中、图片与所有自定义元素。
  - **原地无损更新（`buildInPlaceTextUpdateScript`）**：同样式同结构在安全草稿页多次改字时，直接通过 `shape.Text = ...` 原地替换，不改变任何对齐或静态图层，支持 `Ctrl+Z` 撤销。

## 动作与依赖

- `tracedraw.template.write`：通用无损模板写入与原地更新入口。
- `tracedraw.materials.write` / `tracedraw.text.insert`：兼容物料模板与右键添加文本写入。
- `tracedraw.styles.{list,setPath,pickLibrary,openLibrary,resetDefault}`：样式库列表、路径切换与优先在前台窗口内打开编辑。
- `tracedraw.window.{status,newBlank}`：窗口活动页保护校验与新建空白页。
- 依赖 `folioRuntime`、`folioStorage`、`folioMaterialCatalog`、`folioNative`、`folioTasks`、`mcpManager`、`tools`。
