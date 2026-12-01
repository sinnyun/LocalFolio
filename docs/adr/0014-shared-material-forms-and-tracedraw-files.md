# 共享物料目录、表单和 TraceDraw 实时空白页工作区

物料选项、模板和填写表单由 VectorCraft 物料工作区与 TraceDraw 工作区共同使用。绘图与文件操作由各工作区负责，通用表单只收集数据。

## 决定

- `base-material-forms-host` 提供 `folioMaterialCatalog.forWorkspace(workspaceId)`。全局选项与模板共用一份 JSON；项目桶使用工作区 ID 和项目 ID 联合标识。
- `base-material-forms-ui` 通过 `folioMaterialForms` 提供 `DataManager`、`Form` 两个 React 组件。消费方提供目录绑定与模板操作回调。
- 类型、Zod schema 与规格文字格式化放在 `base-contract/material-forms`。通用层不引用 VectorCraft 页面、TraceDraw 绘图或工作区上下文。
- VectorCraft 继续保留现有文件与页面管理。TraceDraw 工作区不再在本地磁盘创建或维护 `.tdraw` 文件与备份，而是通过 `tracedraw.exe --mcp-window` 直接连接用户正在运行的 TraceDraw 桌面窗口。

TraceDraw 绘图统一经 DSH `mcpManager` 启动 `tracedraw.exe --mcp-window`，工具调用交给 DSH `tools.execute`。前提是用户在 TraceDraw 中开启「选项 → 全局 → 常规 → 允许本机 AI 代理编辑当前打开的图稿」。

`workspace-tracedraw-host` 通过 `createTraceDrawWindowService` 维护窗口安全保护策略：
- 写入前先通过 `document_info` 检查当前活动标签页：
  - 若当前页为**已保存文件（`file !== null`）**——包括用户把之前新建的空白页保存后变成了命名文件——或为用户自行绘制且非 `LocalFolio 模板草稿` 的图稿，**绝不原地修改**，自动调用 `new_document` 新建未保存空白 A3 页后再写入。
  - 仅当当前页未保存（`file === null`）且属于 `LocalFolio 模板草稿`、空页或含 `LF_*` 分组时，允许在 `update` 模式下原地仅替换对应分组、保留其余内容。
- 对外预留通用 `writeTemplate({ mode, script, widthMm, heightMm, title, patchState })` 能力，供后续快速排版卡片、工作证等模板功能复用。

## 数据边界与迁移

全局目录位于 `folioStorage.forPlugin('base-material-forms-host')`。首次使用读取旧 `workspace-materials-host/data/catalog.json`，保留源文件和备份，原项目桶归入 `materials` 工作区。已有共享目录时不再导入旧文件。损坏与未来版本报错，不用默认值覆盖用户内容。

TraceDraw 程序路径（`settings.json`）与最近一次表单状态（`window-state.json`）位于 `folioStorage.forPlugin('workspace-tracedraw-host')` 的 `data/` 目录；不保存任何 `.tdraw` 图稿或备份文件。是否保存图稿完全由用户在 TraceDraw 窗口内自行决定。

## 后果

两个工作区的全局物料数据即时共享。TraceDraw 写入与更新直接在当前窗口新建的空白页中完成，画面实时可见并原生支持 `Ctrl+Z` 撤销，彻底消除了独立 `--mcp` 进程下的文件锁冲突、手工复制与磁盘备份冗余，同时保证正在编辑或已保存的项目文件绝对安全。
