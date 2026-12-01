# @folio/workspace-tracedraw-ui

注册 TraceDraw 工作区，使用 `folioFrame.WorkspaceHost` 承载物料表单。没有画板视图、页面缩略图或画布预览。

1. 选择 `tracedraw.exe`，连接独立 MCP 引擎。
2. 选择保存位置，填写物料表单或套用共享模板，点击「生成新物料文件」。系统创建独立文件夹，写入 `material.tdraw` 和 `material.json`，随后请求 TraceDraw 打开新图稿。打开失败保留生成结果并显示路径，可点击「打开图稿」重试。
3. 选择已有物料，或点击「打开物料文件夹」重新载入数据。填写后点击「保存物料修改」，修改写入原文件夹并保留备份。
4. 「打开图稿」使用已配置的 TraceDraw 程序打开图稿；「查看文件夹」打开其所在文件夹。图稿已经在窗口中打开时，保存后需重新打开以查看更新。

「物料数据管理」使用共用 `folioMaterialForms.DataManager`；填写区域使用共用 `Form`。全局选项与模板和 VectorCraft 物料工作区共用；项目选项与模板只属于当前 TraceDraw 物料。新建物料尚未生成时只使用全局目录。

依赖 `folioShell`、`folioFrame`、`folioMaterialForms`。连接、文件与绘图操作通过 Host RPC，界面不直接执行命令或读写磁盘。表单输入与绘图提交分开，输入时不会写入图稿。
