# @folio/workspace-tracedraw-host

通过 DSH `mcpManager` 管理独立 `tracedraw.exe --mcp` 进程，经 `tools.execute` 执行官方工具。没有独立 CLI 绘图分支，不接管前台图稿。

## 文件流程

`tracedraw.materials.generate({rootDir,name,fields,number})` 在已存在的保存位置内创建带随机后缀的物料文件夹，通过 `new_document`、`run_script`、`save` 写入 A3 横向图稿 `material.tdraw` 和版本化 `material.json`。

`tracedraw.projects.import({directory})` 验证并打开该文件夹。`tracedraw.materials.update({id,fields,number})` 在原文件夹内备份图稿与 JSON，重新打开原图稿，替换本物料 ID 对应的分组，保留其他对象，保存临时图稿后发布。原文件或 JSON 在执行期间被其他程序修改时拒绝覆盖，临时结果保留。JSON 写入失败会尝试恢复原图稿备份。

备份采用 `material.backup-<timestamp>-<id>.tdraw/.json`，失败现场和临时图稿保留，不自动清理。程序中断或磁盘故障时可由备份恢复；没有跨进程文件锁或断电事务保证。

## 动作与依赖

- `tracedraw.status`、`connect`、`detect`、`pickExecutable`：程序路径与引擎状态。检测只读取已运行 TraceDraw 的程序路径。
- `tracedraw.projects.list/select/import/reveal/openDrawing`：最近物料文件夹、选择、导入、在系统中打开。`openDrawing` 通过 `folioNative.openPath(path, { executable })` 使用已保存的 TraceDraw 程序路径，避免依赖系统文件关联。
- `tracedraw.catalog.*`：使用 `folioMaterialCatalog.forWorkspace('tracedraw')`；全局目录共用，项目以物料 ID 隔离。
- `tracedraw.pickFolder`：复用本机文件夹选择器。

依赖 `folioRuntime`、`folioStorage`、`folioMaterialCatalog`、`folioFs`、`folioNative`、`folioTasks`、`mcpManager`、`tools`。连接、生成、保存接入任务监控；文档操作串行。这些操作为不可暂停的原子任务，不提供自动重试，失败后可手动重试。

图形脚本生成 420 × 297 mm 外框、顶部标题栏、序号、可选项目名和规格信息；文本以 JSON 编码传入，生成对象组成带物料 ID 的分组。

插件内部只保存程序设置和文件夹指针（`folioStorage` 命名空间）。图稿、JSON、备份与临时图稿全部在物料文件夹内。窗口已打开的图稿需要重新打开才能显示保存后的修改。
