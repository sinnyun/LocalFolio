最新构建包地址：`https://github.com/sinnyun/LocalFolio/releases/download/v0.3.0-alpha.4/localfolio-workbench.tgz`

# LocalFolio

**基于 DeepSeek Harness (DSH) 原生体系持续增量演进的个人工作台。**

[安装与升级](#daily-use) · [本地开发](#local-development) · [打包与发布](#release-workflow)

> **核心理念**：LocalFolio 不是「盖在 DSH 外面、通过 Shadow DOM 隔离重构的独立软件」，而是**在 DSH 现有能力基础上不断追加新功能的增量插件集合**。
> 凡是 DSH 已提供的能力（主题令牌、槽位、快捷键、底层文件能力、设置框架、单实例平台库），一律直接复用；只有 DSH 尚未提供或不满足工作台场景的能力，才拆成细粒度的标准 DSH 插件按需叠加，最后由工作台套件合装成一个整体。DSH 官方规范要求插件不加载其 Client 组件包（导出随时会变、抛错会空白整个槽位），因此基础控件与图标由独立插件 `@folio/base-ui-kit`（基于 Radix UI + `lucide-react` + `.lf-*` 样式）按 `--dsw-*` 令牌实现，并通过 `dsh.client.external` 单实例共享给所有 UI 插件。

## 文档索引

| 文档 | 内容 |
|---|---|
| [`GLOSSARY.md`](GLOSSARY.md) | 术语表，本书所有专有名词以它为准 |
| [`docs/DSH-PLUGIN-REFERENCE.md`](docs/DSH-PLUGIN-REFERENCE.md) | DSH 插件与能力参考手册（Seam 全景 §4、任务导向索引 §5、全量包目录 §7；开发前优先查表） |
| [`docs/local-development.md`](docs/local-development.md) | 本地构建、链接挂载与启动报错对照（改完代码跑不起来先看这里） |
| [`docs/adr/`](docs/adr/) | 架构决策记录：为什么这样切分外壳、框架、工作区 |
| [`CHANGELOG.md`](CHANGELOG.md) | 版本演进与能力新增记录 |
| [`docs/agents/`](docs/agents/) | 协作约定：issue 追踪、triage 标签、领域文档消费方式 |
| 各插件 `docs/DETAIL.md` | 单个插件的服务接口、接入方式与限制（由插件页「详情」直达） |

---

## 一、三层结构

| 层 | 是什么 | 例子 |
|---|---|---|
| **工作台** | 整个 LocalFolio 软件包：覆盖在 DSH 原生界面之上、可随时退回的全屏工作面板 | 工作台套件装好后的那个界面 |
| **工作区** | 工作台顶部工作区栏里的一项完整功能，由若干功能插件拼成 | 文件浏览器、画板、物料 |
| **功能插件** | 只在一个工作区内部贡献一块功能，不单独出现在工作区栏 | 图层管理、markdown 编辑 |

三者之外是**工作台通用基础能力**：存储、运行时、UI 组件库、外壳、布局框架、设置页。它们不属于任何工作区，所有工作区共用。

## 二、设计原则（一切基于 DSH）

开发红线与架构约束已统一收口至 [`AGENTS.md`](AGENTS.md)。工作台面板通过 DSH `shell.overlay` 以「全屏可退回工作台（`order: 1`，支持 `Esc` 退回）」与「自由悬浮面板（`order: 2`，`ctx.folioShell.registerFloatingPanel`）」双形态承载。

---

## 三、DSH 原生复用 vs LocalFolio 增量能力

| 能力域 | DSH 原生提供（直接消费，不重造） | LocalFolio 增量插件（仅补差额） |
|---|---|---|
| **UI 组件与主题** | `--dsw-alias-*` 主题令牌、布局节奏、Slot/设置框架（`dsh-client-ui-theme`、`dsh-client-ui-settings*`） | `@folio/base-ui-kit`（`ctx.folioUi`）：运行期单实例共享的 Radix UI 控件、`lucide-react` 图标、`.lf-*` 样式、`shell.overlay` Portal/Toast 宿主 |
| **公共运行时库** | 平台表内置单实例：`react`、`zod`、`@tanstack/react-virtual`；Host 侧 `@deepseek-ai/cordis` | 构建期统一 `external`，零重复打包 |
| **槽位 / 菜单 / 快捷键 / 设置** | 通过 `ctx` 使用宿主扩展点：`ctx.slots`、`ctx.shortcuts`、`settings.section`（不 import 其组件包） | `@folio/base-shell-ui`（工作台外壳与悬浮面板宿主）、`@folio/base-frame-ui`（左/中/右/底四区布局框架）、`@folio/base-settings-ui`（设置页「我的插件」分页） |
| **文件系统与存储** | `ctx.fs` 与 `dsh-api-workspace-files` 的底层文件能力（目录列表、只读预览、搜索、变更流）；只复用底层操作，**不接入 DSH 工作区模型**（见 [ADR-0001](docs/adr/0001-reuse-dsh-file-capabilities-without-dsh-workspace-model.md)） | `@folio/base-storage-host`（每插件隔离目录 + Zod 校验 JSON Store）、`@folio/base-runtime-host`（`/lf/*` RPC + SSE 网关） |
| **桌面端原生交互** | Electron 侧 `contextMenus`、`fileDrag`、`fileActions` 服务 | `@folio/bridge-dsh-interactions-ui`（`ctx.folioInteractions`）：右键菜单、原生文件拖出、下载/另存为，均带浏览器降级 |
| **业务新能力** | — | `@folio/base-files-ui`（通用文件浏览面：双栏、集合视图卡片、检查器、操作对话框）+ `@folio/workspace-files-ui`（文件浏览器工作区薄壳）、`@folio/workspace-active-ui`（进行中项目工作区）、`@folio/workspace-canvas-ui`（tldraw 画板 + 分层 LOD 代理）、`@folio/workspace-materials-ui`（VectorCraft 物料排版） |
| **外部软件依赖** | 各功能插件已注册的状态动作（`archive.tool.status`、`search.status`、`thumbs.tools.status`、`materials.status`）与 `ctx.folioNative` 原生能力 | `@folio/base-env-check-host`（`ctx.folioEnvCheck`）：聚合上述状态并补齐路径探测，给出安装状态、版本与最低版本结论；`@folio/base-env-check-ui`：把结论放进一个统一悬浮面板，可托管软件一键下载落位并写回依赖插件配置 |

物料选项、模板和填写表单由 `base-material-forms-host/ui` 提供，VectorCraft 与 TraceDraw 共用全局数据，项目数据按工作区和项目隔离。TraceDraw 使用 DSH 管理的 MCP 引擎生成独立文件夹，每份物料包含图稿与 JSON，后续在原文件夹保存修改。详见 [ADR-0014](docs/adr/0014-shared-material-forms-and-tracedraw-files.md)。

### 现有工作区

| 工作区 | 形态 | 能力概述 |
|---|---|---|
| **TraceDraw** | 形态 A（表单主区） | 共用物料表单与数据管理，通过 MCP 创建 A3 图稿及 JSON；打开物料文件夹后在原文件内更新并保留备份，无画板和缩略图（[DETAIL](plugins/workspace-tracedraw-ui/docs/DETAIL.md)） |
| **文件浏览器** | 形态 A（四区） | 快捷文件夹、驱动器容量、懒加载文件树、双栏浏览与可编辑面包屑、Windows 系统缩略图、音视频与文本预览、文件检查器；**多选与键盘导航、新建 / 重命名 / 副本 / 回收站 / 永久删除 / 批量重命名、复制与移动到剪贴板或任选目录（后台任务 + 冲突策略 + 失败重试）、递归搜索、属性与文件夹用量 / SHA-256、默认程序打开与终端**；中区与项目库共用统一集合视图（筛选/分组/排序 + 网格/瀑布/等高/列表四视图）；**浏览到项目库项目时自动并入归档内条目——缩略图走项目侧缓存，双击 / 打开 / 拖出 / 复制按需从归档提取原文件，写操作在归档条目上保持只读**。界面实现来自 `@folio/base-files-ui`（[DETAIL](plugins/workspace-files-ui/docs/DETAIL.md) / [基础能力](plugins/base-files-ui/docs/DETAIL.md)） |
| **进行中项目** | 形态 A（四区） | 手动标记几个正在做的项目文件夹，打开就落在上次那个项目里。左栏 = 项目下拉（切换 / 添加 / 重命名显示名 / 重新选择文件夹 / 从列表移除）+ 钉住当前项目的完整文件树（默认展开 2 层、更深懒加载、带 2000 目录上限的「全部展开」）；中区 / 右区 / 底区与文件浏览器**共用同一份实现**，含双栏；切换项目只动左栏，右栏留给你随手浏览别处；文件夹失效时标红并提示重选，移除只删记录不碰磁盘（[DETAIL](plugins/workspace-active-ui/docs/DETAIL.md)） |
| **项目画布** | 形态 A（四区） | 用阶段树管理进行中项目的文件、版本分支和资料堆叠。阶段流转保留历史文件引用。与项目库共用项目清单和缩略图，可进入现有归档队列（[DETAIL](plugins/workspace-project-canvas-ui/docs/DETAIL.md)） |
| **画板** | 形态 A（四区） | tldraw 无限画布；图片只存本地文件链接，分层 LOD 代理渲染（256/512/1024/2048），浏览器拖入图片自动导入托管目录，断链检测与批量重定位（[DETAIL](plugins/workspace-canvas-ui/docs/DETAIL.md)） |
| **物料** | 形态 A（四区） | 关联 A3 横版 `.vectorcraft` 文件；页面多选导出单图/多页 PDF；幻灯片式拖拽排序；物料信息头与 VectorCraft 前台双向同步；默认/项目两套物料数据表（[DETAIL](plugins/workspace-materials-ui/docs/DETAIL.md)） |
| **项目库** | 形态 A（四区） | 多归档根目录管理、Worker 线程非阻塞扫描、`.folio-meta` 就地元数据与按需双尺寸缩略图缓存、`size+mtimeMs` 增量变更检测、DSH `ctx.llm` 目录采样与 AI 标签/摘要提取（系统指令与附加要求可编辑）、多选批量管理、项目卡片总览（全部库/单库切换）→ 项目文件分组卡片网格的两级浏览与左侧栏随层级切换；项目内文件区与文件浏览器共用统一集合视图（筛选/分组/排序 + 四视图），文件卡片与项目封面可直接把**归档内的原文件**拖出到系统（[DETAIL](plugins/workspace-projects-ui/docs/DETAIL.md)） |
| **任务监控** | 形态 A（中心视图）与跨工作区浮窗 | 按工作区、项目与状态查看后台任务、子项进度和失败详情；任务账本持久化，重启后保留历史与中断任务；支持暂停 / 停止 / 继续 / 取消，失败缩略图等子项可单选或批量重试。标题栏入口使用可拖动、可缩放悬浮面板（[DETAIL](plugins/workspace-monitor-ui/docs/DETAIL.md)）。 |
| **全盘搜索** | 形态 B | 输入关键词即通过 Everything 索引全盘查找；文件/文件夹筛选、`↑↓` 选择、`Enter` 定位、复制路径；HTTP Server 与 `es.exe` 双通道自动探测与降级，通道可配（[DETAIL](plugins/workspace-search-ui/docs/DETAIL.md)） |

### 跨工作区悬浮面板

| 面板 | 形态 | 能力概述 |
|---|---|---|
| **本地依赖检测** | 通用悬浮面板（标题栏按钮开合） | 统一管理 zpaqfranz、Everything、es.exe、FFmpeg、ImageMagick、Eagle、VectorCraft、QuickLook 的检测、下载安装与**具体配置**（路径 / 通道 / 地址）；可托管项一键落位并把路径写回依赖插件，其余引导官方下载页；支持导入本地可执行文件与追加自定义检测项。项目库与物料工作区只保留「打开依赖检测」的跳转（[DETAIL](plugins/base-env-check-ui/docs/DETAIL.md)） |

### 内部扩展

内嵌在宿主插件里、随宿主一起启停、不可独立安装的第三方能力，在插件清单里单独登记：

| 扩展 | 宿主插件 | 用途 |
|---|---|---|
| `tldraw` | `@folio/workspace-canvas-ui` | 无限画布引擎（`@tldraw/assets` 由 Host 本地托管，无 CDN 请求） |

---

## 四、命名与 Monorepo 目录结构

包命名、套件隔离与后缀约定见 [`AGENTS.md`](AGENTS.md)；`base-contract` 为纯编译期共享契约（非插件）。

```text
LocalFolio/
├── bundles/
│   ├── workbench-suite/            @folio/workbench-suite    产品安装入口：7 基础能力 + 2 桥接 + 5 工作区（不含 test-*）
│   └── test-suite/                 @folio/test-suite         测试界面套件：六个 test-* 验证界面，按需另装
├── plugins/                        独立 DSH 插件目录（每包独立构建 lib/index.js & lib/client.js）
│   │  ── 基础能力 ──
│   ├── base-storage-host/          @folio/base-storage-host   基础存储：ctx.folioStorage（按插件隔离目录 + JSON Store）
│   ├── base-runtime-host/          @folio/base-runtime-host   基础运行时：ctx.folioRuntime（/lf/* RPC + SSE、动作表、清单）
│   ├── base-tasks-host/            @folio/base-tasks-host     基础后台任务：ctx.folioTasks（有界并发队列、Worker 线程、暂停/停止/继续、子项重试、持久化账本、SSE 进度）
│   ├── base-native-host/           @folio/base-native-host    基础桌面能力：ctx.folioNative（共享 Shell/WIC 缩略图池、原生弹窗/打开、Quick Look 预览）
│   ├── base-fs-host/               @folio/base-fs-host        基础文件系统：ctx.folioFs（路径规范化、分类、驱动器/目录枚举、Range 媒体流、缓存清理、原子写）
│   ├── bridge-eagle-host/          @folio/bridge-eagle-host   Eagle 本地桥接：ctx.folioEagle（本地 Web API 客户端、缩略图查询、eagle:// 深链接）
│   ├── base-thumbs-host/           @folio/base-thumbs-host    基础缩略图引擎：ctx.folioThumbs（可扩展多级生成器注册、队列编排与缓存）
│   ├── base-llm-host/              @folio/base-llm-host       基础 LLM 能力：ctx.folioLlm（DSH 模型枚举、路由与流式文本聚合）
│   ├── base-ui-kit/                @folio/base-ui-kit         基础 UI 组件库：ctx.folioUi、Radix/lucide、.lf-* 样式、Portal/Toast/元数据编辑原语
│   ├── base-collection-ui/         @folio/base-collection-ui  基础集合视图：虚拟列表、吸顶分组卡片网格、本地文件选择弹窗
│   ├── base-tasks-ui/              @folio/base-tasks-ui       基础后台任务 UI：多 scope SSE 进度订阅、子项明细 Hook 与通用状态栏进度条
│   ├── base-shell-ui/              @folio/base-shell-ui       基础外壳：ctx.folioShell（两层工作台 + 工作区栏 + 悬浮面板）
│   ├── base-frame-ui/              @folio/base-frame-ui       基础布局框架：ctx.folioFrame（四区布局，自身不画界面）
│   ├── base-material-forms-host/  @folio/base-material-forms-host  共享物料目录：全局共用、工作区项目隔离、旧目录迁移
│   ├── base-material-forms-ui/    @folio/base-material-forms-ui    共用物料数据表格、模板管理与受控表单
│   ├── base-settings-ui/           @folio/base-settings-ui    基础设置页：DSH 设置「我的插件」
│   ├── base-env-check-host/        @folio/base-env-check-host 环境依赖检测后端：ctx.folioEnvCheck（聚合各插件状态 + 路径探测 + 托管下载落位）
│   ├── base-env-check-ui/          @folio/base-env-check-ui   环境依赖检测面板：统一悬浮面板（状态 / 版本门槛 / 一键安装 / 自定义项）
│   │  ── 桥接 ──
│   ├── bridge-dsh-interactions-ui/ @folio/bridge-dsh-interactions-ui  DSH 交互桥接：ctx.folioInteractions（右键菜单/拖拽/下载）
│   ├── bridge-frame-test-ui/       @folio/bridge-frame-test-ui       测试框架工作区（已迁至 test-suite）
│   │  ── 工作区与功能插件 ──
│   ├── base-files-host/            @folio/base-files-host            通用文件能力后端（目录/缩略图/媒体流/写操作/搜索）
│   ├── base-files-ui/              @folio/base-files-ui              通用文件浏览面（四区装配工厂 + 卡片/检查器/操作对话框）
│   ├── workspace-files-ui/         @folio/workspace-files-ui          文件浏览器工作区（薄壳：装配 + 注册）
│   ├── workspace-active-host/      @folio/workspace-active-host       进行中项目后端（手动标记的文件夹 + 失效探测）
│   ├── workspace-active-ui/        @folio/workspace-active-ui         进行中项目工作区（项目下拉 + 钉住的项目树）
│   ├── workspace-canvas-host/      @folio/workspace-canvas-host       画板后端（LOD 代理、图片导入、tldraw 资源）
│   ├── workspace-canvas-ui/        @folio/workspace-canvas-ui         画板工作区（内置 tldraw）
│   ├── feature-canvas-eagle-host/  @folio/feature-canvas-eagle-host   画板 Eagle 链接后端（.info 原图与 eagle:// 解析）
│   ├── feature-canvas-eagle-ui/    @folio/feature-canvas-eagle-ui     画板 Eagle 链接扩展（来源解析与链接面板扩展）
│   ├── workspace-tracedraw-host/  @folio/workspace-tracedraw-host  MCP 适配、A3 脚本、物料文件生成与备份更新
│   ├── workspace-tracedraw-ui/    @folio/workspace-tracedraw-ui    TraceDraw 物料文件工作区
│   ├── workspace-materials-host/   @folio/workspace-materials-host    物料后端（VectorCraft 桥接、导出、文件监听）
│   ├── workspace-materials-ui/     @folio/workspace-materials-ui      物料工作区
│   ├── workspace-projects-host/    @folio/workspace-projects-host     项目库后端（Worker 扫描、.folio-meta、按需缩略图、变更检测）
│   ├── workspace-projects-ui/      @folio/workspace-projects-ui       项目库工作区（项目卡片总览 + 项目内虚拟化文件网格）
│   ├── workspace-monitor-ui/       @folio/workspace-monitor-ui        任务监控工作区（持久化账本、子项重试、暂停/停止/继续）
│   ├── feature-archive-host/       @folio/feature-archive-host        ZPAQ 归档备份后端（打包校验、单文件提取、分卷归档）
│   ├── feature-archive-ui/         @folio/feature-archive-ui          ZPAQ 归档管理扩展（项目库归档界面扩展）
│   ├── feature-thumbs-eagle-host/  @folio/feature-thumbs-eagle-host   Eagle 缩略图手动补全后端（L3 缩略图通道）
│   ├── feature-thumbs-eagle-ui/    @folio/feature-thumbs-eagle-ui     无缩略图待办与 Eagle 补全扩展
│   ├── workspace-search-host/      @folio/workspace-search-host       全盘搜索后端（Everything HTTP / es.exe 双通道 + search.* 动作）
│   ├── workspace-search-ui/        @folio/workspace-search-ui         全盘搜索工作区（形态 B，结果列表 + 定位）
│   │  ── 测试界面（只进 test-suite）──
│   ├── test-overview-host/         @folio/test-overview-host  测试概览后端                      ┐
│   ├── test-overview-ui/           @folio/test-overview-ui    测试概览 UI（形态 A + 悬浮面板）  │
│   ├── test-gallery-ui/            @folio/test-gallery-ui     测试图片画廊 UI（形态 B）         ├ 只在 test-suite
│   ├── test-sidebar-ui/            @folio/test-sidebar-ui     测试侧栏示例 UI（形态 B）         │
│   ├── test-shadcn-admin-ui/       @folio/test-shadcn-admin-ui 测试 Shadcn Admin UI（形态 B）   │
│   └── test-studio-admin-ui/       @folio/test-studio-admin-ui 测试 Studio Admin UI（形态 B）   ┘
├── libs/
│   └── base-contract/              @folio/base-contract       协议类型、Cordis 服务声明与 RPC Hooks
└── scripts/
    ├── build.mjs                   自动扫描构建全部 plugins/*（--watch 模式下界面变更自动联动刷新 base-ui-kit 共享样式）
    ├── sync-ui-kit.mjs             自动同步 base-ui-kit 导出表、清理 shadcn 全局 CSS 与 cn 裸导入
    ├── add-ui.mjs                  一键向 base-ui-kit 安装 shadcn 通用原语并自动 sync（pnpm run ui:add）
    ├── check-artifacts.mjs         对所有构建产物执行 node --check，并校验各插件 package.json 的 files 清单都能在磁盘上解析
    ├── lfdev.ps1                   隔离 profile（lfdev，端口 3081）安装/重启/校验脚本
    └── shot.mjs                    零依赖 CDP 截图脚本
```

---

## 五、使用指南

<a id="daily-use"></a>

### 1. 安装、使用与升级

已在 Windows 上用 DSH `0.2.2-rc.5` 验证。打开 DSH 的「插件 → 添加插件」，把 [GitHub Releases](https://github.com/sinnyun/LocalFolio/releases) 中所选版本的 `localfolio-workbench.tgz` 下载地址粘贴到「包名或地址」。已验证的预发布版本：

```text
https://github.com/sinnyun/LocalFolio/releases/download/v0.3.0-alpha.4/localfolio-workbench.tgz
```

安装后，在插件页启用 `@folio/workbench-suite`，按 DSH 提示重启。点「工作台」进入，顶部可切换文件浏览器、画板、物料和项目库。点「返回 DSH」或按 `Esc` 回到 DSH。

升级时，从 Releases 复制新版本的 `.tgz` 地址，在同一入口安装。若 DSH 提示已安装，先在插件页卸载 `@folio/workbench-suite`，再安装新地址。需要回退时，同样可以安装旧版本的地址。网络下载失败时，也可从 Releases 下载 `.tgz`，在「包名或地址」中填入文件的绝对路径。工作台的本地数据位置见[运行时数据目录](#runtime-data)。

<a id="local-development"></a>

### 2. Windows 本地开发

使用 PowerShell 7，构建环境与 CI 对齐为 Node.js 24 和 pnpm 10.28.0。在仓库根目录执行：

```powershell
pnpm install --offline --frozen-lockfile --trust-lockfile
pnpm run verify
```

本机 `pnpm install` 会在供应链校验那一步逐个回源 `registry.npmmirror.com` 而长时间卡住，`--trust-lockfile`
跳过该校验、`--offline` 只用本地 store。构建或启动报错时先查
[`docs/local-development.md`](docs/local-development.md)：那里按症状列了 TS2307 成片缺模块、
`pnpm install` 卡死、工作台入口不出现等常见故障的成因与修复命令。

`verify` 依次运行类型检查、构建、产物语法检查、打包归档和单元测试。日常调试用独立的 `lfdev` profile。把下面的 `$dshRoot` 换成自己的 DSH 安装目录，确保端口 `3081` 可用，也可给每条命令统一传 `-Port <空闲端口>`。

```powershell
$dshRoot = 'D:\DSH'
$env:DSH_EXE = Join-Path $dshRoot 'DeepSeek Harness.exe'
$env:DSH_BIN = Join-Path $dshRoot 'resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js'

pwsh -File scripts/lfdev.ps1 install
pwsh -File scripts/lfdev.ps1 restart
pwsh -File scripts/lfdev.ps1 url
pwsh -File scripts/lfdev.ps1 verify
```

`install` 用 `link:` 安装产品和测试两个套件。打开 `url` 打印的本地地址，再另开终端运行 `pnpm run build:watch`。Client 改动会重新构建，在 DSH 启用 HMR 时可热加载。Host、套件清单或补丁改动后，用 `restart` 重启开发实例。调试结束运行 `pwsh -File scripts/lfdev.ps1 stop`。新增工作区或子插件时，按下方[新增工作区](#add-workspace)的清单更新套件。

<a id="release-workflow"></a>

### 3. 本地打包与 GitHub 发布

本地验证发布包时，在仓库根目录运行：

```powershell
pnpm run verify
```

`verify` 的最后一步就是打包，跑完 `dist/localfolio-workbench.tgz` 已就位；只重打不跑门禁时用 `pnpm run pack:workbench`。

打包使用系统的 `tar`。生成的 `dist/localfolio-workbench.tgz` 可直接在 DSH 中按绝对路径试装。它包含产品工作台、子插件、Worker 和画板静态资源。`@folio/test-suite` 通过开发链接单独安装。归档随附 [tldraw 5.6.2 许可证](bundles/workbench-suite/docs/licenses/tldraw-5.6.2.md)。面向最终用户部署画板前，请确认你的 tldraw 授权覆盖该场景。

准备发布时，先把根 `package.json` 和 `bundles/workbench-suite/package.json` 的 `version` 改成同一个新版本，完成校验并提交。先推送提交，再推送与套件版本对应的 `v<版本>` 标签：

```powershell
git push origin main
$tag = 'v' + (node -p 'require("./bundles/workbench-suite/package.json").version')
git tag $tag HEAD
git push origin "refs/tags/$tag"
```

[发布工作流](.github/workflows/release-workbench.yml) 由标签推送触发。它在 Ubuntu 上按锁文件安装依赖、构建并测试、在临时 DSH profile 试装，成功后把 `localfolio-workbench.tgz` 上传到该标签的 Release。到 [Actions](https://github.com/sinnyun/LocalFolio/actions) 确认结果，再从 Release 复制附件地址，放进一个干净的 DSH profile 验证安装和启动。每次发布使用新的版本号和标签。

上面的手动步骤也收进了仓库根目录的 `release.bat`：自动递增版本、改写两个 `package.json`、把 `CHANGELOG.md` 顶部的 `## Unreleased` 改成新版本、跑 `pnpm run verify`、提交打标签推送，并等待 Actions 结束后打印 Release 与附件地址。

```powershell
release.bat --dry-run          # 只做预检并打印计划，不改任何文件
release.bat                    # 版本尾号自动 +1
release.bat 0.3.0-alpha.13     # 指定版本
release.bat --skip-verify      # 跳过本地 verify（CI 仍会跑）
```

脚本输出只用 ASCII，避免 `cmd.exe` 代码页乱码；`RELEASE_MSG` 环境变量可覆盖默认提交信息。发布前先在 `CHANGELOG.md` 顶部写好 `## Unreleased` 与本次条目。

<a id="add-workspace"></a>

### 4. 如何新增一个工作区

以「笔记工作区」为例（Host 能力 + 工作区界面）：

1. **建 Host 子插件** `plugins/feature-notes-host/`：
   - 声明 `export const inject = ['folioRuntime', 'folioStorage'] as const`；
   - 通过 `ctx.folioStorage.forPlugin('feature-notes-host')` 获取自己的 `%LOCALAPPDATA%\LocalFolio\plugins\feature-notes-host\` 目录；
   - 通过 `ctx.folioRuntime.registerAction(defineAction(...))` 注册笔记读写动作，所有注册包在 `ctx.effect` 返回清理函数。
2. **建工作区界面插件** `plugins/workspace-notes-ui/`：
   - 声明 `dsh.client.inject: ['@folio/base-ui-kit', '@folio/base-shell-ui', '@folio/base-frame-ui']`、`dsh.client.external: ['@folio/base-ui-kit']` 与 `export const inject = ['folioFrame', 'folioShell'] as const`；
   - 需要 DSH 原生右键菜单/文件拖拽时再加 `'@folio/bridge-dsh-interactions-ui'`，并 `inject: ['folioInteractions']`（该服务在账户表里是可选的，缺失时它会自行降级）；
   - 向 `ctx.folioShell.registerWorkspace(...)` 注册工作区，`MainView` 直接写 `ctx.folioFrame.WorkspaceHost`（认领宿主由它在挂载时自己完成；外壳不画底栏，也没有 `hideStatusBar` 要设）；
   - 工作区内的各个「功能插件」只 `inject: ['folioFrame']`，用 `registerApp` 声明四区内容，彼此不 import；
   - 直接从 `@folio/base-ui-kit/client` 引入通用 shadcn/Radix 控件与图标，并可直接使用 Tailwind 工具类（由 `@folio/base-ui-kit` 的 `@source "../../";` 统一编译进单份无 Preflight 样式表，`build:watch` 自动联动刷新）；
   - 专属图标可直接 `import { ... } from 'lucide-react'`（esbuild 按图标 tree-shake，约 300B/个）；
   - 如需给基础能力补充通用 shadcn 原语：直接运行 `pnpm run ui:add <组件名或URL>`。
3. **补齐显示与安装元信息**：参考同类插件的 `package.json`，声明 `engines.dsh`、构建后的 Host 和 Client 入口、图标和语言文件的导出。`files` 列出要随归档发布的 `lib`、`locale`、`icon.svg` 和实际存在的文档目录。写好 `locale/zh.json` 和 `locale/en.json` 的 `meta.title` 与 `meta.description`。
4. **加入套件**：产品工作区加进 `bundles/workbench-suite/{package.json,cordis.patch.yml}`；验证用的临时界面加进 `bundles/test-suite` 的同名两处，不要进产品套件。
5. **登记到插件清单**：在 `plugins/base-runtime-host/src/default-manifest.ts` 的 `createDefaultPluginManifest()` 里补一条 `category: 'workspace'` 的记录（内嵌第三方引擎另登记到 `internalExtensions`），否则设置页「我的插件」里看不到它。
6. **同步验证名单**：`scripts/lfdev.ps1` 的 `$ExpectedClientPlugins` 加上新的 client 插件包名，`lfdev.ps1 verify` 才会校验它确实进入 boot payload。
7. 新增 workspace 包或改动依赖后，运行 `pnpm install` 并提交更新后的 `pnpm-lock.yaml`。运行 `pnpm run verify`，再重启开发实例验证加载。

**复用文件浏览面时不必从零搭四区**：`@folio/base-files-ui` 是库形态的基础能力（`dsh.client.external` + 直接 import `@folio/base-files-ui/client`，与 `base-collection-ui` 同构），提供

```ts
createFilesFrameApp({ workspaceId, appId?, title?, left, features?, getInteractions? })
```

`left` 决定左栏（传 `null` 表示不要左区），`features` 决定启用 `cards` / `inspector` / `ops` / `search` / `menus` / `drag` / `status` 中的哪几块。**不要复制它的卡片或工具栏**——那是 ADR-0012 明令禁止的分叉。只对某一个工作区有意义的按钮走运行期注册：

```ts
ctx.folioFiles?.registerExtension({ id: 'my-tools', order: 10, renderToolbarActions: ctx => ... })
```

库形态的 `base-*` 包同样要进 `$ExpectedClientPlugins`（`base-files-ui` 就是例子），否则 `lfdev.ps1 verify` 会漏检。

### 4.1 工作区内部的功能插件：只声明四个区域

```tsx
export const inject = ['folioFrame'] as const

export function apply(ctx: Context): void {
  ctx.effect(
    () =>
      ctx.folioFrame.registerApp({
        id: 'notes.editor',
        title: '笔记',
        Main: NotesMain,        // 中间内容（必填）
        Left: NotesSidebar,     // 左侧面板
        Right: NotesInspector,  // 右侧面板（可折叠、可拖拽调宽）
        Status: NotesStatus,    // 底部信息栏左侧
      }),
    'notes: register frame app',
  )
}
```

框架自动提供：左栏宽度拖拽与 `Ctrl+B` 图标轨折叠、右栏折叠/调宽与 `Ctrl+Alt+R`、分隔条键盘微调与双击复位、每应用布局持久化（`localStorage['folio.frame.v1']`）、四区共享 `Provider`、逐区 Suspense/错误隔离、应用切换器与统一底部信息栏。契约见 [`plugins/base-frame-ui/docs/DETAIL.md`](plugins/base-frame-ui/docs/DETAIL.md)。

### 4.2 需要 DSH 原生桌面能力时

```tsx
export const inject = ['folioInteractions'] as const

// 1) 结果式反馈：桌面端走 DSH 原生通知，浏览器端退化成 toast（失败为 danger 色）
ctx.folioInteractions.notify('已复制 3 个文件', true)

// 2) 右键菜单：返回值只描述「有哪些项」，交互由桥接层统一渲染
ctx.effect(
  () => ctx.folioInteractions.registerContextMenu({
    id: 'files.context',
    target: 'files.entry',
    order: 10,
    resolve: entry => [
      { id: 'open', label: '打开', run: () => open(entry.path) },
      { id: 'reveal', label: '在资源管理器中显示', run: () => reveal(entry.path) },
    ],
  }),
  'files: context menu',
)

// 3) 把文件拖出到系统：优先用 useFolioFileDrag 管理预热与释放
const session = ctx.folioInteractions.createFileDragSession({ kind: 'url', url, name })
// start() 返回 false 时调用方必须 event.preventDefault()；载荷没就绪会被取消，不会退化成文件名文本
```

没有 DSH 原生服务时 `hasNativeContextMenu()` / `hasNativeFileDrag()` / `canSaveAs()` 返回 `false`，桥接层自动退到工作台内置菜单与浏览器下载，工作区代码不需要分支。契约见 [`plugins/bridge-dsh-interactions-ui/docs/DETAIL.md`](plugins/bridge-dsh-interactions-ui/docs/DETAIL.md)。

---

<a id="runtime-data"></a>

## 六、运行时数据目录

默认路径：`%LOCALAPPDATA%\LocalFolio\`（可通过环境变量 `LOCALFOLIO_DATA_DIR` 覆盖，非 Windows 下为 `$XDG_DATA_HOME/LocalFolio`）：

```text
%LOCALAPPDATA%\LocalFolio\
├── shared\
│   └── plugins-manifest.json          # 插件清单 v2（工作台插件 + 内嵌扩展）
└── plugins\
    ├── base-runtime-host\{data,cache}\
    ├── base-tasks-host\
    │   └── data\
    │       └── tasks.json             # 任务账本：历史、子项状态与可重试项
    ├── base-files-host\
    │   └── data\
    │       ├── preferences.json       # 固定的快捷文件夹
    │       ├── favorites.json         # 收藏夹
    │       └── metadata.json          # 标签与逐文件元数据
    ├── workspace-canvas-host\
    │   ├── data\
    │   │   ├── boards\<id>.json       # 画板文档（只存本地文件链接与像素元信息）
    │   │   └── imports\               # 浏览器拖入/粘贴后托管的图片
    │   └── cache\
    │       └── lod\                   # 分层 LOD 代理图（256/512/1024/2048，上限 256 MB / 1500 个）
    ├── workspace-materials-host\
    │   ├── data\
    │   │   ├── projects.json          # 项目与关联的 .vectorcraft 文件
    │   │   ├── catalog.json           # 默认/项目物料数据
    │   │   ├── page-meta.json         # 逐页物料信息头
    │   │   └── settings.json          # CLI/应用路径、控制端口、监听开关
    │   └── cache\
    └── test-overview-host\
        ├── data\state.json            # 每个插件独占自己的 data/ 与 cache/
        └── cache\
```

浏览器侧另有 `localStorage` 键，都是**UI 偏好缓存**（业务数据一律落在上面的 `%LOCALAPPDATA%` 目录）：`folio.shell.overlay.v3`（工作台开关状态、当前工作区、悬浮窗位置尺寸）、`folio.frame.v1`（框架内各应用的宽度/折叠/当前应用）、`folio.monitor.v1`（任务监控的工作区/项目/状态筛选、搜索词与展开项）与插件自有键（如 `lf.studio.settings.v1`）。
