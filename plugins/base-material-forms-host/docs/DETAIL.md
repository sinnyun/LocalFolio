# @folio/base-material-forms-host

提供 `ctx.folioMaterialCatalog`：通过 `forWorkspace('materials' | 'tracedraw' | ...)` 获取作用域会话，管理全局和项目级物料选项与模板。数据契约见 `@folio/base-contract/material-forms`。

会话包含 `getCatalog`、选项/模板的增删改、复制、重置全局种子、`removeProject`。项目桶由工作区与项目 ID 联合定位；不同工作区的相同项目 ID 不会共享项目数据。每次写入广播 `material-forms` 失效事件。

依赖 `folioStorage`、`folioRuntime`。权威目录是本插件 `data/catalog.json`。首次使用时迁移旧物料工作区目录：保留条目 ID、排序与时间，保留源文件，并写入 `catalog.before-shared-*.json` 备份。已有共享目录时不重复迁移。旧文件损坏或版本超前时拒绝迁移。

不管理软件路径、图稿、页面或绘图脚本。详见 [ADR-0014](../../../docs/adr/0014-shared-material-forms-and-tracedraw-files.md)。
