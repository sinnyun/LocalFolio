# AGENTS.md

## Language

- 始终使用中文回答用户（代码标识符、文件路径、命令、专有名词及原文引用可保留英文）。

## Architecture & Reuse

- 当前插件定位为 DSH 的增量扩展插件。在实现任何新功能或新方法前，必须先进行以下两步评估：
  1. **优先复用 DSH 底层能力**：拆解该功能是否可由 DSH 底层内置插件直接提供，或仅通过新增少量扩展插件即可实现，避免重复实现相同功能。凡新增外部命令调用、文件/目录选择器、文档预览/缩略图、全文检索、定时调度、快捷键或浏览器大文件上传等能力前，**必须先查阅 [`docs/DSH-PLUGIN-REFERENCE.md`](docs/DSH-PLUGIN-REFERENCE.md) 的 §4（Seam 全景）与 §5（任务导向索引），并在 §7 核对 `本机 ✓` 列**；若选择自建，需说明不复用 DSH 已有能力的理由。
  2. **评估通用基础能力**：思考该能力是否可被多个其他项目或功能复用，判断是否需要将其抽象并提升为通用基础能力。
- **遵循分层与 UI 流畅性原则**：开发时保持清晰的层次划分，将厚重的计算与耗时处理迁移到后端，或评估是否放入独立线程/异步任务中执行，避免阻塞主线程，确保前端 UI 始终流畅不卡顿。
- **耗时任务接入任务监控面板**：处理所有需要一定时间才能完成的耗时任务时，都应接入现有的任务监控面板，提供实时任务进度反馈，并支持完整的暂停、继续、重试等任务控制与异常处理能力。
- **控制单文件体积与适度拆分**：单个代码文件长度尽量不超过 800 行；超过 800 行时按模块功能边界进行拆分，保持内聚，避免拆分得过于细碎。

## Plugin Decoupling & UI

- **严禁跨插件直接 `import`**：插件间只能通过 Cordis Service（`ctx.provide` / `inject`）与 `ctx.slots` 松耦合协作；共享界面通过服务暴露组件（如 `ctx.folioFrame.WorkspaceHost`）。
- **严禁引入 `@deepseek-ai/dsh-client-ui-*`**：DSH 规范禁止加载其 Client 组件包（导出易变且抛错会导致整个槽位白屏）。基础控件与图标统一从 `@folio/base-ui-kit/client`（`ctx.folioUi`）或 `lucide-react` 引入；补充通用 shadcn 原语使用 `pnpm run ui:add <组件>`。
- **禁用 Shadow DOM**：所有 UI 插件直接运行在 DSH 主文档中，样式统一使用 `--dsw-*` 主题令牌与 Tailwind。
- **宿主交互走桥接层**：右键菜单、文件拖拽、下载/另存为统一消费 `ctx.folioInteractions`（`@folio/bridge-dsh-interactions-ui`），不在工作区代码里写桌面端特有分支。

## Storage & Filesystem Boundaries

