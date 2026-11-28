# 单文件体积治理：12 个巨型单元的拆分方案

> 状态：**已完成**（P0–P4 全部落地，超 800 行源码文件归零）　｜　基线：commit `f818b59`（2026-11-29）　｜　复测脚本见 [附录 A](#附录-a-复测脚本)
>
> 依据：[AGENTS.md](../../AGENTS.md)「控制单文件体积与适度拆分」——单文件尽量不超过 800 行，超过时按模块功能边界拆分，保持内聚，避免拆得过于细碎。

## 1. 现状

基线（`f818b59`）：367 个源码文件 / 93,107 行（不含 `lib/` 构建产物），**18 个文件超过 800 行**。
P0/P1 完成后（`a8a8360`）：374 个文件 / 93,377 行，剩余 13 个。
P2/P3 完成后（`3511dea`）：387 个文件 / 94,160 行，剩余 8 个。
P4 完成后（`0f2d7c3`）：**401 个文件 / 95,632 行，0 个文件超过 800 行**（最大 799）。

### 1.1 超线清单

| # | 行数 | 文件 | 类别 |
|---:|---:|---|---|
| 1 | 2130 | `plugins/workspace-files-ui/src/context.tsx` | UI Provider |
| 2 | 1996 | `plugins/workspace-projects-host/src/host.ts` | Host 注册 |
| 3 | 1625 | `plugins/workspace-projects-ui/src/context.tsx` | UI Provider |
| 4 | 1581 | `plugins/feature-archive-host/src/host.ts` | Host 注册 |
| 5 | 1342 | `plugins/workspace-canvas-ui/src/context.tsx` | UI Provider |
| 6 | 1265 | `plugins/workspace-materials-host/src/host.ts` | Host 注册 |
| 7 | 1250 | `plugins/base-tasks-host/src/task-manager.ts` | 状态机工厂 |
| 8 | 1008 | `plugins/workspace-files-ui/src/components/FilePane.tsx` | 组件 |
| 9 | 1000 | `plugins/feature-archive-host/src/archive-service.ts` | 领域服务 |
| 10 | 964 | `plugins/workspace-materials-ui/src/context.tsx` | UI Provider |
| 11 | 935 | `plugins/workspace-canvas-ui/src/__tests__/canvas-ui.test.tsx` | 测试 |
| 12 | 933 | `plugins/feature-archive-host/src/__tests__/archive-host.test.ts` | 测试 |
| 13 | 924 | `plugins/workspace-files-ui/src/__tests__/files-ui.test.tsx` | 测试 |
| 14 | 911 | `plugins/base-thumbs-host/src/host.ts` | Host 服务 |
| 15 | 900 | `plugins/workspace-projects-ui/src/__tests__/projects-ui.test.tsx` | 测试 |
| 16 | 868 | `plugins/base-runtime-host/src/host.ts` | Host 运行时 |
| 17 | 846 | `plugins/workspace-materials-host/src/vectorcraft-bridge.ts` | 次轮候选 |
| 18 | 840 | `plugins/workspace-materials-ui/src/components/MaterialDataManagerView.tsx` | 次轮候选 |

> 统计**必须**排除 `plugins/*/lib/**`：`lib/` 是 esbuild 产物（`.gitignore:2`），其中 `workspace-canvas-ui/lib/client.js` 单文件 12.8 万行，算进去会让所有指标失真。
>
> 下表是基线快照，便于对照原始体量。P0/P1 已归零的 5 项：`base-runtime-host/host.ts` 868→288、`base-thumbs-host/host.ts` 911→689、`FilePane.tsx` 1008→731、`workspace-materials-ui/context.tsx` 964→365、`archive-host.test.ts` 933→拆为 245 + 315 + 384。P2/P3 再归零 5 项：`workspace-projects-host/host.ts` 1996→237、`workspace-materials-host/host.ts` 1265→331、`feature-archive-host/host.ts` 1581→223、`archive-service.ts` 1000→501、`base-tasks-host/task-manager.ts` 1250→94。P4 收尾归零 8 项：三个 UI Provider（2130→492 / 1625→631 / 1342→290）、三个测试（935→439+497 / 924→534+428 / 900→537+394）与附录 C 的两个候选（`vectorcraft-bridge.ts` 846→429+465、`MaterialDataManagerView.tsx` 840→500+495）。

### 1.2 成因：12 个巨型单元

问题不在文件多，而在于**一个函数或一个组件承担了整块职责**：

| 文件 | 行数 | 巨型单元 | 跨度 | 占比 |
|---|---:|---|---|---:|
| workspace-files-ui/context.tsx | 2130 | `FilesProvider` | 432–2130 | 80% |
| workspace-projects-host/host.ts | 1996 | `createWorkspaceProjectsHost` | 241–1946 | 86% |
| workspace-projects-ui/context.tsx | 1625 | `ProjectsDataProvider` | 410–1615 | 74% |
| feature-archive-host/host.ts | 1581 | `registerFeatureArchiveHost` | 52–1540 | 94% |
| workspace-canvas-ui/context.tsx | 1342 | `CanvasProvider` | 162–1340 | 88% |
| workspace-materials-host/host.ts | 1265 | `registerWorkspaceMaterialsHost` | 66–1227 | 92% |
| base-tasks-host/task-manager.ts | 1250 | `createFolioTasksService` | 160–1249 | 87% |
| workspace-files-ui/FilePane.tsx | 1008 | `FilePane` | 267–1008 | 74% |
| feature-archive-host/archive-service.ts | 1000 | `createZpaqfranzRunner` + `createProjectArchiveService` | 310–604 / 662–1000 | 63% |
| workspace-materials-ui/context.tsx | 964 | `MaterialsProvider` | 148–953 | 84% |
| base-thumbs-host/host.ts | 911 | `createFolioThumbsService` | 65–661 | 66% |
| base-runtime-host/host.ts | 868 | `createDefaultPluginManifest`（纯静态数据） | 114–618 | 58% |

因此**不能按 800 行机械切**：切在闭包中间，会把 `indexStore`、`panesRef`、`linkStatusesAtom` 这类共享可变状态变成参数长龙。真正的缝只有两类：

- **Host 侧**：一个 `registerXxxHost()` 同时干了「装配依赖 + 生成闭包助手 + 20~33 个 action 声明式注册 + service 实现 + 路由 + Cordis 生命周期」。
- **UI 侧**：一个 Provider 同时干了「15~26 个 `useState` + 外部 store + 事件订阅 + 全部 RPC 动作 + 值组装 + Provider 层级」。
- **状态机侧**：`task-manager` 的 13 个闭包状态被 6 个逻辑段共享，必须先立状态容器。

## 2. 拆分原则

1. **粒度**：目标 400–700 行，硬上限 800；低于 350 行不单独成文件（barrel、纯类型、纯常量文件除外）。某个目标文件溢出时，再抽一个 400 行左右的域，而不是退回 200 行碎片。**入口/组合根不受 350 下限约束**——`src/host.ts`、`src/context.tsx`、`task-manager.ts` 这类只做装配与身份声明的文件天然短（实测 94–331 行），强行凑行数只会把编排拆散。
2. **缝的位置**：选在**闭包依赖边界**。函数体顶层的局部声明就是天然的依赖清单，搬移时按它构造显式对象。
3. **Host 侧形状**：`Deps 对象 + registerXxxActions(host)`，动作模块只依赖签名，不 import 兄弟模块。
4. **UI 侧形状**：`runtime 容器（refs/setters/store，成员身份稳定）+ 域 hook + barrel`。不用 `useReducer`（要重写形态各异的 `setPanes`/`setState` 调用），不做模块级单例（`canvas` 的 tldraw `atom` 必须是 Provider 实例级，否则多实例与测试隔离互相污染）。
5. **一次提交只做物理搬移**：`git diff -M` 相似度应 >90%；语义改动（去重、改时序、memo 化）一律另开提交。
6. **组合根就是公共入口**：`src/host.ts` 与 `src/context.tsx` 已是构建入口与导入路径，不要再造 `src/index.ts` barrel；新模块靠 `export { x } from './x.js'` 透出。
7. **契约不动**：本方案不改 `libs/base-contract`，不改任何 action 的 `id` / `tier` / `input` / `risk`。只改「代码在哪个文件里」。

## 3. 目标布局

### 3.1 workspace-projects-host/src/host.ts：1996 → 6 个文件

现状分层清晰：`74–223` 文件级辅助 → `241–690` 装配 + 6 个闭包助手 → `747–1600` **20 个 `defineAction`** → `1610–1648` 2 个路由 → `1648–1946` service 实现 → `1947–1996` Cordis 注册。

| 目标文件 | 预估 | 内容（来源行号） |
|---|---:|---|
| `src/host.ts` | ~380 | 组合根：选项类型、`ProjectsHostDeps`、`createWorkspaceProjectsHost`、`register…`/`apply` |
| `src/scan.ts` | ~520 | 74–223 文件级辅助（`buildProjectSummary`/`toHostRecord`/`createProjectTaskProgress`/`normalizeArchiveMeta`/`findCoverEntry`/`collectValidThumbKeys`/`resolveScannerWorkerPath`）+ `runScanInWorker`/`runCheckInWorker` + `enqueueLibraryScanTask` + `upsertProjectsInIndex` |
| `src/project-ops.ts` | ~430 | `syncSingleProject`、`ensureCoverThumbnail`、`enqueueProjectThumbRetry`、`extractSingleProjectWithAi` |
| `src/service.ts` | ~380 | 1648–1946（`FolioProjectsHostService` 12 个方法）+ 1610–1648 两个路由 |
| `src/actions-library.ts` | ~420 | 747–996：libraries 六个 + `detail.get`/`checkChanges`/`sync` |
| `src/actions-project.ts` | ~500 | 997–1600：`meta.update`/`meta.clearAi`、`thumbs.warmGroup`、`file.open`/`file.reveal`、ai 四个、batch 两个 |

约束：

- `runtime.registerAction` 必须仍在 `apply` 的 `ctx.effect` 内**同步**发生，不能在模块顶层注册。
- `fileResolvers` 是跨 action 的共享 `Map`（261–269），必须单实例进 `Deps`；`getSortedResolvers` 的 `order ?? 100` 稳定排序不要改成 `Map` 迭代序。
- 20 个 action 的 `id`/`tier`/`zod input`/`title` 逐字保留（见 §5.2 哨兵）。

### 3.2 base-tasks-host/src/task-manager.ts：1250 → 3 个文件

这是唯一需要**先立状态容器再切**的文件：13 个闭包状态（163–178）+ `InternalTaskRecord` 上 14 个可变字段（105–131）被 6 个逻辑段共享。

| 目标文件 | 预估 | 内容 |
|---|---:|---|
| `src/task-manager.ts` | ~300 | 公开类型、组合根、`createQueue`/`runWorker`、`dispose`、`TaskPorts` 实现 |
| `src/task-core.ts` | ~620 | 31–223 常量/守卫/内部类型 + `TaskStore`（tasks/queues/activities/retryHandlers/persist）+ 子项账本（428–614）+ 快照/持久化/hydrate + 历史裁剪 |
| `src/task-run.ts` | ~470 | enqueue（730–855）、observe（639–728）、retry（857–956）、pause/resume/stop/cancel、list/get/items/clearFinished |

端口接口（打断循环依赖的唯一手段）：

```ts
export interface TaskStore {
  readonly tasks: ReadonlyMap<string, TaskRecord>
  createRecord(init: TaskRecordInit): TaskRecord
  requireRecord(id: string): TaskRecord      // 抛 FolioError('task_not_found', 404)
  deleteRecord(id: string): void             // 负责 clearTimeout(record.throttleTimer)
  getQueue(name: string, concurrency?: number): BoundedQueue
}
export interface TaskPorts {
  emitNow(r: TaskRecord): void; emitThrottled(r: TaskRecord): void
  schedulePersist(): void; snapshot(r: TaskRecord): TaskSnapshot
  wakePauseWaiters(r: TaskRecord): void; throwIfAborted(r: TaskRecord): void
  waitIfPaused(r: TaskRecord): Promise<void>
}
```

依赖方向（无环）：`internal ← store ← items ← publish ← {persist, hydrate, query, control, retry, run}`。

### 3.3 feature-archive-host：1581 + 1000 → 6 个文件

| 目标文件 | 预估 | 内容（来源行号） |
|---|---:|---|
| `src/host.ts` | ~420 | 类型、挂载注册表、`attachProjectsHost` 与 resolver 三方法（100–149）、`requireProjectsHost`/`getStatusWithMounts`、组合根、`dispose`、`apply`、尾部 `export *` |
| `src/archive-tasks.ts` | ~470 | `requirePackTool`/`enqueueProjectPack`/`isPackPending`（155–344）、`enqueueArchiveThumbs`（353–455）、retry handler（458–478） |
| `src/archive-actions-tools.ts` | ~430 | 工具链 6 个 action（480–615）、pack/packBatch/rebuildThumbs（617–684）、verify（686–751） |
| `src/archive-actions-project.ts` | ~720 | restore（753–916）、inspect/clean/removeLeftover（918–1042）、append（1044–1251）、extract/extractTo/export（1253–1422）、mount/unmount（1424–1524） |
| `src/zpaq-runner.ts` | ~470 | 参数构造（87–114、325–378、451–463）、`runZpaqProcess`（181–261）、`createZpaqfranzRunner`（310–604）、`mountArchive`（476–602） |
| `src/archive-service.ts` | ~480 | artifact 解析（126–168、263–308）、路径安全（116–124、170–179、890–908）、extract/export/dispose ops（683–986）、facade（606–670、988–999） |

约束：

- `projectsHost` 可热插拔（`apply` 的 `ctx.inject(['folioProjectsHost'])` 会二次 attach），动作模块里**必须用 getter 惰性取**，不能把值拷进参数对象。
- `inflightExtracts` 由 facade 创建后注入 extract 部分，否则并发去重（785–787、820–825）失效。
- `mount` 的 1800 / 1500 / 3500ms 时序与 SIGINT→SIGTERM→`taskkill /T /F` 升级链整段保留，不按事件拆分。
- `dispose` 顺序：卸挂载 → 解绑 resolver → 倒序执行 disposers。

### 3.4 workspace-materials-host/src/host.ts：1265 → 3 个文件

| 目标文件 | 预估 | 内容（来源行号） |
|---|---:|---|
| `src/host.ts` | ~380 | 装配（61–252）+ `inspectSingleFile`/`resolveProjectFile`/`syncAllHeadersInFile` + 预览路由（1207–1216）+ dispose（1219–1226）+ `apply` + 再导出块（1247–1265） |
| `src/actions-pages.ts` | ~700 | 421–985：inspect、页头写入、结构增删改、reorder、normalizeA3、syncAllHeaders、VC 会话、导出 |
| `src/actions-catalog.ts` | ~420 | 255–419（环境/设置/项目 CRUD/文件归属）+ 987–1205（目录 8 件 + 对话框 4 件） |

约束：

- `bridge` 的 `onBeforeWrite` 闭包引用 `syncManager`，`syncManager` 是 `let` 晚绑定（74–83）。改成 `const` 会静默失效「自写标记」，watcher 把自己的写入当外部改动 → 刷新风暴。
- 25 处 `emitInvalidate('materials', target)` 的 target 各不相同（`'settings'`/`'catalog'`/项目 id/文件路径），收敛成 `host.invalidate(target)` 时逐处照搬。
- `vc.open` 的 tier 是 `read`、`export` 是 `modify`、`files.reveal` 是 `read`——这是权限面，不是笔误。
- `inspectSingleFile` 与 `syncAllHeadersInFile` 必须同文件（互相调用）。

### 3.5 workspace-files-ui/src/context.tsx：2130 → 5 个文件

现状已是「分片订阅」架构（15 个 context、14 个 hook），缺的是把 Provider 内部的 12 个功能簇搬出去。

| 目标文件 | 预估 | 内容（来源行号） |
|---|---:|---|
| `src/context.tsx`（路径不变） | ~480 | 值接口（150–267）+ 15 个 `createContext` + 14 个 hook（281–414）+ Provider 壳 + value memo |
| `src/state/files-state.ts` | ~600 | prefs/pane 初始化（45–146）+ 4 个外部 store（486–603）+ `FilesState` 运行时 + `commitMetadata`/`persistFromState`（605–657） |
| `src/hooks/use-files-navigation.ts` | ~520 | `loadDirectory`/`loadTagView`（697–900）、历史与导航（1102–1232）、树加载与展开（929–950、1271–1311） |
| `src/hooks/use-files-data.ts` | ~600 | 刷新三连（659–695）、固定/收藏（1313–1472）、标签 CRUD（1608–1656）、`setFileMeta` 与 `pruneMissingTaggedFiles`（1479–1713） |
| `src/hooks/use-files-sync.ts` | ~420 | 5 个副作用（902–1100）+ 右键菜单注册（1753–1931） |

约束：

- `useFolioTopic`/`useFolioInvalidate` 必须仍在**同一组件层**调用；只搬文件，不改挂载位置，否则订阅会随子组件重挂丢事件。
- `files:changed` 增量语义是硬断言：无 `changedPaths` 才全量 `loadDirectory({silent:true})`，有变更只 `files.entries.stat` + `patchEntriesByPath`。
- 回调身份必须稳定（`FilePane` 的依赖数组含 `navigatePane`/`selectEntry`），hook 返回值 `useMemo` 化，内部状态一律读 `ref.current`。
- 顺手可删：`FilesContext` + `useFiles` + `fullValue`（约 45 行，全仓库只有定义处出现）。

### 3.6 workspace-canvas-ui/src/context.tsx：1342 → 5 个文件

| 目标文件 | 预估 | 内容（来源行号） |
|---|---:|---|
| `src/context.tsx` | ~420 | 类型（80–146）+ context（148–154）+ Provider 组合 + value memo（1235–1337） |
| `src/state/canvas-state.ts` | ~420 | 全部 state/ref（174–229）+ `linkStatusesAtom` + prefs（43–78）+ `updateLinkStatuses`（190–205）+ linkSources 订阅与路径解析（167–173、624–651） |
| `src/hooks/use-canvas-doc.ts` | ~430 | `attachEditor`（586–600）、`collectLinkedImagesFromEditor`（299–342）、`saveNow`/`scheduleSave`（350–391）、`loadBoardDocument`（393–441） |
| `src/hooks/use-canvas-boards.ts` | ~450 | 画板列表与 CRUD（479–584）、`refreshBoards`、事件刷新（457–465） |
| `src/hooks/use-canvas-links.ts` | ~700 | 断链检测（254–348、602–622）、插入导入（653–846、1127–1233）、重链与批量重定位（848–1105） |

约束：

- **`attachEditor` 身份抖动会死循环**：`CanvasStage` 的 `handleMount` 依赖 `attachEditor`/`checkAllLinks`/`scheduleSave`，测试注入组件的 effect 也依赖它。身份一变就是 `attachEditor(editor)` ↔ `attachEditor(null)` 无限循环。
- 保存时序不变：切画板前、新建/复制前、卸载前都必须 `await saveNow()`。
- tldraw `atom` 保持 Provider 实例级（186–188），不得提到模块作用域。
- 把 `collect + saveNow` 提到 `use-canvas-doc` 后，原 `selectBoard ↔ saveNow ↔ collect` 的互调变成单向链 `state → doc → boards → links`。

### 3.7 workspace-projects-ui/src/context.tsx：1625 → 3 个文件

| 目标文件 | 预估 | 内容（来源行号） |
|---|---:|---|
| `src/context.tsx` | ~520 | 类型（55–262）+ 6 个 Context 与 hook + Provider（410–1615）+ value memo（1435–1615） |
| `src/hooks/use-projects-data.ts` | ~650 | 索引查询与派生（420–600）、详情加载（640–706）、分粒度 SSE（707–785）、自应用抑制（517–533）、文件视图偏好与缩略图修订（446–516）、概览筛选 |
| `src/hooks/use-project-actions.ts` | ~620 | 库 CRUD（786–927）、meta（928–969）、文件操作（970–1044）、AI 四件（1045–1182）、批量（1183–1210）、右键菜单（1257–1434） |

约束：

- `selfAppliedRef` 抑制机制横跨 SSE 刷新与本地 RPC 回包，必须留在 data hook 里，不能拆两处。
- 巨型 `value` memo 本轮不缩水（170 行）：它用一个 `useMemo` 保住 100 个字段的身份稳定；要拆接口属于另一个议题。
- 6 个 Context 的嵌套顺序不变，`ProjectsTasksBridge`/`ProjectsSelectionBridge` 依赖它。

### 3.8 workspace-materials-ui/src/context.tsx：964 → 2 个文件

不动 Context 数量、不动 `useMaterials()` 的 62 个成员（10 个组件 + `client.tsx` 都从它取值）。

| 目标文件 | 预估 | 内容（来源行号） |
|---|---:|---|
| `src/context.tsx` | ~500 | 类型（21–146）+ core state（148–237）+ 派生（269–294）+ Provider 与 value（890–964） |
| `src/context/use-materials-actions.ts` | ~560 | 296–888：项目、文件、页面写入、VC、导出、目录、设置 |

约束：

- `activeProjectIdRef` 是渲染期赋值（183–184），不能改成 `useEffect`，否则首次动作会拿到 `null`。
- `value` 现在未 memo（890–953），第一轮保持原样；memo 化单独开性能单，否则订阅节奏变化会让依赖动作身份的 `useEffect` 不再触发。
- toast 文案与 `setMutating(true)`/`finally(false)` 的成对性逐字保留（部分文案被 UI 测试断言）。

### 3.9 workspace-files-ui/src/components/FilePane.tsx：1008 → 2 个文件

| 目标文件 | 预估 | 内容（来源行号） |
|---|---:|---|
| `src/components/FilePane.tsx` | ~700 | 上下文解构、分组派生、导航栏（581–816）、折叠、`CollectionBrowser` 接线（819–1005）、`<section>` 壳 |
| `src/components/FileEntryRow.tsx` | ~330 | `FileEntryCardProps` + `FileEntryCard`（107–265）+ 侧向交互 hook（390–515） |

约束：**27 个 `data-lf-*` 是测试与截图脚本的唯一抓手**（`files-ui.test.tsx` 全程 `querySelector('[data-lf-…]')`）。只做物理搬移，不新增包裹元素、不改属性名、不合并层级。

### 3.10 base-thumbs-host/src/host.ts：911 → 2 个文件

| 目标文件 | 预估 | 内容（来源行号） |
|---|---:|---|
| `src/host.ts` | ~600 | provider 注册表（91–172）、服务组装（639–660）、批量/查询/手动（392–637）、`name`/`inject`/`apply`、再导出 |
| `src/thumb-pipeline.ts` | ~330 | `generateWithRecord`（212–390）的单文件状态机 + `runProviderInLane`（193–210）+ `resolveAbsCachePath`/`statSourceFile`（174–191） |

约束：`dispose` 顺序固定为「3 队列 → indexStore → providers.clear()」，pipeline 不持有释放权；`includeBuiltinProviders` 在注册层未透传是既有行为，不要顺手「修好」。

### 3.11 base-runtime-host/src/host.ts：868 → 2 个文件

| 目标文件 | 预估 | 内容（来源行号） |
|---|---:|---|
| `src/host.ts` | ~350 | 动作表、执行协议、网关、3 个内置动作、Cordis 装配、再导出 |
| `src/default-manifest.ts` | ~520 | 114–618（34 条 `dshPlugins` 静态数据） |

⚠️ **必须同提交修改文档**：`createDefaultPluginManifest()` 的位置被 5 处文档引用为 `plugins/base-runtime-host/src/host.ts` —— `AGENTS.md`、`README.md`、`docs/DSH-PLUGIN-REFERENCE.md`、`docs/agents/domain.md`（2 处）。不改就是「新增工作区检查清单指向空处」。

> `default-manifest.ts` 520 行属纯数据表，规则豁免；不建议按 category 再切 5 段——`dshPlugins` 的顺序在设置页可见。

### 3.12 四个超线测试（每个 → 场景文件 + harness）

测试不按行数切，按**场景组 + 共享 fixture** 切。落地时修正为「1 个场景文件 + 1 个 harness」：装配搬进 harness 后，剩下的用例体只够一个文件（350–550），再切成两个就落到 200 行以下的碎片里。

| 文件 | 行数 | 切法 |
|---|---:|---|
| `plugins/feature-archive-host/src/__tests__/archive-host.test.ts` | 933 | `helpers/archive-host-harness.ts` 245 + 打包/生命周期 315 + 提取/追加/分卷/挂载 384（6 个用例，`it` 体较大，仍适合两个场景文件） |
| `plugins/workspace-canvas-ui/src/__tests__/canvas-ui.test.tsx` | 935 | `helpers/canvas-harness.tsx` 497 + 场景文件 439（8 个用例一文件，纯函数组与集成组用内层 describe 区分） |
| `plugins/workspace-files-ui/src/__tests__/files-ui.test.tsx` | 924 | `helpers/files-harness.tsx` 428 + 场景文件 534（5 个用例） |
| `plugins/workspace-projects-ui/src/__tests__/projects-ui.test.tsx` | 900 | `helpers/projects-harness.tsx` 394 + 场景文件 537（6 个用例） |

`helpers/` 下的文件名不以 `.test.ts` 结尾，vitest 的 `plugins/*/src/**/*.test.ts(x)` 不会误收；`isolate` 策略不变。

## 4. 批次

| 批次 | 内容 | 原文件 | 拆出文件 | 收口验证 |
|---|---|---|---:|---:|---|
| **P0** | archive 测试护栏（先拆测试，再动源码） | 1 | 3 | `pnpm test:plugin feature-archive-host` |
| **P1** 低风险声明层 | base-runtime-host、base-thumbs-host、FilePane、materials-ui | 4 | 8 | `pnpm typecheck:plugin <名>` + `pnpm test:ui`（UI 侧） |
| **P2** Host 注册层 | workspace-projects-host、workspace-materials-host、feature-archive-host（host + service） | 3 | 15 | `pnpm test:server` + `lfdev.ps1 restart` |
| **P3** 状态机 | base-tasks-host/task-manager | 1 | 3 | `pnpm test:server` |
| **P4** UI Provider | workspace-projects-ui、workspace-files-ui、workspace-canvas-ui（含三个测试） | 3 + 3 | 13 + 9 | `pnpm test:ui` + 手测 |

> 收口只跑相关范围；**全量 `pnpm run verify` 只在发布前**（`v*` 标签推送，`release.bat` 已内置门禁）执行一次。

每批内部节奏固定：**叶子纯函数 → 中间层 → 组合根收口**；每个 commit 只做搬移。

排序理由：P1 是纯搬移，用来校准「搬移式提交」的 review 手感；P2 有跨插件集成测试兜底；P3 语义最脆但测试最全；P4 没有 context 级单测、全是集成测试，放最后并单独手测。

## 5. 验收

### 5.1 行数线

- 新文件 350–800 行（目标 400–700）；唯一例外 `default-manifest.ts`（纯数据 520 行）。
- 拆分后全仓库**超过 800 行的源码文件归零**（`lib/` 不计）。

### 5.2 行为哨兵（grep 比对，比看 diff 可靠）

```powershell
# 1) action 全集：前后必须逐行一致
Select-String -Path plugins/*/src/*.ts -Pattern "id: '(projects|archive|materials)\.[a-zA-Z.]+'"

# 2) defineAction 计数
(Select-String -Path plugins/workspace-projects-host/src/*.ts -Pattern 'defineAction\(').Count

# 3) createContext 唯一创建点（files / canvas 各 1 处）
Select-String -Path plugins/workspace-files-ui/src/**/*.ts*,plugins/workspace-canvas-ui/src/**/*.ts* -Pattern 'createContext\('

# 4) DOM 契约与失效广播
(Select-String -Path plugins/workspace-files-ui/src/components/FilePane.tsx -Pattern 'data-lf-').Count
(Select-String -Path plugins/workspace-materials-host/src/*.ts -Pattern 'emitInvalidate\(').Count
```

### 5.3 验证命令

| 场景 | 命令 |
|---|---|
| 每个拆分步骤 | `pnpm typecheck:plugin <名>` + `pnpm test:plugin <名>` |
| 跨插件集成回归（P2/P3 必跑） | `pnpm test:server` |
| 界面层 | `pnpm test:ui` |
| 发布前（`v*` 标签） | `pnpm run verify`（typecheck + build + 产物语法 + 全量测试） |
| Host 装配、清单、`apply` 改动后 | `pwsh -File scripts/lfdev.ps1 restart` |

> 已知单插件 tsc 误报：`workspace-files-ui` / `workspace-materials-ui` 会报 `libs/base-contract/src/index.ts: Interface 'Context' incorrectly extends … 'effect'`，全量 tsc 为绿，`scripts/scope.mjs` 已降级为警告——不要追这条。

### 5.4 文档同步点

- `default-manifest.ts` 新路径（5 处引用，见 §3.11）。
- 各插件 `docs/DETAIL.md` 里指向 `context.tsx` / `host.ts` 内部结构的段落。
- `CHANGELOG.md`：纯内部重构，不占用户可见段落；如需记录，只在 Unreleased 加一句「按 action / 进程 / Provider 边界拆分内部结构，无行为变更」。

## 6. 明确不拆

| 对象 | 理由 |
|---|---|
| 契约对象字面量（`FolioProjectsHostService` 实现、`ProjectArchiveService`、`FolioThumbsService` 返回体） | 契约与实现必须能看到彼此 |
| `dispose` 与队列创建 | 所有权与释放顺序是一件事 |
| 单事务/状态机整段（`insertResolvedLinkedImages`、`applyRelinkToEditor`、`runZpaqProcess`、`mountArchive`、`generateWithRecord`） | 拆开需要来回传 5 个以上中间值，收益为负 |
| `value` memo 与 Provider JSX 嵌套 | 机械组装，搬到哪都是挪位置 |
| 纯数据表（`createDefaultPluginManifest`）、选项常量 | 单一消费点，抽出去只增加跳跃成本 |
| 已正交的叶子模块（`providers.ts`、`index-store.ts`、`confirmation.ts`、`rpc.ts`、`lod.ts`、`browser-import.ts`） | 已是正确粒度，再拆即过度拆分 |

## 7. 风险登记

| 文件 | 风险 | 对策 |
|---|---|---|
| canvas-ui | `attachEditor` 身份抖动 → 挂载/卸载死循环 | runtime + `useMemo` 返回包；`checkAllLinksWithItems` 内部只读 refs |
| canvas-ui | tldraw `atom` 被提到模块作用域 → 测试互相污染 | 保持实例级（186–188） |
| tasks | 节流与立即事件互斥被破坏 | `emitNow` 先清 `throttleTimer`；节流回调仍校验 `tasks.has(id)` |
| tasks | `wakePauseWaiters` 未与 `abort()` 成对 → 挂起的暂停永不返回 | 作为配对原语放在 control 模块，两处一起改 |
| archive-host | `projectsHost` 被值拷贝 → 热插拔后动作仍指向旧服务 | 一律 `requireProjectsHost()` 惰性取 |
| archive-service | `inflightExtracts` 各自 new → 并发去重失效 | 由 facade 创建后注入 |
| materials-host | `syncManager` 早绑定 → 自写标记失效、刷新风暴 | 保持 `let` + 先 bridge 后赋值 |
| files-ui | 事件订阅被搬进会重挂的子组件 → 丢事件 | 只搬文件、不改组件层级 |
| FilePane | 新增包裹元素破坏 `:scope` 选择器 | 只做物理搬移，DOM 结构零变化 |
| materials-ui | 顺手 memo 化 `value` → 依赖动作身份的 effect 不再触发 | 第一轮不 memo |

## 附录 A 复测脚本

```powershell
$root = 'F:\AI\geren\LocalFolio'
$exts = @('.ts','.tsx','.js','.jsx','.mjs','.cjs','.css','.vue','.svelte')
$exclude = '\\(node_modules|dist|build|out|coverage|\.git|\.turbo|\.next|generated|\.scratch)\\|\\lib\\|\\_temp\\'
$rows = Get-ChildItem -LiteralPath $root -Recurse -File -Force |
  Where-Object { $exts -contains $_.Extension.ToLower() -and $_.FullName -notmatch $exclude } |
  ForEach-Object {
    [pscustomobject]@{
      行数 = ([System.IO.File]::ReadAllLines($_.FullName)).Count
      文件 = $_.FullName.Substring($root.Length + 1)
    }
  }
"文件数: $($rows.Count)  总行数: $(($rows | Measure-Object 行数 -Sum).Sum)"
$rows | Where-Object { $_.行数 -gt 800 } | Sort-Object 行数 -Descending |
  ForEach-Object { "{0,6}  {1}" -f $_.行数, $_.文件 }
```

## 附录 B 批次勾选表

> 勾选行附实际行数与提交号；预估与实际有出入的地方就地标注。

- [x] **P0** archive 测试：`helpers/archive-host-harness.ts` 245 + `archive-pack-lifecycle.test.ts` 315 + `archive-extract-restore.test.ts` 384；6 个 `it` 标题一致，110 条 `expect` 无增减，拆分前后均 6 passed / 0 skipped（`a8a8360`）
- [x] **P1-1** `base-runtime-host`：`host.ts` **288** + `default-manifest.ts` **507** + `dsh-admission.ts` **88**；4 处文档路径同步（方案原写 5 处，`docs/agents/domain.md` 第 48 行只提函数名无路径，故未动）（`f12cf01`）
- [x] **P1-2** `base-thumbs-host`：`host.ts` **689** + `thumb-pipeline.ts` **290**。偏差：方案估 600/330，因 `generateAutoBatch`/`queryStatus`/`generateManual` 按约定留在 host，实搬 230 行（`bc0a473`）
- [x] **P1-3** `FilePane.tsx`：**731** + `FileEntryRow.tsx` **358**；`data-lf-*` 29 处 / 27 个名字不变，卡片与 ref 位置未动（`354f1a6`）
- [x] **P1-4** `workspace-materials-ui`：`context.tsx` **365** + `context/use-materials-actions.ts` **694**；62 个成员逐一比对无缺无重，`value` 仍非 memo（`91824a6`）
- [x] **P2-1** `workspace-projects-host`：**5** 个文件 —— `host.ts` 237 / `scan.ts` 658（含原 project-ops）/ `service.ts` 425 / `actions-library.ts` 438 / `actions-project.ts` 542；6→5 与 2 个文件低于 350 的偏差已在第一轮后重组掉（`054202e`）
- [x] **P2-2** `workspace-materials-host`：`host.ts` **331** + `actions-pages.ts` **619** + `actions-catalog.ts` **411** + `host-context.ts` **39**（纯类型，方案允许的 4 个文件）；25 处 invalidate target 逐处照搬（`ce1c511`）
- [x] **P2-3** `feature-archive-host`：`host.ts` **223** + `archive-tasks.ts` **372** + `archive-actions-tools.ts` **437** + `archive-actions-project.ts` **671** + `zpaq-runner.ts` **517** + `archive-service.ts` **501**；20 个 action 与 `export *` 面不变（`3511dea`）
- [x] **P3** `base-tasks-host`：`task-core.ts` **799** + `task-run.ts` **561** + 根 **94**；9 个用例全绿。`wholeTask` 重试用例仍未补，留作独立提交（`21cbc9f`）
- [x] **P4-1** `workspace-projects-ui`：`context.tsx` **631** + `hooks/use-projects-data.ts` **521** + `hooks/use-project-actions.ts` **764**；170 行 value memo 仍是一个 useMemo（`a1c410f`）
- [x] **P4-2** `workspace-files-ui`：`context.tsx` **492** + `state/files-state.ts` **536** + `hooks/use-files-navigation.ts` **590** + `use-files-data.ts` **556** + `use-files-sync.ts` **422**；顺带删掉死代码 `FilesContext`/`useFiles`，Provider 层数 15→14（`d4a45b5`）
- [x] **P4-3** `workspace-canvas-ui`：`context.tsx` **290** + `state/canvas-state.ts` **322** + `hooks/use-canvas-document.ts` **379** + `use-canvas-links.ts` **793**；`attachEditor` 依赖仍是 4 项稳定成员（`5d4957d`）
- [x] **P4-4** 三个超线测试各拆成「场景文件 + harness」：canvas 439 + 497、files 534 + 428、projects 537 + 394；用例数 8 / 5 / 6 不变（`0f2d7c3`）
- [x] **附录 C 两个候选**：`vectorcraft-bridge.ts` 429 + `vectorcraft-session.ts` 465；`MaterialDataManagerView.tsx` 500 + `MaterialDataManagerSections.tsx` 495（`5277071`）
- [x] 收口：`pnpm run verify` 连续五轮全绿（46 个测试文件 / 276 用例），提交前未做破坏性改动；真机手测项见 §5.3 与 `docs/local-development.md` §5.2

## 附录 C 次轮候选

| 文件 | 行数 | 备注 |
|---|---:|---|
| `plugins/workspace-materials-host/src/vectorcraft-bridge.ts` | 846 | 与 materials 的 host 改造强相关，等 P2-2 稳定后再动 |
| `plugins/workspace-materials-ui/src/components/MaterialDataManagerView.tsx` | 840 | 是 materials-ui Context 的主要消费者，等 P4-1 之后动 |
