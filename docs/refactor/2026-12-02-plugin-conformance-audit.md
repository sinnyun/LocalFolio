# LocalFolio 插件规划一致性审查

审查日期为 2026-12-02。基准为 `main` 上的 `0257b820b31e8e68ccaf9d979936e97e078e4c57`（`v0.3.0-alpha.29`）及审查开始时项目库 Host 和 UI 的两处未提交改动。范围包括 48 个插件、2 个套件、`libs/base-contract`、默认清单与本地装载脚本。判断依据是仓库规则、架构决策、插件详文、两份重构计划及可取得的本地规格。 [AGENTS.md](../../AGENTS.md) · [12 月架构与 DSH 复用方案](2026-12-architecture-and-dsh-reuse-plan.md) · [11 月文件体积治理方案](2026-11-file-size-split-plan.md) · [实施计划](../../tasks/plan.md)

## 总结

工作台的外壳、四区框架、工作区与功能扩展总体按规划分层。文件浏览器和进行中项目确实共用文件浏览面，Eagle 已迁入桥接层，画板和缩略图扩展经服务挂接，产品包已隔离测试界面。共享物料目录和表单同时服务 VectorCraft 与 TraceDraw。全仓类型检查、构建、产物检查、打包和测试通过。

优先处理三件事。第一，OfficeKit 适配代码已经接线，但和本机 DSH 接口不匹配。第二，VectorCraft 页面删除会保存源文件并移除旁路数据，动作缺少 ADR-0010 要求的二阶段确认。第三，TraceDraw 实现已切换到窗口操作，部分用户文档和历史验收仍承诺独立文件夹生成和原文件更新。若要据本报告安排后续实施，先明确 TraceDraw 当前交付口径，再更新相应的规格和验收项。

## 一、开发规范与行为检查

### 高优先级