- **插件隔离存储**：所有插件持久化数据必须通过 `ctx.folioStorage.forPlugin(id)` 写入 `%LOCALAPPDATA%\LocalFolio\plugins\<pluginId>\{data,cache}\`，严禁写入 DSH 自身的 `~/.dsh/storages/workspace.json` 或会话目录。
- **不接入 DSH 工作区模型**：仅复用 `ctx.fs` / `ctx.folioFs` 底层文件能力，遵循 [ADR-0001](docs/adr/0001-reuse-dsh-file-capabilities-without-dsh-workspace-model.md)。

## Naming, Suites & Workspace Checklist

- **包命名与套件隔离**：采用 `@folio/<角色>-<功能>-<形态>`（`base-*` 通用基础能力、`workspace-*` 工作区、`feature-*` 功能插件、`bridge-*` 桥接插件、`test-*` 测试界面）；`test-*` 仅允许加入 `bundles/test-suite`，严禁进入 `bundles/workbench-suite`。
- **新增插件/工作区必查清单**：必须同步更新套件（`package.json` 与 `cordis.patch.yml`）、`plugins/base-runtime-host/src/default-manifest.ts` 中的 `createDefaultPluginManifest()`，以及 `scripts/lfdev.ps1` 的 `$ExpectedClientPlugins`。
- **四区布局约定**：形态 A 工作区将 `MainView` 设为 `ctx.folioFrame.WorkspaceHost`，由框架托管四区与布局记忆；全屏工作区（形态 B）直接渲染自身内容。

## Local Dev & Verification

- **离线安装依赖**：本地运行 pnpm 安装依赖固定使用 `pnpm install --offline --frozen-lockfile --trust-lockfile`，避免供应链校验回源卡死。
- **内环：按插件验证，不要默认全量**。项目完全插件化（插件之间只经 Cordis 服务与 `ctx.folioRuntime` 协作，无跨插件 `import`），改一个插件就只跑它的范围：

  | 命令 | 范围 | 耗时 |
  |---|---|---|
  | `pnpm test:plugin <名>` | 该插件的测试与 import 图 | 2–4s |
  | `pnpm typecheck:plugin <名>` | 该插件 + 传递依赖 | 0.6–2s（全量 tsc 约 7s） |
  | `pnpm test:changed` | 与 git 改动相关的测试 | 视改动量 |
  | `pnpm test:server` / `pnpm test:ui` | node 层 / happy-dom 层 | ~8s / ~17s |
  | `pnpm test` | 全部测试 | ~25–50s |
  | `pnpm run verify` | typecheck + build + 产物语法 + 打包归档 + 全部测试 | ~55s |

  `<名>` 可写 `base-thumbs-host` 或 `@folio/base-thumbs-host`，`libs/` 下的库同样适用；`node scripts/scope.mjs list` 列出全部可用名字。`test:changed` 是 vitest 的 git 比对模式，**不能再接路径过滤**（会和 `git diff` 参数冲突），要按插件收窄就用 `test:plugin`。

- **局部检查覆盖不到的三种改动**（范围要放大，见下一条）：
  1. **改 `libs/base-contract`**：所有插件的编译期依赖，别的插件的消费点不在局部检查范围里。
  2. **改 Host 动作的入参 / 返回结构**：RPC 按字符串寻址，没有编译期约束，只有跨插件集成测试（如 `archive-host.test.ts` 会真实组起多个插件）能抓到消费方不匹配。
  3. **改打包相关**（`dsh.client` 声明、`external`、新增依赖）：有些问题只在 bundle 阶段暴露——例如一个 `export * from '@folio/base-contract'` 的转发壳会把 React 拖进 Host 产物，而类型检查与单插件测试都是绿的。

- **放大到什么程度**：改了上面三类 → 提交前跑一次 `pnpm test`（全量测试约 25s）；确实改到打包再顺带 `pnpm run build`（约 15s）。

- **全量门禁只在发布**：带 `v*` 标签的提交与推送**之前**必须 `pnpm run verify`。`release.bat` 已内置这道门禁（除非显式 `--skip-verify`），CI 也只在 `v*` tag 上触发并再跑一遍。**日常提交不需要跑全量**——按上面的内环跑相关范围即可。

- **测试文件放置与分层**：`<plugin>/src/__tests__/*.test.ts` 归 `server` project（node 环境）；`*.test.tsx` 归 `ui` project，**必须首行写 `// @vitest-environment happy-dom`**。不要用错后缀，也不要关 `isolate`（界面测试依赖每文件重置的模块状态）。
- **已知的单插件 tsc 误报**：`workspace-files-ui` / `workspace-materials-ui` 会报一条 `libs/base-contract/src/index.ts: Interface 'Context' incorrectly extends … 'effect'`，全量 tsc 为绿。`scripts/scope.mjs` 已把这一条降级为警告，其他类型错误照常失败。
- **改 Host 或清单后**：用 `pwsh -File scripts/lfdev.ps1 restart` 重启开发实例；`restart` 必须用 `Start-Process` 脱离（Electron 子进程会持有 stdout 管道，前台执行看起来像卡死）。
- **真机验收**：自动化测试覆盖不到「插件真的挂进 DSH」，改外壳、界面或多插件协作后按 `docs/local-development.md` §5.2 过一遍清单。

## Terminology

- 代码注释、文档与界面文案中的专有名词以 `GLOSSARY.md` 为准（如严格区分「工作台 Workbench」、「工作区 Workspace」与「DSH 工作区」）。

## Agent skills

### Issue tracker

Issues, specs and tickets are markdown files under `.scratch/<feature-slug>/` (local-markdown tracker; `.scratch/` is gitignored, so they stay local). See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical roles, label string equals role name: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout: root `GLOSSARY.md` plus `docs/adr/`. See `docs/agents/domain.md`.

### Docs map

- `README.md` — architecture, plugin inventory, install and "how to add a workspace" (the checklist at §5.4 is the one to follow).
- `docs/DSH-PLUGIN-REFERENCE.md` — DSH 插件模型、121 条 Seam 全景（§4）、任务导向索引（§5）、Slot 体系（§6）与全量内置包清单（§7，按需 `grep`）。
- `CHANGELOG.md` — what changed since the last working version; not a release log.
- `docs/local-development.md` — 本地构建、链接挂载、报错对照、按插件验证（§5.1）与真机验收清单（§5.2）。
- `docs/adr/` — why the shell / frame / workspace boundaries are where they are.
- `plugins/<name>/docs/DETAIL.md` — per-plugin service surface, wiring and limits; linked from the plugin page via `locale/*.json` `meta.detail`.

