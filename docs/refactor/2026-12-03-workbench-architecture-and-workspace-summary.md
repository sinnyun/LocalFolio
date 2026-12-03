# LocalFolio 工作台架构优化与工作区设计总览

日期 2026-12-03 · 审查基准 `dd3e976`

LocalFolio 的工作台已经能承载后续扩展。现有工作区可以单独装配，归档和 Eagle 功能插件可以按需启停。建议保留外壳、布局框架、业务内容和 DSH 桥接的现有分工，优先修好**文件交接、插件装配与存储、后台任务结果与恢复**。这三组改动为八个工作区完善各自流程提供基础。

本文汇总该基准下的审查发现、依赖图复核、工作区目标形态、基础能力取舍和建议实施顺序。仓库另有 [2026-12-01 架构与 DSH 复用方案](./2026-12-architecture-and-dsh-reuse-plan.md) 和 [2026-12-02 插件规划一致性审查](./2026-12-02-plugin-conformance-audit.md)。这些文档各有审查基准，应按对应版本阅读插件数量和发现。

## 1. 架构边界与依赖图

- **外壳与布局框架**。外壳负责工作台进出、工作区导航、标题条和悬浮面板。形态 A 使用 `folioFrame.WorkspaceHost`，由布局框架管理左、中、右、底四区、布局记忆和区域错误隔离。形态 B 由工作区渲染整个内容区。功能插槽由内容所有者提供。 [外壳与框架分工](../adr/0003-shell-owns-window-and-workspace-frame-owns-app-regions.md) · [内容插槽归属](../adr/0013-slots-belong-to-content-owners.md)
- **插件协作与 UI**。运行期通过 Cordis 服务、Slot 和运行时动作协作。经 DSH Client 声明的基础能力 `/client` 库入口用于共享 UI。原生右键菜单、拖拽和下载或另存为统一经 `folioInteractions`。基础控件和图标沿用 `base-ui-kit`、`lucide-react` 与 DSH 主题令牌。 [文件浏览面 ADR](../adr/0012-file-browsing-surface-is-a-base-capability.md) · [原生交互桥接 ADR](../adr/0008-native-desktop-interactions-go-through-a-bridge-service.md)
- **数据归属**。插件状态通过 `folioStorage.forPlugin(id)` 落在 LocalFolio 的独立数据根。工作区按需使用 DSH 底层文件服务，并各自拥有界面、业务数据及生命周期。共享物料目录的全局选项和模板共用，项目桶用工作区和项目标识联合定位。 [文件能力边界](../adr/0001-reuse-dsh-file-capabilities-without-dsh-workspace-model.md) · [共享物料数据](../adr/0014-shared-material-forms-and-tracedraw-files.md)
- **依赖图复核**。图表覆盖 8 个正式工作区、42 个产品插件、7 个测试插件、1 个内部扩展 tldraw。157 条去重后的声明边来自默认插件清单、Client `inject` 与 `external`，含指向 DSH 插件的边。另标了 5 条重点运行期联动，详见 §3。声明图没有发现环。对 381 个产品源码文件的静态扫描中，识别到的跨插件导入均使用已声明的 Client `/client` 库入口。 [产品套件](../../bundles/workbench-suite/package.json) · [测试套件](../../bundles/test-suite/package.json) · [默认清单](../../plugins/base-runtime-host/src/default-manifest.ts)
- **图表交付**。随对话交付的离线 HTML 名为 `LocalFolio-插件及功能依赖图.html`。它支持按工作区或套件展开、按插件或服务搜索、逐层查看依赖及跳转到直接使用方。图表把声明依赖和重点运行期联动分别标出。tldraw 侧面板未连接成功，实际交付为本地 HTML。

## 2. 基础架构发现与整改

### 2.1 文件路由和四区工作区的目标交付