| 编号 | 发现与影响 | 修正与验收 |
| --- | --- | --- |
| A1 | **OfficeKit 缩略图适配与本机接口不匹配。** DSH `0.2.2-rc.5` 的 `OfficeKitSource` 要求 `key`、`version`、可选 `bytes` 和 `read(signal, maxBytes)`，输出为包含 `png` 的 `OfficeImage`。本地适配器传函数作 `source`，并把返回项当裸字节。按真实结果形状喂给适配器，`generate` 返回 `null`。现有测试模拟裸字节，无法发现偏差。 [适配器](../../plugins/base-thumbs-host/src/office-provider.ts#L6) · [现有测试](../../plugins/base-thumbs-host/src/__tests__/thumbs-host.test.ts#L329) | 对齐宿主来源契约和 `images[0].png`，给测试使用同形状的夹具，再用一份本地 Office 文档核对缩略图链路。 |
| A2 | **物料页面删除缺少二阶段确认。** `materials.pages.delete` 是 `tier: 'delete'`，随后执行画板及对象删除、保存源文件、清理 sidecar。该动作未声明 `risk: 'critical'`，动作体也未建立撤销或恢复步骤。与 ADR-0010 的不可逆动作保护要求不符。 [删除动作](../../plugins/workspace-materials-host/src/actions-pages.ts#L311) · [ADR-0010](../adr/0010-critical-actions-require-two-phase-confirmation.md) | 给动作声明关键风险，同步 UI 确认入口。验证首次 RPC 只返回挑战，确认后执行，重复提交保持幂等。 |
| A3 | **文件名搜索的 ripgrep 路径绕过原有边界。** 适配器先追加完整 stdout，再筛选结果，且未传入 `maxScanned`。超时有部分输出时会继续处理该输出，最终可能返回 `truncated: false`。目录规模足够大时，结果缺失或扫描超限对调用方不可见。 [搜索后端](../../plugins/base-files-host/src/search.ts#L32) · [上限和回退](../../plugins/base-files-host/src/search.ts#L189) | 消费 DSH 的流式输出接口，在实际扫描时执行扫描量、匹配量和时间预算。以空目录、无匹配、部分输出后超时及大目录验收两条路径的结果语义。 |

### 结构与工作流偏差

| 编号 | 发现与影响 | 修正与验收 |
| --- | --- | --- |
| A4 | **长任务控制覆盖不完整。** 物料导出已接任务队列和底栏，允许取消，实际只在进度回调检查取消信号，运行中的 VectorCraft 导出不会收到该信号。未提供暂停或任务重试入口。TraceDraw 的窗口连接、模板写入、添加文本走 `observeTask`，看得到活动和结果，任务记录明确关闭暂停和取消。 [物料导出](../../plugins/workspace-materials-host/src/actions-pages.ts#L584) · [TraceDraw 接线](../../plugins/workspace-tracedraw-host/src/host.ts#L201) · [活动语义](../../plugins/base-tasks-host/src/task-run.ts#L54) | 把取消传到可取消的子进程，在安全步骤边界暂停或继续。对模板写入等外部副作用明确安全重试方式，避免重复创建页或覆盖用户当前编辑。 |
| A5 | **环境检查底座仍识别上层业务。** Catalog 写死归档、Everything、项目库、Eagle 等插件、动作和配置读写，Eagle 还有专用探测路径。新增或改名上层工具仍要更新底座，12 月原计划 P0 的注册反转未完成。 [Catalog](../../plugins/base-env-check-host/src/catalog.ts#L77) · [Eagle 探测](../../plugins/base-env-check-host/src/service.ts#L332) | 按 Cordis 生命周期由消费方注册探测和配置处理，底座保留通用探测、下载和自定义项。 |
| A6 | **文件浏览底座仍承载归档项目语义。** Host 与 UI 均拼接项目库缩略图和媒体路由，底座模型还带 `archiveOnly`、项目相对路径及归档专用文案。两个工作区已复用同一界面，六个扩展点也已接入。剩余问题是通用浏览面仍需理解归档项目。 [Host 路由](../../plugins/base-files-host/src/fs-ops.ts#L446) · [UI URL](../../plugins/base-files-ui/src/format.ts#L78) · [扩展渲染](../../plugins/base-files-ui/src/components/FilesExtensionSlot.tsx) | 用统一虚拟文件描述符传递可读媒体、只读原因及物化动作，将项目库路由和归档策略交给提供者。 |
| A7 | **归档与项目库边界仍有双向知识。** 归档已经以注册方式挂接项目库。项目库仍监听归档事件和归档补图任务，`.folio-meta` 隐藏设置由归档配置控制。 [项目库事件](../../plugins/workspace-projects-ui/src/hooks/use-projects-data.ts#L486) · [归档设置](../../plugins/feature-archive-host/src/archive-actions-tools.ts#L48) | 由领域所有者管理目录策略，插件通过项目级失效事件或扩展契约同步。验收覆盖单独启停归档和 Eagle 缩略图插件。 |
| A8 | **项目库新增位置恢复有竞态。** 当前未提交改动把位置写进本插件命名空间，边界正确。UI 可在加载位置期间被操作，位置响应稍后会覆盖当下选择。读取失败会把恢复状态推进到应用完成，后续 effect 仍可能用默认值写回。保存失败被静默吞掉。 [Host 存储与动作](../../plugins/workspace-projects-host/src/actions-organization.ts#L35) · [UI 恢复与写回](../../plugins/workspace-projects-ui/src/hooks/use-projects-data.ts#L165) | 区分读取失败和成功读取空状态，避免晚到响应覆盖已经发生的交互。检验慢请求、读取失败和快速切换场景。此项只适用于审查时工作树。 |
| A9 | **工作区排序和依赖清单有新漂移。** 项目库与 TraceDraw 的工作区 `order` 都是 5。旧方案中的三个 `order: 6` 冲突已解除。画板 Host 与物料 Host 实际必需注入 `folioTasks`，默认清单对应 `dependsOn` 均缺 `base-tasks-host`。这影响工作区顺序的明确性及清单依赖展示。 [项目库](../../plugins/workspace-projects-ui/src/client.tsx#L67) · [TraceDraw](../../plugins/workspace-tracedraw-ui/src/client.tsx#L45) · [画板注入](../../plugins/workspace-canvas-host/src/host.ts#L387) · [物料注入](../../plugins/workspace-materials-host/src/host.ts#L299) · [默认清单](../../plugins/base-runtime-host/src/default-manifest.ts#L368) | 给产品工作区分配唯一顺序，对照 Cordis 必需注入和 DSH Client 声明校验清单边。npm 依赖与运行时服务分别核对。 |
| A10 | **存储规则与现有浏览器偏好写法需要对齐。** 外壳、框架、文件浏览、项目库、画板、任务监控仍在浏览器存储写持久偏好。它们未触碰 DSH 会话文件，但按 AGENTS 对「所有插件持久化数据」的字面要求，缺少明确例外。Everything 与 Eagle 桥接还沿用更名前的目录，体现兼容意图。 [当前规则](../../AGENTS.md) · [布局持久化](../../plugins/base-frame-ui/src/frame/store.ts#L173) · [项目库偏好](../../plugins/workspace-projects-ui/src/hooks/use-projects-data.ts#L87) · [旧搜索命名空间](../../plugins/workspace-search-host/src/host.ts#L50) | 明确哪些纯客户端偏好可按浏览器隔离保存。需要跨客户端或重启保持一致的偏好进入插件存储。保留并记载改名兼容路径，迁移后核对数据延续。 |

## 二、规划实现检查

### 12 月架构与 DSH 复用路线图

| 阶段 | 已有实现 | 仍需跟进 |
| --- | --- | --- |
| Phase 1 文档与红线 | DSH 查表已纳入 AGENTS 和 README，参考手册加入常用桌面能力。测试桥接仅随测试套件安装，产品清单中保留禁用记录。Eagle 消费端旧跨插件源码导入已移除。共享图片尺寸解析与媒体格式表已被底座、文件浏览和画板采用。 | 清单依赖与工作区顺序见 A9。文件浏览和画板仍各保留一层读取图片头的封装，可继续合并到 `folioFs`。 [文件浏览](../../plugins/base-files-host/src/classify.ts#L129) · [画板](../../plugins/workspace-canvas-host/src/image-meta.ts#L77) |
| Phase 2 解耦与宿主接入 | Eagle 与搜索完成包名归类。Eagle 缩略图 Host 惰性读取项目库服务，UI 已移除直接调用归档补图 RPC。底座已有 DSH subprocess 优先路径。 | 环境依赖检测尚未改成提供方注册。归档、Everything CLI、VectorCraft 后台 CLI 等仍各有执行封装。目录选择、系统应用打开、终端启动、原子写和 watcher 的收口有遗留。 |
| Phase 3 任务、复用与拆分 | 文件浏览六种扩展接点已接入，导航等几个旧大文件已拆，物料接入 `TaskStatusBar` 并允许请求取消。任务监控已优先读取生产方的工作区元数据。 | 长任务控制见 A4，OfficeKit 见 A1，搜索见 A3。文件浏览的虚拟条目、可选能力按需装配及状态加载仍可收口。任务监控仍有工作区名称和 `thumbs-eagle` 特判。 |
| Phase 4 领域契约 | `base-metadata-ui` 已移除，剪贴板等原语归入 UI Kit。公共 LLM 已抽为 `base-llm-host`。已有物料等领域子路径。 | 项目库 AI 应用仍在工作区中。契约根入口仍导出多个领域模型，归档与项目库耦合仍有 A7。 |

本次核对了 DSH 参考手册 §4、§5 和 §7 的本机列，并读取本机 `app.asar` 中 0.2.2-rc.5 的相关包元数据与接口。随安装包分发只说明本机存在，服务接线和消费结果还需分别验证。 [DSH 参考手册](../DSH-PLUGIN-REFERENCE.md#4-服务与能力-seam-全景)

| DSH 能力 | 本地实现核查 |
| --- | --- |
| 子进程 | `base-native-host` 有 `ctx.subprocess` 优先及 Node 回退。目前 TraceDraw 的程序发现使用该桥接，归档、Everything CLI、VectorCraft、缩略图工具仍有独立执行路径。长期窗口或流式任务需保留其生命周期语义。 [托管实现](../../plugins/base-native-host/src/subprocess.ts#L47) · [归档](../../plugins/feature-archive-host/src/zpaq-runner.ts#L109) · [Everything](../../plugins/workspace-search-host/src/providers/es.ts#L29) · [VectorCraft](../../plugins/workspace-materials-host/src/vectorcraft-session.ts#L206) |
| 目录选择和应用打开 | Windows 目录仍走本地选择框，应用打开与终端仍主要走 native 自建实现，文件浏览还有直接终端回退。目录选择可单独评估 DSH 桌面／浏览双后端，文件多选和另存为按各自需求判断。 [原生选择](../../plugins/base-native-host/src/win-shell.ts#L113) · [终端动作](../../plugins/base-files-host/src/actions-file-ops.ts#L304) |
| 搜索与原子写 | 已使用宿主 ripgrep 解析路径，仍自建进程输出处理和 Node 回退。文件检索当前按名称匹配，规划中的内容检索仍待实施。文件 Host 原子写使用本地实现。 [搜索](../../plugins/base-files-host/src/search.ts#L12) · [原子写](../../plugins/base-fs-host/src/media.ts#L242) |
| Office 预览 | 已注册 OfficeKit 首页缩略图提供者，适配问题见 A1。完整文档预览与实际渲染链路留待验收。 [Provider 注册](../../plugins/base-thumbs-host/src/host.ts#L674) |
| 浏览器上传 | 画板客户端仍用 Base64 分片，Host 维护暂存文件和清理。DSH 上传围绕 Agent 暂存回执，需要先验证工作区接收、归属和回收语义。 [客户端](../../plugins/workspace-canvas-ui/src/browser-import.ts#L33) · [Host 暂存](../../plugins/workspace-canvas-host/src/drop-import.ts#L285) |
| 快捷键、语言表、插件清单 | 外壳已注册可选 DSH 工作台切换命令。框架和物料编辑器仍保有局部键盘监听。代码语言表复用缺少接线证据。插件设置仍消费 LocalFolio 自己的静态清单，动态 inventory 对齐属于路线图。 [外壳快捷键](../../plugins/base-shell-ui/src/client.tsx#L452) · [框架监听](../../plugins/base-frame-ui/src/frame/FrameWorkbench.tsx#L151) · [插件设置](../../plugins/base-settings-ui/src/MyPluginsSection.tsx) |
| LLM、存储、任务与定时 | LLM 已桥接宿主服务。独立插件存储、跨重启任务账本和基于 `webServer` 的 LocalFolio 动作网关符合保留理由。DSH 定时调度是未来能力，当前项目无需因未接入而标违规。 [LLM](../../plugins/base-llm-host/src/host.ts#L68) · [存储](../../plugins/base-storage-host/src/host.ts#L26) · [路线图 §3](2026-12-architecture-and-dsh-reuse-plan.md#三使用-dsh-原生能力优化现有实现与未来功能) |

### 11 月文件体积治理

旧计划的主拆分已有相应模块和验收记录，涉及运行时、任务、缩略图、归档、文件浏览、画板、物料、项目库与场景测试。以源文件物理行计数（含空行），当前 TypeScript／TSX 有 3 个超过 800 行。项目库 Host 的主测试文件超过目标属于回归，另外两个是当前生产代码的治理对象。此处 800 行按仓库的拆分目标处理。 [旧计划附录 B](2026-11-file-size-split-plan.md#附录-b-批次勾选表)

| 现状 | 行数 | 合适的拆分边界 |
| --- | ---: | --- |
| [TraceDraw 样式库](../../plugins/workspace-tracedraw-host/src/style-library.ts) | 1,163 | 样式发现与变量扫描、文档克隆、模板更新脚本 |
| [环境检查服务](../../plugins/base-env-check-host/src/service.ts) | 840 | 探测注册、安装与下载编排、配置适配 |
| [项目库 Host 测试](../../plugins/workspace-projects-host/src/__tests__/projects-host.test.ts) | 845 | 按库配置、项目操作与缓存场景分组并共用 harness |

### TraceDraw 与共享物料交付

共享物料目录契合 ADR-0014。全局选项和模板共用，项目桶按工作区与项目 ID 隔离，已有共享数据时保留幂等迁移行为。通用 UI 通过 `folioMaterialForms` 向两边提供受控表单和 DataManager。进行中项目的独立存储、项目树和文件浏览复用也符合本地规格。 [共享目录](../../plugins/base-material-forms-host/src/catalog.ts) · [共享表单](../../plugins/base-material-forms-ui/src/client.tsx) · [进行中项目](../../plugins/workspace-active-ui/docs/DETAIL.md) · [ADR-0014](../adr/0014-shared-material-forms-and-tracedraw-files.md)

TraceDraw 的文档之间存在两个版本的产品行为。README、CHANGELOG、`tasks/plan.md` 及本地物料历史规格与验收记录承诺生成独立文件夹、图稿与 JSON，并在原文件夹更新和备份。当前 Host 使用 DSH `mcpManager` 的 `--mcp-window` 窗口流程，并按活动文档状态保护已保存文件，这与新版 ADR 和 Host DETAIL 的主方向一致。样式克隆会写插件缓存中的 `staging-*.tdraw`，所以 ADR 的「不保存任何图稿」还应说明临时缓存与用户文档的边界。历史文件流程实测记录不能作为当前窗口流程的验收。 [README](../../README.md#现有工作区) · [CHANGELOG](../../CHANGELOG.md) · [MCP 适配](../../plugins/workspace-tracedraw-host/src/mcp-adapter.ts) · [窗口与暂存](../../plugins/workspace-tracedraw-host/src/window-session.ts#L215) · [Host 详文](../../plugins/workspace-tracedraw-host/docs/DETAIL.md)

## 三、逐插件结论

每行记录该插件的主要职责是否沿规划落地，以及本次有证据的偏差。表内「符合」覆盖已检查的主要接入面。

### 基础能力与桥接（21 个）

| 插件 | 审查结论 |
| --- | --- |
| [`base-collection-ui`](../../plugins/base-collection-ui/docs/DETAIL.md) | 符合共享集合界面定位。目录选择与 DSH 能力仍有重叠，现有文件多选用途需单独保留契约。 |
| [`base-env-check-host`](../../plugins/base-env-check-host/docs/DETAIL.md) | 探测和下载接入任务与隔离存储。上层工具硬编码和大文件见 A5。 |
| [`base-env-check-ui`](../../plugins/base-env-check-ui/docs/DETAIL.md) | 经外壳注册悬浮面板，复用任务订阅与通用 UI。 |
| [`base-files-host`](../../plugins/base-files-host/docs/DETAIL.md) | 两个工作区共用文件动作。搜索预算、归档领域泄漏和终端回退见 A3、A6 及复用表。 |
| [`base-files-ui`](../../plugins/base-files-ui/docs/DETAIL.md) | 符合 ADR-0012 的共享 Client 库形态，扩展点已接入。虚拟归档条目的通用化待完成。 |
| [`base-frame-ui`](../../plugins/base-frame-ui/docs/DETAIL.md) | 符合 ADR-0002/0003/0013，透过服务暴露四区宿主。布局持久化见 A10。 |
| [`base-fs-host`](../../plugins/base-fs-host/docs/DETAIL.md) | 共用文件分类、图片尺寸、媒体流与 watcher 能力。原子写仍自建，部分消费者仍有自有 watcher。 |
| [`base-llm-host`](../../plugins/base-llm-host/docs/DETAIL.md) | 已从项目应用层抽出通用 DSH LLM 与默认模型服务，符合共享方向。 |
| [`base-material-forms-host`](../../plugins/base-material-forms-host/docs/DETAIL.md) | 符合共享目录、作用域隔离与旧目录迁移要求。 |
| [`base-material-forms-ui`](../../plugins/base-material-forms-ui/docs/DETAIL.md) | 通过 Cordis 提供表单和目录管理，绘图逻辑留在消费工作区。 |
| [`base-native-host`](../../plugins/base-native-host/docs/DETAIL.md) | 符合 Windows 能力归 Host 的分层。托管子进程已提供，选择与打开等仍有并行实现。 |
| [`base-runtime-host`](../../plugins/base-runtime-host/docs/DETAIL.md) | 共享 `webServer` 上的 RPC／SSE、动作风控和清单。拆分已完成，运行时依赖展示见 A9。 |
| [`base-settings-ui`](../../plugins/base-settings-ui/docs/DETAIL.md) | 符合设置 Slot 接入方式。动态 DSH 插件状态对齐属于后续工作。 |
| [`base-shell-ui`](../../plugins/base-shell-ui/docs/DETAIL.md) | 遵循外壳与工作区几何分界，窗口层通过 Slot 提供入口。持久化见 A10。 |
| [`base-storage-host`](../../plugins/base-storage-host/docs/DETAIL.md) | 按插件隔离路径并提供校验后的 JSON 存储，符合 ADR-0001 的数据边界。 |
| [`base-tasks-host`](../../plugins/base-tasks-host/docs/DETAIL.md) | 任务账本、并发、进度和任务控制集中，主模块拆分已落地。观察型活动与可控队列能力有区别。 |
| [`base-tasks-ui`](../../plugins/base-tasks-ui/docs/DETAIL.md) | 共用订阅、任务状态和底栏组件，符合基础 UI 定位。 |
| [`base-thumbs-host`](../../plugins/base-thumbs-host/docs/DETAIL.md) | 多级缩略图和 Provider 机制成立。OfficeKit 契约断点见 A1，外部工具执行仍分散。 |
| [`base-ui-kit`](../../plugins/base-ui-kit/docs/DETAIL.md) | 共用实例、主题、弹层、Toast 和剪贴板。原 `base-metadata-ui` 的归并已落地。 |
| [`bridge-dsh-interactions-ui`](../../plugins/bridge-dsh-interactions-ui/docs/DETAIL.md) | 按 ADR-0008 适配右键菜单、文件拖拽和另存为，并提供浏览器降级。 |
| [`bridge-eagle-host`](../../plugins/bridge-eagle-host/docs/DETAIL.md) | Eagle 服务桥接与从 `base-*` 迁移已完成，旧数据命名空间用于兼容。 |

### 工作区（14 个）

| 插件 | 审查结论 |
| --- | --- |
| [`workspace-active-host`](../../plugins/workspace-active-host/docs/DETAIL.md) | 进行中项目存储与项目库分离，动作管理文件夹引用。 |
| [`workspace-active-ui`](../../plugins/workspace-active-ui/docs/DETAIL.md) | 形态 A，复用文件浏览三块区域，定制项目左栏，扩展按工作区 ID 注册。 |
| [`workspace-canvas-host`](../../plugins/workspace-canvas-host/docs/DETAIL.md) | 符合文件链接、LOD 与本地资产方向，画板删除已有关键风险声明。浏览器上传仍自建，任务清单依赖见 A9。 |
| [`workspace-canvas-ui`](../../plugins/workspace-canvas-ui/docs/DETAIL.md) | 形态 A，画布与区域分层符合 ADR-0005，Eagle 功能通过 Provider 接入。 |
| [`workspace-files-ui`](../../plugins/workspace-files-ui/docs/DETAIL.md) | 形态 A，薄装配层，文件浏览交给共享 Client 库。 |
| [`workspace-materials-host`](../../plugins/workspace-materials-host/docs/DETAIL.md) | VectorCraft 源文件与共享目录职责分离，导出接入队列。页面删除、任务控制与清单见 A2、A4、A9。 |
| [`workspace-materials-ui`](../../plugins/workspace-materials-ui/docs/DETAIL.md) | 形态 A，复用物料表单和任务底栏。作用域内快捷键仍用本地监听。 |
| [`workspace-monitor-ui`](../../plugins/workspace-monitor-ui/docs/DETAIL.md) | 形态 A，消费共享任务服务。读取生产方元数据的通用化已启动，仍保留业务范围映射和 Eagle 特判。 |
| [`workspace-projects-host`](../../plugins/workspace-projects-host/docs/DETAIL.md) | 扫描、动作、服务与 Worker 已拆分，共用 LLM 已接入。归档状态领域与项目 AI 功能仍待收敛，测试体积超目标。 |
| [`workspace-projects-ui`](../../plugins/workspace-projects-ui/docs/DETAIL.md) | 形态 A，项目库持有扩展槽。仍感知归档事件，位置恢复竞态及工作区排序见 A7–A9。 |
| [`workspace-search-host`](../../plugins/workspace-search-host/docs/DETAIL.md) | 已归类到工作区，保留 Everything HTTP／CLI 双通道。CLI 未接托管子进程，存储沿用旧命名空间。 |
| [`workspace-search-ui`](../../plugins/workspace-search-ui/docs/DETAIL.md) | 形态 B，直接渲染搜索视图，符合命名和布局规划。 |
| [`workspace-tracedraw-host`](../../plugins/workspace-tracedraw-host/docs/DETAIL.md) | 复用 DSH MCP 和共享物料目录，执行窗口图稿保护。当前窗口流程与历史文件交付冲突，任务控制及样式模块体积待治理。 |
| [`workspace-tracedraw-ui`](../../plugins/workspace-tracedraw-ui/docs/DETAIL.md) | 形态 A，使用共享受控表单并注册样式、模板和文本子界面。顺序与项目库同值，历史宣称的文件夹工作流需同步。 |

### 功能扩展（6 个）

| 插件 | 审查结论 |
| --- | --- |
| [`feature-archive-host`](../../plugins/feature-archive-host/docs/DETAIL.md) | 经项目库 resolver 与任务能力接入，主模块已拆分。ZPAQ 仍独立管理进程，项目库配置归属见 A7。 |
| [`feature-archive-ui`](../../plugins/feature-archive-ui/docs/DETAIL.md) | 使用项目库扩展服务挂接归档入口，归档补图由自有 UI 调自有 Host。 |
| [`feature-canvas-eagle-host`](../../plugins/feature-canvas-eagle-host/docs/DETAIL.md) | 经桥接服务及共享契约处理 Eagle 链接，旧跨插件源码导入已清理。 |
| [`feature-canvas-eagle-ui`](../../plugins/feature-canvas-eagle-ui/docs/DETAIL.md) | 通过 `CanvasLinkSourceProvider` 扩展画板，专有模型留在扩展中。 |
| [`feature-thumbs-eagle-host`](../../plugins/feature-thumbs-eagle-host/docs/DETAIL.md) | L3 手动补图提供者，项目库服务改为可选读取。 |
| [`feature-thumbs-eagle-ui`](../../plugins/feature-thumbs-eagle-ui/docs/DETAIL.md) | 经项目库扩展注册入口，已消除对归档补图动作的直接 RPC 调用。 |

### 测试套件（7 个）

| 插件 | 审查结论 |
| --- | --- |
| [`bridge-frame-test-ui`](../../plugins/bridge-frame-test-ui/docs/DETAIL.md) | 已从产品套件迁出，只随测试套件装入四区框架演示。 |
| [`test-gallery-ui`](../../plugins/test-gallery-ui/docs/DETAIL.md) | 测试套件内的形态 B 画廊样例。 |
| [`test-overview-host`](../../plugins/test-overview-host/docs/DETAIL.md) | 测试套件内的插件私有存储和 RPC 样例。 |
| [`test-overview-ui`](../../plugins/test-overview-ui/docs/DETAIL.md) | 测试套件内的形态 A 与悬浮面板样例。 |
| [`test-shadcn-admin-ui`](../../plugins/test-shadcn-admin-ui/docs/DETAIL.md) | 测试套件内的后台管理界面样例。 |
| [`test-sidebar-ui`](../../plugins/test-sidebar-ui/docs/DETAIL.md) | 测试套件内的侧栏与面包屑交互样例。 |
| [`test-studio-admin-ui`](../../plugins/test-studio-admin-ui/docs/DETAIL.md) | 测试套件内的复杂布局与主题样例。 |

### 契约与套件

- `libs/base-contract` 已将媒体格式、通用检索、图片尺寸及部分领域子路径集中维护。根入口仍重导出 Eagle、Canvas、Projects、Search 等领域，Cordis 模块扩充也集中存在。继续拆分时保留插件现有消费契约并验证构建产物边界。 [契约入口](../../libs/base-contract/src/index.ts) · [子路径导出](../../libs/base-contract/package.json)
- 套件检查覆盖 41 个产品插件与 7 个测试插件，成员无交集。两个套件的 package 依赖与 Cordis patch 实际装载项一致。48 个插件均有默认清单和 DETAIL，27 个 Client 声明均在 `lfdev.ps1` 的预期名单中。默认清单中的测试记录为禁用项。 [产品套件](../../bundles/workbench-suite/cordis.patch.yml) · [测试套件](../../bundles/test-suite/cordis.patch.yml) · [默认清单](../../plugins/base-runtime-host/src/default-manifest.ts) · [本地验证脚本](../../scripts/lfdev.ps1#L43)
- 生产源码抽查和字面扫描未再找到旧 Eagle 相对路径导入、DSH 私有 Client 组件包源码导入或 Shadow DOM 创建调用。共享 Client 库导入按 ADR-0012 和对应 DSH external 声明理解，禁止跨业务插件源码直连的规则继续适用。所查 `*.test.tsx` 均有 happy-dom 首行声明。 [开发规范](../../AGENTS.md) · [ADR-0012](../adr/0012-file-browsing-surface-is-a-base-capability.md)

## 四、验证记录

| 检查 | 本次结果 |
| --- | --- |
| `pnpm run typecheck` | 通过。 |
| `pnpm run test` | 72 个文件通过，425 个用例通过，1 个跳过。 |
| `pnpm run build` | 48 个插件构建成功。 |
| `pnpm run check:artifacts` | 76 份产物语法检查通过，48 个插件发布文件清单可解析。 |
| `pnpm run pack:workbench` | 归档成功，包含 41 个产品插件。 |
| `pwsh -NoProfile -File scripts/lfdev.ps1 verify` | 现有本地实例返回 HTTP 200，27 个预期 Client 均出现于启动载荷。开发实例同时安装测试套件，结果仅说明已有实例的装载载荷。 |
| OfficeKit 适配定点验证 | 在本机 `D:/deepseekharness/resources/app.asar` 中核对 `dsh/node_modules/@deepseek-ai/dsh-office-kit/lib/typert.host.js` 的 `OfficeImagesRequest`、`OfficeKitSource` 和 `OfficeImage` 定义。以真实结果形状调用适配器，复核了返回 `null` 的行为。 |

使用 codebase-memory 核对入口、服务边界及关键路径覆盖，索引未覆盖的测试、文档、套件配置和关键实现均有源码抽查。Luna 子代理辅助审查基础能力、功能扩展及测试套件，逐插件矩阵和互相矛盾的证据由主审复核。现有 DSH 实例未重新安装或重启，本次未复跑涉及 UI 写入、真实 Office 渲染、TraceDraw 窗口写入、VectorCraft 实际导出与插件独立启停的手工场景。
