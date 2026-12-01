# LocalFolio 插件架构审查、DSH 原生能力复用与工作台优化方案

> **日期**：2026-12-01  
> **基准版本**：LocalFolio（44 个插件包 + 1 个共享契约包） / 本机 DSH `0.2.2-rc.5`（含 338 个 `@deepseek-ai/*` 内置包、16 个官方可选扩展、2 个按需扩展）  
> **性质**：基于代码只读审计与 DSH `app.asar` 实测盘点的优化方案总纲；术语遵循 [`GLOSSARY.md`](../../GLOSSARY.md)。

---

## 一、背景与总体诊断

### 1.1 当前资产全貌

LocalFolio 当前包含 **44 个 DSH 插件**与 **1 个编译期契约库**：

- **基础能力插件（`base-*`，18 个）**：`base-storage-host`、`base-runtime-host`、`base-tasks-host`、`base-native-host`、`base-fs-host`、`base-eagle-host`、`base-thumbs-host`、`base-env-check-host`、`base-env-check-ui`、`base-files-host`、`base-files-ui`、`base-ui-kit`、`base-collection-ui`、`base-tasks-ui`、`base-metadata-ui`、`base-shell-ui`、`base-frame-ui`、`base-settings-ui`。
- **桥接插件（`bridge-*`，2 个）**：`bridge-dsh-interactions-ui`、`bridge-frame-test-ui`。
- **工作区插件（`workspace-*`，10 个）**：`workspace-files-ui`、`workspace-active-host` / `-ui`、`workspace-canvas-host` / `-ui`、`workspace-materials-host` / `-ui`、`workspace-projects-host` / `-ui`、`workspace-monitor-ui`。
- **功能插件（`feature-*`，8 个）**：`feature-archive-host` / `-ui`、`feature-canvas-eagle-host` / `-ui`、`feature-thumbs-eagle-host` / `-ui`、`feature-search-host` / `-ui`。
- **测试界面（`test-*`，6 个）**：`test-overview-host` / `-ui`、`test-gallery-ui`、`test-sidebar-ui`、`test-shadcn-admin-ui`、`test-studio-admin-ui`（隔离于 `bundles/test-suite`）。
- **契约库（`libs/base-contract`）**：23 个非测试文件、约 4,200 行。

### 1.2 做得好的标杆模式（应保留并推广）

1. **文件浏览面的组合复用（ADR-0012 标杆）**
   - `plugins/workspace-files-ui/src/client.tsx` 仅 73 行薄壳，直接调用 `createFilesFrameApp(...)` 装配四区。
   - `plugins/workspace-active-ui/src/client.tsx` 通过参数化替换左栏（`ActiveProjectsSidebar`），中区 / 右区 / 底区与文件浏览器共享同一份实现；工作区特有按钮通过 `ctx.folioFiles.registerExtension(...)` 按 `workspaceId` 隔离注入。
2. **领域无关的画板扩展点（`feature-*` 扩展标杆）**
   - `libs/base-contract/src/canvas.ts` 定义的 `CanvasLinkSourceProvider`（包含 `ownedMetaKeys`、`resolveLocalPaths`、`resolveExternalText` 及面板扩展槽）完全脱离 Eagle 专有模型，`plugins/workspace-canvas-ui` 内部零 `eagle` 逻辑；关闭 `feature-canvas-eagle-ui` 后画板核心功能完全不受影响。