外壳能生成 `{ openFile }`，但 `WorkspaceHost` 向框架只传工作区 ID，应用的 `Provider` 也收不到打开目标。物料已认领 `.vectorcraft`，从外壳打开时会切到物料工作区，文件却未自动加入项目。外壳服务与工作区视图各自实现文件匹配，对无人认领的扩展名也有不同行为。 [外壳服务](../../plugins/base-shell-ui/src/client.tsx#L116) · [视图路由](../../plugins/base-shell-ui/src/shell/FolioShell.tsx#L86) · [框架入口](../../plugins/base-frame-ui/src/frame/service.ts#L60) · [物料现有限制](../../plugins/workspace-materials-ui/docs/DETAIL.md#L148)

统一路由入口，约定工作区目标的交付和消费、无人认领时的反馈，以及文件可由多个工作区打开时的选择规则。外壳负责送达目标，工作区负责解释并执行。验收先走「搜索结果 → 文件浏览器定位并选中」和「打开 `.vectorcraft` → 物料接收文件」，再复用到其他交接。业务处理失败后应能明确反馈与重试，避免重复导入。

### 2.2 插件装配名单与持久化清单

两套套件各自的 `package.json` 与 `cordis.patch.yml`、默认插件清单和开发脚本需要手工同步。基准版本上 42 个产品插件、7 个测试插件、28 个 Client 验证条目均匹配。临时目录里，一份缺少 TraceDraw 的有效旧清单会被原样返回。损坏清单触发恢复分支时，`write()` 又先读取同一文件，最终仍报 `json_store_corrupt`。 [产品装配清单](../../bundles/workbench-suite/cordis.patch.yml) · [开发验证名单](../../scripts/lfdev.ps1#L43) · [运行时清单读写](../../plugins/base-runtime-host/src/host.ts#L183)

用一处仓库内权威声明派生套件与验证名单，将产品目录元数据与用户设置分开持久化。明确新增、移除和重命名插件时的合并规则，保留有效用户设置。区分旧版迁移、损坏恢复、未来版本与首次安装。恢复前保留坏文件或给出明确修复入口。新增插件时继续检查测试套件隔离、依赖声明和真实 boot payload。

### 2.3 JSON Store 写入协调和开发数据隔离

同一文件创建两个 JSON Store 实例并发递增，最终数值为 `1`，预期为 `2`。当前队列位于实例内部，普通 `write()` 也未进入同一队列。原子替换可以保护文件完整性，读改写需要单独协调。开发脚本隔离了 DSH profile 与端口，默认仍使用同一个 LocalFolio 数据根。 [存储工厂](../../plugins/base-storage-host/src/host.ts#L58) · [写入实现](../../plugins/base-storage-host/src/fs-seam.ts#L371) · [数据根](../../plugins/base-storage-host/src/paths.ts#L8) · [调试启动](../../scripts/lfdev.ps1#L185)

先让 `lfdev` 按 profile 使用独立数据根，再以规范化文件路径协调进程内的 `write` 与 `update`。验证两个实例并发更新、失败后再写和旧数据可读。产品如需多个进程共用同一数据根，再确定锁、冲突或单写入者策略。

### 2.4 客户端运行时事件生命周期

退出工作台会卸载工作台的 SSE 连接。仍可见的任务监控悬浮面板此时靠 10 秒轮询更新。画板也会自行建立 SSE 连接。由外壳客户端插件统一持有现有事件连接，供工作区与悬浮面板共享。验收包括工作台关闭、画板打开、网络重连、重连后的数据刷新与去重。 [外壳挂载](../../plugins/base-shell-ui/src/client.tsx#L374) · [任务订阅与轮询](../../plugins/base-tasks-ui/src/use-folio-tasks.ts#L185) · [画板事件](../../plugins/workspace-canvas-ui/src/hooks/use-canvas-document.ts#L222)

### 2.5 跨插件动作契约

Host 通过 schema 校验入参，Client 用字符串动作名和调用方填写的泛型读取返回值。改入参或返回结构时，编译无法检查两端是否一致。从下一条新增或变更的跨插件动作开始，在相应业务契约中共享动作 ID、输入 schema 和输出类型，并用真实 RPC 路由验证调用。已有危险动作继续遵循二阶段确认和幂等要求。 [动作定义](../../libs/base-contract/src/action.ts#L113) · [Client RPC](../../libs/base-contract/src/rpc-client.ts#L74) · [确认策略 ADR](../adr/0010-critical-actions-require-two-phase-confirmation.md)


## 3. 运行期耦合与重复实现

| 检查项 | 现状与影响 | 整改方向 |
|---|---|---|
| 文件浏览接入项目库 | `base-files-host` 可选读取 `folioProjectsHost`，以合并归档目录、虚拟条目和实体化文件。项目库关闭时普通目录仍能浏览。文件浏览 Host 与 Client 都拼接 `/lf/projects/thumb`，项目缩略图路由一改就牵动两处。 | 保留可选解析能力，由归档提供方返回可用的缩略图 URL 或可解析引用。业务路由由提供方维护。 |
| 路径与目录监听 | `base-fs-host` 与 `base-files-host` 分别实现路径规范化、父目录和面包屑。同一个带引号的 Windows 路径，前者去掉引号，后者保留。文件浏览和物料正式装配均可用 `folioFs.watchDirectory`，仍各自保留 Node 监听回退。 | 先确认路径兼容规则，再统一基础路径逻辑和监听实现。验证缺失文件名、事件合并、自写入抑制和卸载清理。物料保留文件筛选、VectorCraft 前台轮询及业务事件翻译。 |
| 环境检测条目 | Everything、`es.exe`、VectorCraft 同时出现在基础目录与业务注册。合并后部分字段取自基础目录，例如候选路径与下载，业务插件提供实际状态与配置回调。 | 逐项明确描述、检测、下载、配置字段和回退的所有者，收拢重复定义。验证插件启用、卸载及安装后写回路径。基础检测继续提供统一界面。 |
| 扩展注册表 | 文件浏览和项目库分别维护 Map、排序快照、订阅、同 ID 热替换和旧 disposer 防误删。 | 下一次新增同类注册表时，考虑共用小型注册表实现。文件浏览和项目库分别定义业务插槽，布局框架继续负责区域几何。 |

证据见 [项目兼容服务](../../plugins/base-files-host/src/host.ts#L644)、[归档预览 URL](../../plugins/base-files-host/src/fs-ops.ts#L485)、[Client 缩略图 URL](../../plugins/base-files-ui/src/format.ts#L97)、[基础路径](../../plugins/base-fs-host/src/classify.ts#L39)、[浏览路径](../../plugins/base-files-host/src/classify.ts#L78)、[基础目录监听](../../plugins/base-fs-host/src/watcher.ts#L16)、[文件监听回退](../../plugins/base-files-host/src/watcher.ts#L19)、[物料监听回退](../../plugins/workspace-materials-host/src/watcher.ts#L18)、[工具目录](../../plugins/base-env-check-host/src/catalog.ts#L146)、[工具合并](../../plugins/base-env-check-host/src/service.ts#L141)、[全盘搜索注册](../../plugins/workspace-search-host/src/host.ts#L237)、[物料注册](../../plugins/workspace-materials-host/src/host.ts#L319)、[文件浏览注册表](../../plugins/base-files-ui/src/extension-registry.ts#L14)和[项目库注册表](../../plugins/workspace-projects-ui/src/extension-registry.ts#L9)。

依赖图的 5 条重点运行期联动为：文件浏览 Host → 项目库（归档可选服务），文件浏览 Client → 项目库（缩略图路由），文件浏览 Host → 后台任务（复制和移动），环境检测 Host → 全盘搜索（Everything 配置 RPC 回退），环境检测 Host → 物料（VectorCraft 配置 RPC 回退）。

现有复用可以继续扩展。文件浏览器和进行中项目共用浏览四区装配、文件动作和检查器，工作区差异主要由左侧导航和局部扩展承接。项目库与文件浏览共用集合视图。物料和 TraceDraw 共用表单、全局选项及模板，项目数据各自隔离。任务执行、缩略图生成、集合虚拟化已有共同提供方。递归目录搜索和 Everything 全盘路径索引分别服务当前范围与全盘发现。 [共享浏览 ADR](../adr/0012-file-browsing-surface-is-a-base-capability.md) · [共享物料 ADR](../adr/0014-shared-material-forms-and-tracedraw-files.md) · [目录搜索](../../plugins/base-files-host/src/search.ts#L209) · [全盘搜索](../../plugins/workspace-search-host/src/host.ts#L148)

## 4. 八个工作区的成熟形态

### 4.1 文件浏览器

**用途与界面**。形态 A。左侧保留快捷位置、收藏、驱动器和文件树，中区以可独立导航的双栏为主，继续使用网格、瀑布、等高和列表等集合视图。右侧按选中项展示预览与属性，底部显示文件操作与传输进度。

**目标流程**。从搜索或其他工作区跳入后直接定位目录、选中并预览目标。复制、移动、批量重命名等动作执行前能核对目标与冲突策略，执行后能查看成功项、失败项和输出位置。归档条目通过同一打开入口按需提取，原件与缩略图保持各自用途。

**能力配合**。复用 `base-files-ui`、`base-collection-ui`、`folioFs`、`folioInteractions`、`folioTasks` 和缩略图能力。优先统一路径、监听与归档条目解析。Office 预览在需求明确时评估 `officeKit` 并通过现有预览入口接入。 [文件浏览说明](../../plugins/workspace-files-ui/docs/DETAIL.md) · [基础浏览面](../../plugins/base-files-ui/docs/DETAIL.md)

### 4.2 进行中项目

**用途与界面**。形态 A。左侧选择当前进行中项目，树根固定在该目录，中区、右侧检查器和底栏复用文件浏览面。左栏用于恢复项目工作位置，右栏保持独立参考位置。

**目标流程**。现有项目选择恢复扩展到每个项目上次所在的子目录，并支持少量常用位置。失效目录保留用户记录，重新定位后恢复工作。完工时提供显式「交给项目库」，由项目库确认归档目的地并建立自己的记录。进行中项目移除仍只处理该工作区的记录。

**能力配合**。项目根、显示名和恢复偏好归 `workspace-active-host`，共享文件浏览能力继续通过参数与 `folioFiles` 扩展接入。交给项目库时传目录和用户选择，各自维护业务记录。 [进行中项目说明](../../plugins/workspace-active-ui/docs/DETAIL.md) · [领域术语](../../GLOSSARY.md)

### 4.3 画板

**用途与界面**。形态 A。左侧管理画板，中间保留完整 tldraw 画布，按需展开链接检查，底栏显示保存状态与失效链接。能够看出素材来自本地原图、托管导入、归档或 Eagle。

**目标流程**。补显式保存重试、异常退出恢复和来源提示。LOD 代理可重建，断链时给出重新选择和批量重定位入口。归档提取出来的临时路径可能随缓存淘汰。长期保留时，由消费者选择可重新解析的归档引用或导入由画板管理的副本。

**能力配合**。画板拥有 tldraw 文档、撤销与视口、素材链接和 LOD 策略。继续用 `folioNative` 和文件交互处理选择、拖拽和定位，Eagle 通过现有来源提供方接入。浏览器导入如需换底层，先核实 DSH 暂存回执和清理能否独立于 Session。 [画板说明](../../plugins/workspace-canvas-ui/docs/DETAIL.md) · [跨工作区拖拽](../../libs/base-contract/src/interactions.ts#L46) · [归档提取缓存](../../plugins/feature-archive-host/docs/DETAIL.md#L5)

### 4.4 物料

**用途与界面**。形态 A。左侧是项目与 VectorCraft 文件。中区保留页面总览、单页编辑和物料数据管理。总览负责选页、排序、导出，单页编辑显示页面预览和信息表单。底栏展示当前文件、联动和导出状态。

**目标流程**。打开 `.vectorcraft` 后进入正确文件和项目。明确区分外部编辑、未保存草稿和 CLI 模式，有冲突时展示各自状态。导出前核对页序、命名、输出目录。当前导出已排入任务服务，但动作等待完成且缺少逐项重试契约。建议提交后返回任务 ID，固化选页、页序和输出计划。独立图片按页反馈与重试，合并 PDF 按整份重试，结果可从任务监控直达输出。

**能力配合**。`.vectorcraft` 是源文件，共享目录和信息表单由基础物料插件负责。VectorCraft CLI、前台控制、文件冲突和输出策略由物料工作区掌握。选择和定位走原生能力，长期任务走 `folioTasks`。 [物料界面](../../plugins/workspace-materials-ui/docs/DETAIL.md#L45) · [导出动作](../../plugins/workspace-materials-host/src/actions-pages.ts#L547) · [文件真源 ADR](../adr/0007-vectorcraft-files-stay-the-single-source-of-truth.md)


### 4.5 TraceDraw

**用途与界面**。形态 A。左侧选择样式、分类与工具，中区负责单份填写或批量列映射，右侧检查变量、样式结构和布局，底栏提示 TraceDraw 连接状态。批量界面沿用表格粘贴、CSV 导入、列映射、勾选行和拼版预览。

**目标流程**。选样式、填数据或确认列映射、预览拼版、生成图稿、在 TraceDraw 中继续编辑并保存。提前提示缺列、无效值及可检测的版面问题。界面分别呈现「已生成并打开」和「已保存到用户选择的位置」。模板后续增加图像变量、分页或其他样式时，继续沿用表格输入与任务控制。

**能力配合**。复用 `folioMaterialForms`、`folioTableEditor`、`folioTasks` 和 DSH `mcpManager` / `tools.execute`。TraceDraw 自己负责样式解释、拼版、活动标签页识别和写入保护。当前 README 把流程描述为生产图稿加 JSON 的物料文件夹，代码中的样式克隆和批量路径把图稿写入插件缓存暂存后交给桌面窗口打开。少数已识别的安全草稿支持原地更新。形态设计以这些源码行为为基线，后续同步 README。 [README 工作区表](../../README.md#L56) · [TraceDraw 批量交互](../../plugins/workspace-tracedraw-ui/docs/DETAIL.md) · [窗口与暂存](../../plugins/workspace-tracedraw-host/src/window-session.ts#L215) · [批量任务](../../plugins/workspace-tracedraw-host/src/batch-actions.ts#L26)

### 4.6 项目库

**用途与界面**。形态 A。维持项目总览和项目内部两层。总览负责找项目、看变更和库分布，内部负责浏览原件、归档项和文件元数据。右侧检查器显示归档位置、最近校验与恢复入口。AI 标签和摘要帮助检索，可由用户复核编辑。

**目标流程**。通过独立入口接收进行中项目提交的目录。归档前核对目的地和源文件处置策略，完成后能校验归档、发现仅在归档中的条目、提取单件或恢复到用户指定位置。重点验收在源文件已按所选策略处置后，归档仍能被浏览、定位和提取。

**能力配合**。项目库拥有扫描、就地清单、增量变更和项目索引。归档、校验、提取、恢复继续通过 `feature-archive-host` 提供。集合视图、缩略图、任务、LLM 和原生交互用现有基础能力。其他工作区通过提供方访问可解析的文件引用。 [项目库界面](../../plugins/workspace-projects-ui/docs/DETAIL.md) · [归档动作](../../plugins/feature-archive-host/docs/DETAIL.md#L11)

### 4.7 任务监控

**用途与界面**。形态 A。工作区显示可按工作区、项目和状态筛选的任务列表及选中任务明细，保留历史与子项结果。悬浮面板聚焦正在运行和待处理的任务，随客户端实时更新。

**目标流程**。单个任务可看出由谁发起、进度在哪、产出了什么、下一步能做什么。保留暂停、停止、继续、取消及失败项重试的语义，按生产者实际支持的能力显示控件。任务停止或进程重启后，可用既有重试处理器继续未完成项。结果可返回业务现场或打开输出。

**能力配合**。`base-tasks-host/ui` 负责队列、并发、账本、状态展示和重试调度。生产者负责进度单位、重试输入、重复执行规则、结果及来源位置。用共享的客户端 SSE 连接给工作区和悬浮面板更新，用现有轮询作为降级。 [任务监控说明](../../plugins/workspace-monitor-ui/docs/DETAIL.md) · [任务重试契约](../../libs/base-contract/src/tasks.ts#L85)

### 4.8 全盘搜索

**用途与界面**。形态 B。保持顶部查询与范围筛选、键盘游标移动和结果列表。根据条目增加按需轻量预览及打开动作。支持定位到文件浏览器、把文件夹添加为进行中项目，以及向能处理该类型的工作区交付文件。

**目标流程**。HTTP 和 `es.exe` 按实际能力显示结果数量、上限和能否继续加载。新查询取消旧查询。通道不可用时让用户知道如何恢复。搜索命中后交接到指定工作区并定位到结果，省去重新找路径。

**能力配合**。Everything 继续提供全盘路径候选。文件浏览器提供目录内递归搜索，共享查询语法处理本地元数据。正文检索需求确定后，再评估 DSH ripgrep，并提供有范围的入口。 [搜索界面与限制](../../plugins/workspace-search-ui/docs/DETAIL.md) · [HTTP 通道](../../plugins/workspace-search-host/src/providers/http.ts) · [DSH 搜索接入点](../DSH-PLUGIN-REFERENCE.md#L430)

## 5. 基础能力归属与新增条件

| 能力 | 先扩展什么 | 新插件的条件或例子 |
|---|---|---|
| 导航目标的传递 | 扩展 `base-shell-ui` 和 `base-frame-ui`，沿用现有注册与工作区形态。先打通搜索到文件浏览和外壳打开 `.vectorcraft`。 | 两条主链可使用现有插件完成。 |
| 文件引用、预览和实体化 | 先区分长期保存的引用、显示用 URL、临时可用路径及托管副本。复用项目文件解析器、`folioFs`、`folioInteractions`，由提供方返回可用引用或 URL。 | 当画板和另一项能力，例如文件收藏，都需要跨重启保存多来源引用时，再评估独立的资源解析插件。 |
| 后台任务和输出 | 扩展 `base-tasks-host/ui` 的结果契约、来源定位和恢复信息。用物料导出与 TraceDraw 拼版验证不同颗粒度。 | 现有任务队列和账本承接执行。生产者分别维护选页、快照、输出与重试。 |
| 路径、监听和通用扩展注册 | 路径与目录监听统一到现有基础文件能力。可以共享扩展注册机制，继续由内容所有者声明业务插槽。 | 若有更多稳定消费者，再决定把实现放入共享库还是现有基础插件。 |
| 原生交互、外部执行、选择器与预览 | 优先使用 `folioNative`、`folioFs`、`folioInteractions`、共享依赖检测和 DSH 已有服务。保持业务窗口控制和文件格式规则归工作区。 | 经目标 profile 验证且确有多个消费者需要同一接入、现有桥接职责无法容纳时，增加薄桥接插件。 |
| 物料表单、目录和表格 | 沿用 `base-material-forms-host/ui` 与 `base-table-editor-ui`。复用全局选项、模板、表单和批量输入，项目桶按工作区隔离。 | 模板解释、图稿写入、VectorCraft 页面同步和最终保存分别由工作区处理。 |


## 6. DSH 能力核对与接入原则

新增外部命令调用、文件或目录选择、文档预览、全文检索、定时调度、快捷键或浏览器大文件上传时，先查 [DSH 参考 §4 服务与能力](../DSH-PLUGIN-REFERENCE.md#L249) 与 [§5 任务索引](../DSH-PLUGIN-REFERENCE.md#L389)，再在 [§7 本机清单](../DSH-PLUGIN-REFERENCE.md#L530) 核对 `本机 ✓`。清单记录的是本机包可用性，具体服务还需在目标 profile 实测。若保留自建实现，在相应改动里说明具体兼容性或生命周期原因。

| 场景 | 先验证的能力 | LocalFolio 需要保有的职责 |
|---|---|---|
| 文件系统与存储 | `ctx.fs`、本机 `fs-local`，以及适用的底层列举、预览、搜索与变更能力 | 文件浏览作用域由 LocalFolio 负责。插件数据留在自己的存储命名空间，写入协调和兼容迁移由存储层保障。 |
| 外部进程和 MCP | `ctx.subprocess` 和已核对的 `subprocess-local`。按 profile 验证进程树、退出及取消。TraceDraw 沿用 `mcp-manager`。 | 配置、命令参数、结果解读、窗口和业务保护由对应插件负责。 |
| 文件或目录选择与桌面打开 | `ctx.directoryPicker` 的原生和浏览实现、已装的 `host-open-in-app`，以及现有 `folioNative` | 业务只约定选择对象和后续动作。文件多选与浏览器降级按实际能力接入。 |
| Office 与全文检索 | `office-kit`、`tool-fs-search` 和 DSH 的 ripgrep 接入 | Office 由已有预览入口按需求增加。正文检索显示明确范围，Everything 继续承担全盘路径发现。 |
| 浏览器大文件导入 | `client-file-upload` 及相关暂存回执 | 核对能否脱离 Session 消费回执、完成导入与清理。画板的素材仍由自己的托管目录管理。 |
| 快捷键与调度 | `client-shortcuts`、`ctx.shortcuts`。需要定时触发时核实 `ctx.schedule` 的交付语义。 | 工作区约定快捷键作用域和输入框焦点。LocalFolio 的批量执行、逐项进度与持久重试继续由 `folioTasks` 承接。 |

按需新增插件时，同步产品或测试套件的 `package.json` 和 `cordis.patch.yml`、默认插件清单和开发验证名单。已有工作区的扩展优先走 Cordis 服务、Slot 或对应业务注册接口。耗时扫描、导出、导入和拼版交给 Host、Worker 或任务队列，界面保持可操作。 [项目开发规则](../../AGENTS.md) · [新增工作区接入清单](../../README.md#L245)

## 7. 实施顺序与验收

1. **打通文件交接，同时修复配置和存储。** 统一文件路由，验证全盘搜索结果能打开文件浏览器并选中结果，`.vectorcraft` 能交付给物料应用。并行补清单派生、旧清单升级、损坏文件恢复、开发数据根隔离和同文件并发更新。路径规范化与监听共用要先覆盖当前 Windows 输入和回退场景。
2. **验证归档资源能长期复用。** 让归档提供方返回可用预览与文件引用。验证项目库关闭时普通浏览仍可用。把归档素材交给画板后，清理提取缓存并重启，再确认归档引用能重新解析或托管副本仍可用。同步核对画板保存失败重试与退出恢复。
3. **统一任务事件、输出与恢复。** 客户端共享 SSE，并验证工作台关闭时悬浮面板仍可更新。物料导出与 TraceDraw 批量生成作为两类验收用例，覆盖提交后继续工作、部分失败、重试、重启后的恢复、已生成与已保存的区分、输出位置。影响动作入参或返回值时，同步共享契约和真实 RPC 集成测试。
4. **补齐工作现场恢复与归档交接。** 进行中项目恢复上次子目录，右栏继续保持独立参考位置。显式交给项目库后，核对目录、目标库和用户选择。项目库通过现有归档插件验证校验、单件提取和恢复。
5. **随实际消费者逐步收拢。** 环境检测先明确字段所有者并测启停，再移除重复定义。扩展注册表随下一处同类需求提取。Office、正文检索、浏览器流式导入、新资源解析能力按实际使用需求和目标 profile 实测决定接入方式。

开发内环优先运行受影响插件的测试和类型检查。工作区或多插件依赖变化时使用 `pnpm test:workspace <ID>`。共享契约、Host 动作形状及打包相关改动按项目规则扩大检查范围。Host 或清单改动后重启开发实例。涉及外壳、UI 或多插件协作时执行 DSH 真机清单。 [开发与验证](../local-development.md#L204) · [真机验收](../local-development.md#L266)

## 8. 已有证据与未验证范围

| 检查 | 结果 |
|---|---|
| 第一轮基础架构检查 | 共 102 项测试通过，其中基础能力和 RPC 定向 61 项，物料、TraceDraw、设置及任务 UI 等定向 21 项，工作区装配与集成 20 项。8 个正式工作区通过隔离装配，归档和 Eagle 等可选扩展可以卸载。 |
| 插件耦合与复用复核 | 另一轮 102 项定向测试通过，含工作区装配和文件、环境检测、物料、搜索等相关插件。与第一轮覆盖有重叠。 |
| 名单与依赖图 | 核对了 42 个产品插件、7 个测试插件和 28 个 Client 验证条目。图表验证过搜索、逐层展开、依赖跳转和内部扩展宿主显示。 |
| 临时目录与源码验证 | 实际复现了旧清单漏新增插件、损坏清单恢复失败、同文件并发更新丢一次写入，以及两套 Windows 路径处理的差异。文件交付、SSE 生命周期、归档路由和工具字段所有者由对应源码与现有文档核对。 |
| 真机与性能 | DSH 桌面挂载、目标 profile 下的候选复用服务、外部程序协作和实际运行性能尚待验证。此前没有修改应用代码。 |

相关集成测试见 [工作区隔离装配](../../tests/workspaces/workspace-assembly.test.ts) 和 [工作区界面与 RPC](../../tests/workspaces/workspace-view.test.tsx)。

