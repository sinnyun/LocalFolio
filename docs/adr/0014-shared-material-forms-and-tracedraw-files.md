# 共享物料目录、表单和 TraceDraw 文件工作区

物料选项、模板和填写表单由 VectorCraft 物料工作区与 TraceDraw 工作区共同使用。绘图与文件操作由各工作区负责，通用表单只收集数据。

## 决定

- `base-material-forms-host` 提供 `folioMaterialCatalog.forWorkspace(workspaceId)`。全局选项与模板共用一份 JSON；项目桶使用工作区 ID 和项目 ID 联合标识。
- `base-material-forms-ui` 通过 `folioMaterialForms` 提供 `DataManager`、`Form` 两个 React 组件。消费方提供目录绑定与模板操作回调。
- 类型、Zod schema 与规格文字格式化放在 `base-contract/material-forms`。通用层不引用 VectorCraft 页面、TraceDraw 绘图或工作区上下文。
- VectorCraft 继续保留现有文件与页面管理。TraceDraw 只提供物料填写、生成文件、打开物料文件夹和保存修改。

TraceDraw 绘图统一经 DSH `mcpManager` 启动 `tracedraw.exe --mcp`，工具调用交给 DSH `tools.execute`。适配器不自建 MCP 传输层，不调用 `tracedraw-cli.exe`，也不连接正在编辑的窗口。

生成时在用户选择的位置创建独立文件夹，写入 `material.tdraw` 与 `material.json`。再次打开该文件夹后，保存修改先在同目录备份图稿与 JSON，通过 MCP 打开原图并替换指定名称的物料分组，保存到临时图稿，检查原文件未被外部修改后发布。图稿中的其他对象保留；JSON 发布失败时恢复图稿备份。此流程不提供跨进程文件锁或断电事务保证，备份用于恢复。

## 数据边界与迁移

全局目录位于 `folioStorage.forPlugin('base-material-forms-host')`。首次使用读取旧 `workspace-materials-host/data/catalog.json`，保留源文件和备份，原项目桶归入 `materials` 工作区。已有共享目录时不再导入旧文件。损坏与未来版本报错，不用默认值覆盖用户内容。

TraceDraw 程序路径和最近物料指针位于自己的插件命名空间；物料图稿、JSON、备份和临时图稿位于用户选择的物料文件夹。文件选择与打开复用 `folioNative`；JSON 写入复用 `folioFs.writeAtomicFile`。目录创建、备份和同目录发布使用 Node 异步文件 API，因为现有文件服务没有对应的排他创建及原子替换接口。

## 后果

两个工作区的全局物料数据即时共享，项目数据相互隔离。共用表单不触发绘图，工作区决定提交时机。TraceDraw 进程中的文档操作串行，新增文件与原文件修改采用同一条 MCP 路径。窗口内已打开的图稿需要重新打开才能显示磁盘上的更新。