3. **Host 底层能力与桌面交互桥接（ADR-0008）**
   - `base-storage-host`（按插件隔离 `%LOCALAPPDATA%\LocalFolio\plugins\<id>\`）、`base-runtime-host`（`/lf/*` RPC + SSE 与动作分级）、`base-tasks-host`（持久账本 + 暂停/继续/子项重试）、`base-native-host`、`base-thumbs-host` 与 `bridge-dsh-interactions-ui`（原生右键菜单 / 拖出 / 另存为与浏览器降级）职责清晰。

### 1.3 五类核心结构债摘要

1. **DSH 原生能力复用缺口**：进程托管、目录选择、打开外部程序、高速搜索、原子写、大文件上传、Office 渲染、快捷键系统等均在 DSH 中已有成熟内置实现，但多个插件仍各自手写 `spawn` / `fs.watch` / 递归遍历 / 分片上传，且仓库内已有的 [`docs/DSH-PLUGIN-REFERENCE.md`](../DSH-PLUGIN-REFERENCE.md) 未接入规则入口，导致持续“失联”。
2. **明确违反架构红线**：存在跨插件相对路径源码 `import`（`../../base-eagle-host/src/host.js`）、底座 `base-env-check-host` 反向硬编码所有上层功能插件、遗留测试插件 `bridge-frame-test-ui` 混在产品套件中。
3. **双向耦合与抽象泄漏**：`base-files-*` 渗入项目库 `/lf/projects/*` 路由与归档文案；`feature-archive-*` 与 `workspace-projects-*` 双向感知；`feature-thumbs-eagle-host` 强制依赖 `folioProjectsHost` 且前端硬调 `archive.project.rebuildThumbs`；`workspace-monitor-ui` 硬编码下游工作区结构。
4. **包粒度失衡与契约中心化**：`base-files-ui`（10,700+ 行）和 `base-files-host`（5,300+ 行、46 个动作）过胖且存在超 800 行文件；`base-metadata-ui`（638 行）过碎；`libs/base-contract` 混入大量具体工作区领域模型导致全仓编译期耦合；`workspace-projects-*` 内嵌 1,200+ 行 AI/LLM 代码尚未抽离。
5. **命名/清单漂移与工作台体验缺口**：`feature-search-*` 实质是形态 B 工作区；3 个工作区 `order: 6` 冲突；`default-manifest.ts` 的 `dependsOn` 与 `package.json` 多处不一致；物料工作区底栏未接入 `TaskStatusBar`、导出任务不可暂停/取消等。

---

## 二、文档治理：盘活 `docs/DSH-PLUGIN-REFERENCE.md`

仓库内已有 [`docs/DSH-PLUGIN-REFERENCE.md`](../DSH-PLUGIN-REFERENCE.md)（1,538 行、148 KB），完整梳理了本机 `0.2.2-rc.5` 与 `master 0.2.3-alpha.2` 双锚点、121 条 Seam、305 个可装载插件与 17 个官方组合包。但它长期未能指导开发，根因有四：

1. **在入口地图中失联**：[`AGENTS.md`](../../AGENTS.md) 的 `Docs map` 和 [`README.md`](../../README.md) 的 `文档索引` 均未列出该文件，新会话默认无法感知其存在。
2. **复用原则缺少强制查表门禁**：`AGENTS.md` 仅要求“优先复用 DSH 底层能力”，未绑定到 `DSH-PLUGIN-REFERENCE.md` §4 / §5 的核查动作，导致开发与审查时容易跳过。
3. **体量过大缺少“按需读法”**：§7 全量目录占近 600 行，直接通读性价比低，需要提示先读 §4（Seam 全景）与 §5（任务导向索引），命中后再 `grep` §7 并核对 `本机 ✓` 列。
4. **§5「任务导向索引」偏 Agent 会话视角，缺少工作台高频桌面能力**：缺少 `ctx.subprocess`、`ctx.officeKit`、`dsh-util-ripgrep`、`dsh-atomic-write`、`ctx.fileUpload`、`ctx.shortcuts`、`dsh-util-code-language` 等桌面文件工作台最常重复造轮子的索引行。

### 落地动作
- 在 `AGENTS.md`（`Docs map` 与 `Architecture & Reuse`）和 `README.md`（`文档索引`）补入 `docs/DSH-PLUGIN-REFERENCE.md` 链接与读取策略（先 §4/§5，再 grep §7 核对 `本机 ✓`）。
- 在 `AGENTS.md` 增加硬约束：**凡新增外部命令调用、文件/目录选择器、文档预览/缩略图、全文检索、定时调度、快捷键或浏览器大文件上传，必须先核对 DSH 原生能力表并说明复用或自建理由**。
- 在 `docs/DSH-PLUGIN-REFERENCE.md` §5 补齐上述 7 类桌面工作台高频能力行。

---

## 三、使用 DSH 原生能力优化现有实现与未来功能

基于对 `D:\deepseekharness\resources\app.asar`（DSH `0.2.2-rc.5`）的实盘核查，DSH 能力按**「应复用/替换」「自建合理保留」「未来借力」**三层划分。

### 3.1 DSH 已内置且存在重复造轮子的能力（优先替换）

| 能力域 | DSH 原生包 / 服务（默认状态） | DSH 提供能力 | LocalFolio 当前重复实现 | 优化方案 |
|---|---|---|---|---|
| **外部子进程托管** | `dsh-subprocess`（`ctx.subprocess`，**默认挂载**）+ `dsh-win32-process` | 进程组托管、Win32 Job Object（防止子进程树残留）、输出截断防爆（spill）、分级强杀与取消信号 | `feature-archive-host`（zpaq）、`feature-search-host`（es.exe）、`workspace-materials-host`（VectorCraft CLI）、`base-thumbs-host`（ffmpeg/magick）各自手写 `child_process.spawn` | 在 `base-native-host` 或公共执行封装中优先桥接 `ctx.subprocess`（保留未挂载时的回退），统一解决 Windows 孤儿进程与超时强杀问题 |
| **目录选择器** | `dsh-host-directory-picker` + `-native` + `-browse` + `-auto`（`ctx.directoryPicker`，**默认挂载**） | 桌面端拉起 OS 原生目录选择框，Web 端自动降级内置目录浏览弹窗（支持新建目录） | `base-native-host` 自写 PowerShell 弹窗 + `base-collection-ui` 自写 `LocalFilePickerDialog` | **目录选择**场景评估切换为 `ctx.directoryPicker`（文件多选仍可保留必要扩展） |
| **外部程序打开与终端拉起** | `dsh-host-open-in-app` + `dsh-client-ui-open-in-app`（**默认挂载**）、`dsh-native-command` | 探测本机已安装应用列表与图标、无 shell 安全拉起文件/目录/外部程序（含 WSL 兼容） | `base-native-host/src/win-shell.ts` 自写打开逻辑；`base-files-host/src/file-ops.ts` 直接 `spawn` 终端 | 「用其他应用打开」与默认程序拉起优先接入 DSH 能力；删除 `base-files-host` 中的直接 `spawn`（收归 `base-native-host`） |
| **目录内快速搜索** | `dsh-util-ripgrep`（内置 `@vscode/ripgrep` 二进制） | 高性能 ripgrep 二进制解析与流式检索 | `base-files-host/src/search.ts` 用 Node 递归遍历目录 | 将文件/内容递归搜索后端升级为 `dsh-util-ripgrep` 驱动，提升大目录搜索速度并支持内容检索 |
| **原子写文件** | `dsh-atomic-write` | 零依赖 `writeFileAtomic`（随机后缀临时文件 + 独占创建 + 保留权限 rename） | `base-fs-host` 自写 `writeAtomicFile` | 直接复用 `@deepseek-ai/dsh-atomic-write`（或对齐其边界处理），消除重复维护 |
| **浏览器大文件上传落盘** | `dsh-client-file-upload`（`ctx.fileUpload` / `ctx.fileUploads`，**默认挂载**） | 浏览器流式文件上传、分块暂存与服务端回执 | `workspace-canvas-host/src/drop-import.ts` 自写 1MB Base64 分片 + `.staging/*.part` + TTL 清理 | 评估用 `ctx.fileUpload` 替代画板自建分片上传；后续任何上传需求禁止再写 Base64 分片 |
| **全局/工作区快捷键** | `dsh-client-shortcuts` + `dsh-client-ui-shortcuts`（**默认挂载**） | 全局快捷键注册表、物理键位路由、冲突管理与设置页录制 | 各工作区组件各自 `window.addEventListener('keydown', ...)` | 工作台与工作区固定快捷键统一向 `ctx.shortcuts` 注册（注意区分输入框焦点作用域） |
| **代码扩展名→语言表** | `dsh-util-code-language` | Client 与 Host 共用的扩展名到高亮语言映射 | `base-files-ui` 文本预览处自维护扩展名表 | 复用 `dsh-util-code-language` 统一文本与代码识别 |
| **插件清单与详情文档** | `dsh-host-plugin-inventory` + `dsh-plugin-detail` + `dsh-client-ui-plugin-manager`（**默认挂载**） | 动态读取 Cordis Loader 插件状态、解析 `meta.detail` / `README` | `base-runtime-host/src/default-manifest.ts` 硬编码 617 行静态清单 + `base-settings-ui` 自绘管理页 | 将插件运行状态与安装关系逐步对齐 `dsh-host-plugin-inventory`，降低静态清单维护与漂移成本 |

### 3.2 表面相似但自建合理的能力（不替换，守住边界）

1. **`base-storage-host` vs `dsh-storage`**：DSH 存储在 `~/.dsh/storages/`；LocalFolio 必须隔离写入 `%LOCALAPPDATA%\LocalFolio\plugins\<id>\`，自建存储缝完全合理。
2. **`base-files-*` vs `dsh-workspace` / `dsh-api-workspace-files`**：DSH 仅服务“会话绑定的单工作区目录”，遵循 ADR-0001 不接入 DSH 工作区模型，LocalFolio 双栏文件管理与集合视图必须自建。
3. **`base-tasks-host` vs `dsh-jobs`**：DSH `ctx.jobs` 面向单次会话内的命令轮询，缺少跨重启持久化账本、暂停/继续与子项级失败重试，自建合理。
4. **`base-runtime-host` vs `dsh-api-gateway`（Typert）**：`base-runtime-host` 已直接复用 `ctx.webServer` 挂载 `/lf/*`，并提供轻量动态动作表与二阶段确认，无需引入 Typert 编译期生成。
5. **`base-ui-kit` vs `dsh-client-ui-*`**：DSH 规范严禁插件 `import @deepseek-ai/dsh-client-ui-*` 组件包，因此 `@folio/base-ui-kit` 单实例基础组件库必须保留；而原生交互能力（右键菜单、文件拖出、保存）已通过 `bridge-dsh-interactions-ui` 正确消费 DSH 服务。

### 3.3 未来功能可直接借力的 DSH “隐藏能力”与官方可选包

| DSH 能力 / 套件 | 默认状态 | 在 LocalFolio 中的高价值应用场景 |
|---|---|---|
| **`dsh-office-kit`（`ctx.officeKit`）+ `libreoffice-kit-win32-x64`** | **默认挂载** | DSH 已内置 Windows x64 LibreOfficeKit 及带队列/缓存的渲染服务。**为文件浏览器/项目库补齐 Word / Excel / PPT 缩略图与文档预览时，直接向 `base-thumbs-host` 注册 `officeKit` Provider 即可**，无需外部软件与依赖检测项 |
| **`dsh-schedule`（`ctx.schedule`）+ `dsh-util-time`** | **默认挂载** | 支持 Cron / RRULE 的宿主级持久化定时调度。未来做**定时项目库增量扫描、定时 ZPAQ 归档校验/备份**时直接复用，不自建定时器 |
| **`dsh-api-terminal-controller` / `dsh-terminal`** | **默认挂载** | 持久 PTY 会话管理与侧栏终端面板。若文件浏览器/进行中项目需要“工作区内嵌终端”，直接复用而无需自封装 `node-pty` |
| **`dsh-llm`（`ctx.llm`）+ `dsh-agent-default-model` + `dsh-llm-retry`** | **默认挂载** | 统一的多模型路由、默认模型选择与重试策略，应抽为 `base-llm-host` 供项目库/画板/物料共享 |
| **`dsh-client-ui-sidebar-documentpreview` / `-browser`** | **默认挂载** | 需要富文档预览或内嵌受控浏览器页时可参考或按协议接入 |
| **16 个官方可选扩展（如 `dsh-experimental-voice-input-bundle`、`dsh-experimental-translator`、`dsh-experimental-session-search`）** | 可在插件页启用 | 本机离线语音转文字（SenseVoice ONNX）、机器翻译、SQLite FTS5 会话检索均已随包分发，有需求时直接引导启用而非在 LocalFolio 重写 |

---

## 四、现有插件架构拆分与边界治理（P0–P3）

### 4.1 P0：架构红线与阻断性设计错误

1. **消除跨插件相对路径源码 `import`（违反 `AGENTS.md` 红线）**
   - **现状**：
     - `plugins/feature-canvas-eagle-host/src/eagle-links.ts:11-19`、`plugins/feature-canvas-eagle-host/src/host.ts:8`
     - `plugins/feature-thumbs-eagle-host/src/eagle-client.ts:11-16`
     均直接写了 `from '../../base-eagle-host/src/host.js'`，绕过 Cordis 服务边界引入 `createFolioEagleService`、`openDeepLinkUri`、`buildCleanLaunchEnv`、`extractItemIdFromDeepLink`、`isValidEagleItemId`、`DEFAULT_EAGLE_API_BASE`、`FetchLike`。
   - **改造**：将纯类型/常量/URL 解析工具迁入契约层或 Eagle 桥接包公共接口，把 `openDeepLinkUri` 收口进 `ctx.folioNative` / `ctx.folioEagle` 服务方法，消除全部跨插件相对路径 `import`。

2. **反转 `base-env-check-host` 的依赖方向（严重层级倒置）**
   - **现状**：`plugins/base-env-check-host/src/catalog.ts:49-582` 在 `base-*` 中硬编码了 `feature-archive-*`、`feature-search-*`、`workspace-materials-*`、`workspace-projects-ui`、`feature-thumbs-eagle-ui`、`base-thumbs-host`、`base-eagle-host`、`base-native-host` 的插件 ID、RPC 动作名（`archive.tool.status`、`search.status`、`materials.status`、`thumbs.tools.status`、`eagle.settings.get`）与配置结构，甚至用正则解析搜索插件描述文本（`catalog.ts:237`）；`service.ts:234-243` 还为 Eagle 硬编码探测分支。
   - **改造**：在 `ctx.folioEnvCheck` 定义反转注册 API（如 `registerToolSpec` / `registerProbeProvider`）；各上层插件在自身 `apply()` 中主动注册所需软件定义、状态读取器与配置回写回调，`base-env-check-host` 仅负责通用托管下载、本地探测兜底与自定义项管理。

3. **清理混入产品套件的测试桥接插件 `bridge-frame-test-ui`**
   - **现状**：`plugins/base-runtime-host/src/default-manifest.ts:273-282` 明确标注其为“测试用桥接插件；真实工作区接入后即可移除”，但仍留在 `bundles/workbench-suite/cordis.patch.yml:43-44`、`bundles/workbench-suite/package.json` 及 `scripts/lfdev.ps1:59` 且默认启用。
   - **改造**：从 `bundles/workbench-suite` 与产品默认清单移除（若仍需验证框架本身，移入 `bundles/test-suite`）。

4. **纠正 `feature-search-*` 定位错位并修复工作区 `order` 冲突**
   - **现状**：`plugins/feature-search-ui/src/client.tsx:421-438` 直接调用 `ctx.folioShell.registerWorkspace(searchWorkspace)` 注册独立工作区（形态 B），却使用 `feature-*` 前缀和 `category: 'feature'`；且其 `order: 6` 与 `plugins/workspace-active-ui/src/client.tsx:52`、`plugins/workspace-monitor-ui/src/client.tsx:36` 全部撞车。
   - **改造**：将 `feature-search-host` / `feature-search-ui` 重命名为 `workspace-search-host` / `workspace-search-ui`（`category: 'workspace'`）；重新规划全部工作区 `order` 为连续唯一值。

### 4.2 P1：跨层耦合、抽象泄漏与分类纠偏

1. **剥离 `base-files-*` 对项目库与归档的硬编码耦合**
   - **现状**：
     - `plugins/base-files-host/src/fs-ops.ts:446-463` 与 `plugins/base-files-ui/src/format.ts:78-108` 硬编码 `/lf/projects/thumb` 与 `/lf/projects/media` HTTP 路由；
     - `base-files-host/src/types.ts`、`project-browse.ts` 直接渗入 `projectId`、`archiveOnly`、`isProjectArchiveArtifactName`；
     - `FilesInspector.tsx:418-425`、`FilesStatus.tsx:94-111`、`use-files-ops.ts:135-209` 硬编码“归档包 / 请先在项目库中还原”等文案；
     - `plugins/base-files-ui/src/components/FilesExtensionSlot.tsx:8` 声明了 6 个扩展点（`toolbar`/`banner`/`inspector`/`status`/`renderCardBadges`/`getFileContextMenuActions`），但源码仅接通了 `toolbar` 与 `status`。
   - **改造**：将虚拟只读条目抽象为通用的 `VirtualFileEntryMeta`（如 `readOnlyReason`、`badgeLabel`、`thumbUrl`、`mediaUrl`、`materializeAction`），由项目库/归档 Provider 返回渲染所需描述符与 URL；接通 `FilesExtensionSlot` 剩余 4 处扩展点。

2. **解耦 `feature-thumbs-eagle-*` 与项目库/归档插件**
   - **现状**：
     - `plugins/feature-thumbs-eagle-host/src/host.ts:529-537` 强制 `inject: [..., 'folioProjectsHost']`，导致脱离项目库后 Eagle L3 缩略图服务完全无法加载；
     - `plugins/feature-thumbs-eagle-ui/src/components/MissingThumbsDialog.tsx:196-199` 直接硬编码 RPC 调用 `archive.project.rebuildThumbs`，隐式强依赖 `feature-archive-host`，禁用归档插件后会直接报错。
   - **改造**：将 `folioProjectsHost` 改为可选注入（`ctx.get('folioProjectsHost')`），让通用 Eagle L3 Provider 与 `thumbs.eagle.generate` 可独立服务文件浏览器等工作区；将「无缩略图盘点弹窗里的归档补图入口」改为由 `feature-archive-ui` 通过扩展回调注入，或收归项目库侧协调。

3. **收敛 `feature-archive-*` 与 `workspace-projects-*` 双向耦合**
   - **现状**：`libs/base-contract/src/project-schema.ts` 与 `projects.ts` 直接包含 ZPAQ 分卷结构与 `.zpaq` / `_backup.index` / `.spaz` 匹配函数；`workspace-projects-host/src/service.ts` 自建归档状态机；`workspace-projects-ui/src/hooks/use-projects-data.ts:412-438` 硬编码监听 `event.scope === 'archive'`、`thumbs-eagle` 及 `snap.meta?.mode === 'archive-thumbs'`；而属于项目库的 `hideMetaDir`（`.folio-meta` 隐藏属性）却寄生在 `feature-archive-host/ui` 中。
   - **改造**：把 `hideMetaDir` 归还 `workspace-projects-host`；项目库 UI 刷新改用通用事件契约（例如由扩展声明关注的 scope 或直接触发 `projects` 级刷新），逐步将归档专有规则从 `project-schema.ts` 抽离为可扩展的 `archiveMeta` 载荷。

4. **重新归类 `base-eagle-host` 为 `bridge-eagle-host`**
   - **现状**：Eagle 属于第三方闭源桌面工具，全仓仅服务于 `feature-canvas-eagle-*` 与 `feature-thumbs-eagle-*`（及被动被 `base-env-check-host` 探测），与 Everything、VectorCraft、zpaqfranz 属于同一层级。
   - **改造**：重命名为 `bridge-eagle-host`（与 `bridge-dsh-interactions-ui` 同属外部工具桥接层），不占用核心 `base-*` 名额。

5. **解除 `workspace-monitor-ui` 对下游工作区的硬编码**
   - **现状**：`plugins/workspace-monitor-ui/src/TaskMonitor.tsx:24-31, 72-84, 649-659` 硬编码 `workspaceNames` 映射、特判 `thumbs-eagle -> projects`、并直接解析 `task.progress.detail.projects`。
   - **改造**：由任务提交方在 `task.meta` 中提供标准的 `workspaceId` / `workspaceLabel` 与通用结构化子摘要（如 `groups`），任务监控不再感知具体业务插件名。

### 4.3 P2：包粒度优化、超限文件治理与去重

1. **瘦身 `base-files-ui`（10,754 行）与 `base-files-host`（5,350 行 / 46 动作）**
   - **超限治理**：`plugins/base-files-ui/src/hooks/use-files-navigation.ts` 已达 **839 行**（突破 800 行红线），需与 `use-files-data.ts`（748 行）、`use-files-ops.ts`（738 行）、`use-files-sync.ts`（718 行）一并拆细。
   - **按功能开关按需加载**：`FilesMain.tsx` 当前无条件渲染收藏夹/标签/快捷目录弹窗，`use-files-sync.ts` 挂载即全量拉取 `files.roots` / `files.favorites.get` / `files.meta.get`，应根据 `createFilesFrameApp` 的 `features` 配置懒加载与按需挂载。
   - **服务端拆界**：把 `base-files-host` 里的「文件夹收藏夹」与「独立本地文件元数据表」与基础目录浏览解耦（或单独拆出），并将 `file-ops.ts:474-496` 的 `openTerminalAt()` 迁入 `base-native-host`（符合 ADR-0006）。

2. **合并过碎的 `base-metadata-ui`（638 行）**
   - **现状**：`base-metadata-ui` 无运行期生命周期（`apply` 为空），只导出 3 个轻量输入控件和 84 行 `clipboard.ts`，导致 `workspace-projects-ui`、`feature-canvas-eagle-ui` 仅为用 `copyTextToClipboard` 就要声明注入和 external 整个插件。
   - **改造**：将 `copyTextToClipboard`（及考虑将星级评分、标签芯片、自动保存备注原语）并入 `base-ui-kit`，减少 1 个独立插件的构建与清单维护成本。

3. **拆分中心化大契约 `libs/base-contract`（23 文件 / 4,218 行）**
   - **现状**：`libs/base-contract/src/index.ts` 通过 `export *` 导出全部底座契约与 7 个特定工作区领域模型（`projects.ts`、`project-schema.ts`、`env-check.ts`、`eagle.ts`、`search.ts`、`files.ts`、`canvas.ts`，共 1,138 行），并将所有服务挂在全局 `Context` 声明上，导致任意业务字段调整都会破坏全仓增量检查隔离。
   - **改造**：保留 `libs/base-contract` 主入口只导出通用底座契约（`action`/`runtime`/`storage`/`manifest`/`shell`/`frame`/`ui-service`/`interactions`/`tasks`/`fs`/`native`/`thumbs` + `./rpc`）；将领域模型与扩展契约拆为子路径导出（如 `@folio/base-contract/projects`、`@folio/base-contract/canvas`、`@folio/base-contract/eagle`）或独立 `libs/contract-*` 包，同时把 `workspace-canvas-*` 与 `workspace-materials-*` 前后端手写的双份 `types.ts`（ADR-0011 缺口）收敛到对应契约子路径。

4. **拆离 `workspace-projects-*` 中的 AI/LLM 能力**
   - **现状**：`ai-extractor.ts`、`ai-sampler.ts`、`ai-prompt-store.ts`、`actions-ai-prompt.ts`、`AiTraceDialog.tsx` 共约 1,200+ 行，内部已高度独立。
   - **改造**：先将 DSH `ctx.llm` / `agentDefaultModel` 枚举、流式聚合与超时控制抽为通用 `base-llm-host`；再将项目库采样与 AI 标签/摘要提取拆成 `feature-projects-ai-host` & `feature-projects-ai-ui`（仿 `feature-archive` 通过扩展接口挂载，同时按计划拆小 787 行的 `use-project-actions.ts`）。

5. **清理业务工作区内的重复实现（未复用 `base-fs-host` 与契约层）**
   - **三份图片尺寸解析去重**：`plugins/workspace-canvas-host/src/image-meta.ts:86-231` 与 `plugins/base-files-host/src/classify.ts:126-271` 整段复制了 `plugins/base-fs-host/src/classify.ts:157-305` 的 PNG/GIF/BMP/WebP/JPEG/SVG 解析（尽管两者均已注入 `folioFs`），应统一删除并调用 `folioFs.readImageDimensions` 与 `folioFs.normalizePath`。
   - **扩展名表收归 `MEDIA_FORMATS`（ADR-0009）**：清除 `workspace-canvas-host`（`image-meta.ts`、`drop-import.ts`、`image-proxy.ts`、`win-dialog.ts`）与 `workspace-canvas-ui/src/lod.ts` 中各自复制的图片扩展名/MIME 表，统一消费 `@folio/base-contract` 的 `MEDIA_FORMATS`；`workspace-projects-ui/src/format.ts:78-128` 的手写筛选改用契约层的 `query.ts`。
   - **安全 `fs.watch` 与缓存代理路由下沉**：将 `workspace-materials-host/src/watcher.ts` 与 `base-files-host/src/watcher.ts`（`realpath` + 防抖 + 自写抑制）合并下沉至 `base-fs-host`；抽取 `workspace-materials-host/src/preview-route.ts` 与 `workspace-canvas-host/src/image-proxy.ts` 共有的缓存 ETag 路由辅助逻辑。

### 4.4 P3：清单、依赖声明与文档同步

1. **对齐 `default-manifest.ts` `dependsOn` 与实际 `inject` / `dsh.client.inject`**：
   - `feature-search-host`：补齐遗漏的 `@folio/base-native-host`（`default-manifest.ts:591`）；
   - `workspace-files-ui`、`workspace-active-ui`、`workspace-projects-ui`：补齐 `@folio/bridge-dsh-interactions-ui`（及 `workspace-files-ui` 漏写的 `@folio/base-files-ui`、`workspace-active-ui` 实际 RPC 消费的 `@folio/base-files-host`）；
   - `workspace-materials-ui`、`feature-archive-ui`：移除非包依赖的 `@folio/base-env-check-ui`（仅通过 `openDependencyCheckPanel` 软跳转）。
2. **同步 `README.md` 目录树**：补全 `base-thumbs-host`、`feature-archive-*`、`feature-canvas-eagle-*`、`feature-thumbs-eagle-*` 等已存在但漏列的插件条目。

---

## 五、工作台功能与用户体验直接优化项

上述架构治理同时能直接解决当前多个产品功能与体验短板：

1. **补齐物料工作区后台任务观测与安全确认**
   - `plugins/workspace-materials-ui/src/components/MaterialsStatus.tsx` 目前未接入 `base-tasks-ui` 的 `TaskStatusBar`，导致导出图片/多页 PDF 时底栏无进度反馈——接入后即可与项目库/文件浏览器保持一致体验。
   - `plugins/workspace-materials-host/src/actions-pages.ts:597-605` 导出任务硬编码 `pausable: false, cancellable: false`，应补齐取消与异常重试闭环；同时评估 `materials.pages.delete`（直接修改 `.vectorcraft` 源文件删除画板）是否应按 ADR-0010 升格为 `risk: 'critical'` 二阶段确认。
2. **文件浏览器与项目库功能增强（直接借力 DSH）**
   - 接入 `dsh-util-ripgrep` 后，文件浏览器搜索不仅能大幅提升千万级文件的检索响应速度，还可低成本扩展出**文本/代码文件内容检索**能力。
   - 接入 `dsh-office-kit`（`ctx.officeKit`）作为 `base-thumbs-host` 的内置 Provider 后，项目库与文件浏览器将**原生具备 `.docx` / `.xlsx` / `.pptx` 缩略图生成与文档预览能力**，且零额外第三方软件依赖。
   - 项目库文件筛选接入契约层 `query.ts` 后，可与文件浏览器一样支持高级查询表达式语法（标签、评分、扩展名组合过滤）。
3. **跨插件安全开关与快捷键体验统一**
   - 完成 `MissingThumbsDialog.tsx` 与 `feature-archive-*` 的解耦、修复工作区 `order: 6` 三方冲突后，用户在插件管理页单独禁用任一 `feature-*` 插件时，不再出现工作区顺序漂移或 404 错误提示。
   - 各工作区常用快捷键收口至 `ctx.shortcuts` 后，用户可在 DSH 设置页集中查看、排查冲突并自定义快捷键。

---

## 六、分阶段实施路线图

> 验证策略遵循 `AGENTS.md`：单插件改动跑 `pnpm typecheck:plugin <名>` + `pnpm test:plugin <名>`；涉及 `libs/base-contract`、Host 动作契约或 `package.json` 打包/依赖声明的阶段，完成后跑全量 `pnpm test` 与 `pnpm run build`；真机挂载变更后用 `pwsh -File scripts/lfdev.ps1 restart` 与 `verify` 校验。

### Phase 1：文档入口与低风险红线清理（立即可做，风险最低）
- **改动**：
  1. 更新 `AGENTS.md`、`README.md` 与 `docs/DSH-PLUGIN-REFERENCE.md` §5，打通 DSH 原生能力查表门禁。
  2. 从 `bundles/workbench-suite` 与 `default-manifest.ts` 移除 `bridge-frame-test-ui`。
  3. 修正 `default-manifest.ts` 的 6 处 `dependsOn` 漂移，解决工作区 `order: 6` 冲突。
  4. 清理 `base-files-host/src/classify.ts` 与 `workspace-canvas-host/src/image-meta.ts` 等处重复图片解析及扩展名副本，统一接入 `folioFs` 与 `MEDIA_FORMATS`。
- **预期收益**：消除明显违规与重复代码，零破坏性变更。
- **验证**：`pnpm test` + `pwsh -File scripts/lfdev.ps1 verify`。

### Phase 2：跨插件耦合拆解与 DSH 底座能力替换
- **改动**：
  1. 消除 `feature-canvas-eagle-host` 与 `feature-thumbs-eagle-host` 对 `../../base-eagle-host/src/host.js` 的直接 `import`，将 `base-eagle-host` 更名为 `bridge-eagle-host`（同步更新套件与清单）。
  2. 反转 `base-env-check-host` 为注册制（`ctx.folioEnvCheck.registerToolSpec`），清空 `catalog.ts` 硬编码。
  3. 将 `feature-thumbs-eagle-host` 的 `folioProjectsHost` 改为可选注入，解除 `MissingThumbsDialog.tsx` 对 `archive.project.rebuildThumbs` 的硬调用。
  4. 重命名 `feature-search-*` 为 `workspace-search-*`；在 `base-native-host` / `base-fs-host` 接入 DSH `ctx.subprocess`、`dsh-atomic-write`、`dsh-util-ripgrep` 并收口 `openTerminalAt` 与安全 `watcher`。
- **预期收益**：插件图完全满足单向依赖与独立启停；Windows 子进程托管与搜索性能显著提升。
- **验证**：全量 `pnpm test` + `pnpm run build` + 真机工作台冒烟验收。

### Phase 3：工作台功能补全与超限/过胖插件拆分
- **改动**：
  1. 物料工作区接入 `TaskStatusBar`、补全导出任务控制；文件浏览器/项目库接入 `ctx.officeKit` 缩略图 Provider 与 `query.ts` 筛选；统一快捷键至 `ctx.shortcuts`。
  2. 拆分 `base-files-ui` 超 800 行的 `use-files-navigation.ts` 等大文件，并按 `features` 按需挂载左栏弹窗与数据同步；接通 `FilesExtensionSlot` 全部 6 个扩展点，将 `/lf/projects/*` 与归档文案抽象为通用 `VirtualFileEntryMeta`。
  3. 解除 `workspace-monitor-ui` 对业务工作区名的硬编码。
- **预期收益**：消除文件体积超限与“假通用”耦合，工作台功能体验闭环。
- **验证**：相关插件 `test:plugin` + `pnpm test:ui` / `pnpm test:server` + 真机交互验收。

### Phase 4：中长期领域拆分与契约瘦身
- **改动**：
  1. 将 `base-metadata-ui` 的 `clipboard.ts`（及轻量原语）收归 `base-ui-kit`。
  2. 从 `workspace-projects-*` 拆出通用 `base-llm-host` 与 `feature-projects-ai-host/ui`；继续收敛 `feature-archive-*` 与 `workspace-projects-*` 的 `.folio-meta` 配置与状态边界。
  3. 将 `libs/base-contract` 中的业务域模型拆分为子路径或独立领域契约包，并收敛 `workspace-canvas-*` / `workspace-materials-*` 的双份 `types.ts`。
- **预期收益**：恢复各插件间编译期增量隔离，支撑后续工作区快速扩展。
- **验证**：`pnpm run verify`。
