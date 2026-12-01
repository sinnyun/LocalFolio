# 物料基础能力与 TraceDraw 实施

已按用户批准的共享数据方案实施。最终文件流程按用户后续指示调整：统一 MCP，在独立物料文件夹生成，后续修改留在原文件夹。未添加 tracedraw-cli 绘图分支。

- 已完成：共享物料目录迁移、工作区与项目作用域隔离、VectorCraft 消费方切换、共用 React 表格与表单。
- 已完成：TraceDraw MCP 适配、A3 原生脚本、独立文件生成、文件夹导入、原文件更新与同目录备份。
- 已验证：目录迁移与作用域、共用组件、文件成功/失败/外部改写路径、真实 TraceDraw MCP 文件往返；隔离工作台与最终全量门禁见本地验收记录。

架构与使用说明见 `docs/adr/0014-shared-material-forms-and-tracedraw-files.md` 及四个插件的 `docs/DETAIL.md`。
