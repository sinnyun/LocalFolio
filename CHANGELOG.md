# CHANGELOG

LocalFolio 的能力演进记录。可安装的归档与发布说明见 [GitHub Releases](https://github.com/sinnyun/LocalFolio/releases)。

最新在前。

---

## 0.3.0-alpha.26

- **共享物料能力**：新增 `base-material-forms-host/ui`，共用物料选项、模板、管理表格与 React 填写表单。VectorCraft 与 TraceDraw 共用全局数据，项目数据按工作区和项目 ID 隔离；首次读取备份并迁移旧物料目录，保留源文件。
- **TraceDraw 工作区**：新增 `workspace-tracedraw-host/ui`，通过 DSH 管理的独立 MCP 进程创建 A3 横向图稿、顶部栏与信息栏。生成时创建独立文件夹，保存 `material.tdraw` 和 `material.json`；再次打开文件夹后更新原文件并在同目录备份。未加入独立 CLI 绘图分支。
- **DSH 接口兼容**：外壳快捷键注册使用当前描述符字段，子进程桥接补齐必需的工作目录，修复工作台启动与程序路径检测失败。

- **门禁**：`pnpm run verify` 增加打包归档一步（typecheck → build → check-artifacts → pack:workbench → vitest）。打包链路过去只在 CI 里跑，本地永远看不到它的失败；现在 verify 绿了，`dist/localfolio-workbench.tgz` 也就绪，代价约 5 秒。

---

## 0.3.0-alpha.25

这版加的是**进行中项目**：标记你正在做的几个文件夹，打开就落在昨天那个项目里——左栏是该项目的完整文件夹树，中区是完整的文件操作面。它和项目库是两回事：项目库管归档与历史，进行中项目管「我现在在做什么」。

为了让这件事不靠复制实现，文件浏览面被提升成通用能力：`workspace-files-host` 改名为 `base-files-host`，界面搬进新的 `base-files-ui`，文件浏览器与进行中项目**共用同一份中区 / 右区 / 底区代码**。以后文件浏览器加功能，进行中项目自动获得。

- **新增工作区**（`@folio/workspace-active-host` + `@folio/workspace-active-ui`，形态 A）：顶部项目下拉（切换 / 添加 / 重命名显示名 / 重新选择文件夹 / 从列表移除），下方钉住的项目文件树（默认展开 2 层、更深懒加载、另给带 2000 目录上限的「全部展开」）。切换项目只把**左栏**导航到项目根，右栏留给你随手浏览别处；中区走到项目外时树不动，只在顶部出一条「回到 <项目名>」提示。
- **失效处理**：文件夹被改名 / 移动 / 删除后，该项在下拉里标红；由你选「重新选择文件夹」或「从列表移除」。移除**只删记录，绝不碰磁盘**。失效探测带硬超时（单次 2s、并发 8、整批 5s），挂一个不响应的网络驱动器也不会让工作区卡住。
- **改名与存储**：`workspace-files-host` → `base-files-host`，`files.*` 动作与三条只读路由不变。**存储命名空间随之变成 `base-files-host`，没有做数据迁移**——开发机上的旧目录 `%LOCALAPPDATA%\LocalFolio\plugins\workspace-files-host\` 会变成孤儿，需要保留收藏夹 / 标签的话请手工迁移 `preferences.json` / `favorites.json` / `metadata.json`。
- **新增基础能力**（`@folio/base-files-ui`）：`createFilesFrameApp({ workspaceId, left, features })` 装配四区；`left` 决定左栏（两个工作区唯一的界面分叉），`features` 决定启用哪几块能力（`cards` / `inspector` / `ops` / `search` / `menus` / `drag` / `status`）；九个 `src/entries/*` 模块声明能力边界。[ADR-0012](docs/adr/0012-file-browsing-surface-is-a-base-capability.md)
- **新增扩展点**（`ctx.folioFiles.registerExtension`）：只对某个工作区有意义的界面补充运行期注册，不参与打包，也不会出现在另一个工作区里。第一个真实用例是进行中项目往中区工具条追加的「在资源管理器中打开当前目录」与「刷新」。[ADR-0013](docs/adr/0013-slots-belong-to-content-owners.md)
- **术语**：新增 Active Project（进行中项目）、Archived Project（归档项目）、Files Extension（文件浏览扩展）。
- **测试**：`base-files-ui` 保留原有 18 个界面用例（一行未改，作为「行为不变」的硬证据）并新增四区装配 3 例、扩展注册表 4 例；`workspace-active-host` 9 例（含路径归一、失效探测与超时预算）；`workspace-active-ui` 6 例；`workspace-files-ui` 薄壳 2 例。全量 `pnpm test` 62 个文件 / 403 个用例通过（Windows 上 402 通过、1 个 POSIX 用例按平台条件跳过）。路径归一按平台处理：Windows 上小写（文件系统不区分大小写），POSIX 上原样保留，不再把 `/tmp/...` 改写成 `\tmp\...`，Linux CI 与 Windows 开发机跑的是同一份逻辑。
- **发布链路**：`check:artifacts` 现在同时校验每个插件 `package.json` 的 `files` 清单是否都能在磁盘上解析——`pack:workbench` 正是按这份清单打归档，缺目录过去只会在推完 tag 之后以 CI 崩溃的形式暴露。`workspace-active-host` 补上了 `locale/` 与 `icon.svg`（此前只写在清单里）。

---

## 0.3.0-alpha.23

这版修的是「拖出去不是文件」：文件浏览器把文件拖到资源管理器 / 微信 / Photoshop 时，接收方只拿到一段文件名文本；项目库的缩略图则完全拖不出去。根因不是缺原生能力，而是拖拽预热（`prepare()`）是异步的，而 `dragstart` 是同步事件——没就绪的那次拖拽被桥接层降级成 `text/plain`；更糟的是 `dragend` 会 `abort` 还没完成的预热，于是下一次拖动也永远等不到文件载荷。


### 拖出成文件

- **不再降级成文件名文本**：有 DSH `fileDrag` 服务时，载荷没就绪就取消本次手势并提示「文件正在准备，请稍候再拖一次」，绝不写 `text/plain`；只有宿主完全没有 `fileDrag` 时才保留文本降级。浏览器端的 `DownloadURL`（Chrome / Edge 支持拖出成文件）现在能真正生效。会话新增 `ready` 与 `setFallbackPayload()`，跨工作区载荷在 DSH 的 `DragEvent` 初始化之后再补写，避免被 `transfer.items.clear()` 清掉。
- **预热时序**：新增 `useFolioFileDrag`（`@folio/base-ui-kit/client`）统一管理拖拽生命周期——`pointerdown` 立即预热，悬停 80ms 预热（≤32MB，避免扫过大文件就整份读取）；`dragend` 保留句柄给连拖（3s 后释放；未就绪 15s，期间绝不 abort），离开条目 5s 后释放。
- **归档条目首次拖出即成立**：拖拽源直接用 `/lf/files/download` 交给 Host 按项目解析器提取，不再要求「先提取完再拖一次」；`files.project.materialize` 只在后台补跨工作区互拖用的实体路径。
- **项目库支持拖出**：文件卡片（网格 / 瀑布 / 等高 / 列表）与右区选中文件卡片可拖出，载荷是 `/lf/files/download?path=<项目根>/<relPath>` 指向的**原始文件**（归档内条目按需提取），不是缩略图；项目总览卡片拖出的是封面源文件（`coverRelPath`），没有封面时不可拖。项目库特意不走 `/lf/projects/media`：那条路由只服务可预览的媒体类型，拖 `.txt` / `.zip` / `.cdr` 会 500。

### 测试与文档

- `base-ui-kit` 新增 `use-folio-file-drag.test.tsx`（4 例）：按下预热、无载荷取消、拖完保留句柄到卸载才释放、无 `folioInteractions` 时空操作。
- `bridge-dsh-interactions-ui` 覆盖：`ready` 状态、浏览器分支在 `DownloadURL` 之后补写 `FOLIO_DRAG_MIME`、载荷未就绪时取消且不写 `text/plain`。
- `workspace-projects-ui` 新增 1 例：文件卡片 `draggable`、拖拽源是原始文件下载 URL、归档条目触发 `files.project.materialize`。
- `bridge-dsh-interactions-ui` / `workspace-files-ui` / `workspace-projects-ui` / `base-ui-kit` 的 `docs/DETAIL.md` 与根 `README.md` 同步更新拖拽契约。

---

## 0.3.0-alpha.22

文件浏览器不再用一张硬编码的扩展名清单决定「这个文件要不要显示缩略图」，改成**注册表声明 + 运行时向系统探测**。典型症状是 `.cdr` 在装了 CorelDRAW 的机器上也不出图：系统明明有 `IThumbnailProvider`，但请求在编译期就被 `windowsThumb` 清单挡掉了，连一次 Shell 调用都没发生。

### 缩略图判定

- **`thumbSupported` = 注册表声明**（`hasThumbGenerator(ext)`）：注册表给该格式声明了任意生成器（专项或 Shell 兜底）就值得发一次请求。`.cdr .ai .eps .blend .c4d .max .indd` 等设计 / DCC 工程与 3D 模型因此恢复；没有生成器的音频、可执行文件、代码与压缩包仍不请求。
- **能不能出图 = 系统说了算**：`/lf/files/thumb` 生成前调用 `ctx.folioNative.probeThumbProvider(ext)`，查 `.ext\ShellEx\{8895b1c6-…}`、默认 ProgID、`SystemFileAssociations\.ext` 三处（`Registry.ClassesRoot`，含每用户注册）。判为 `absent` 且注册表没声明专项生成器时直接 `204`（`private, max-age=600`），省掉一次必然失败的 COM 调用，也不往缩略图索引写无意义的 `MISSING`；`registered` / `unknown` 才真正生成。
- **探测实现**（`@folio/base-native-host`，`win-thumb-probe.ts`）：一次 PowerShell 调用批量查多个扩展名（经环境变量传入，不拼命令行），结论按扩展名缓存 10 分钟，同一 tick 的请求合并；`unknown` 只短暂缓存，避免探测进程坏掉时每个请求都重启它。装 / 卸软件后调用 `invalidateThumbProviderProbes()` 失效。
- **契约收敛**：移除 `windowsThumb` 能力表与 `isWindowsThumbExtension`，新增 `hasThumbGenerator()`；`mediaFormatSupportMatrix()` 的 `windowsThumb` 列改名 `hasThumbGenerator`（含义变成「注册表是否声明了生成器」）；`FolioNativeService` 新增可选 `probeThumbProvider()` / `invalidateThumbProviderProbes()`，缺省实现视为 `unknown`，测试替身与旧 service 不需要改。

### 测试与文档

- `base-contract` 把「Windows 缩略图清单与旧实现逐项一致」换成「可尝试性由注册表推导」，钉住 `.cdr` 等声明了 Shell 生成器、`.mp3/.exe/.zip` 没有。
- `base-native-host` 新增 3 个用例：批量合并与缓存、`invalidate` 后重新探测、探测失败按 `unknown` 处理且不缓存。
- `workspace-files-host` 新增 1 个用例：`.cdr` 进目录列表时 `thumbSupported` 为真；探测 `absent` 时 204 且不调用生成、`registered` 时正常出图、注册表声明的专项生成器不受探测否定。
- `workspace-files-host/docs/DETAIL.md` 更新 §5 判定规则与 §7 缩略图章节（顺带纠正池容量 / 超时的过时数字），`base-thumbs-host/docs/DETAIL.md` 记录 `windowsThumb` 的退场。

---

## 0.3.0-alpha.21

文件浏览器这轮把左侧栏与文件视图补成更接近资源管理器的操作习惯：侧栏分区可折叠、快捷文件夹可增删改、驱动器可隐藏网络盘、空白处双击回上一级、空白处拖框多选，并在右键菜单里接入 Windows 原生 Shell 菜单。

### 左侧栏

- **分区折叠**：收藏夹 / 标签 / 快捷文件夹 / 驱动器 / 文件树各自有标题行与独立的展开状态，整行点击折叠，右侧操作按钮保留；状态写入 `localStorage['folio.files.sidebar.sections.v1']`，刷新后沿用。收藏夹内的分组折叠保持不变。
- **快捷文件夹管理**：新增管理器弹层，可新增（名称 + 路径 + 系统选目录）、给系统项 / 固定项改名换路径、移除任意项（系统项只记隐藏，不删磁盘目录）。Host 新增 `files.prefs.quick.add|update|remove`，`preferences.json` 增加 `quickFolderOverrides` / `hiddenQuickFolders` / `customQuickFolders`；合并顺序是系统项 → 固定项 → 自定义项，路径去重。
- **隐藏网络驱动器**：驱动器分区标题右侧的 `Network` 按钮切换 `files.prefs.networkDrives`；`files.roots` 过滤 `kind: 'network'` 并回传 `hideNetworkDrives` / `hiddenNetworkDriveCount`，隐藏时在列表底部显示「已隐藏 N 个网络驱动器 · 显示」，文件树同步使用过滤后的根列表。

### 文件视图

- **双击空白回上一级**：双击滚动区的空白位置（排除条目、分组头、按钮、输入框与滚动条）等价于「上一级」，与工具栏的上箭头一致。框选只在指针移动超过阈值后才捕获指针，普通单击 / 双击不会再被改写成「清空选择」。
- **框选多选**：在空白处按住左键拖出选框，按条目矩形命中选择；`Ctrl/Cmd+拖动` 追加，单击空白清空。原有 `Ctrl/Cmd+单击`、`Shift+单击`、`Ctrl+A` 与键盘导航不变。
- **Windows 原生右键菜单**：条目菜单与空白处菜单新增「打开系统右键菜单」。界面把点击位置换算成物理屏幕坐标传给 Host，Host 经 `ctx.folioNative.showShellContextMenu()` 弹出资源管理器同款 `IContextMenu`（打开方式 / 发送到 / 属性等命令由 Shell 自己执行）；目录空白处打开的是目录背景菜单，归档条目禁用。非 Windows 或缺原生服务时保留原有桥接菜单并提示不可用。
- **多选与原生菜单**：多选时把整组选中路径交给 Shell 的多选 `GetUIObjectOf`，菜单标题带「N 项」；同一父文件夹内可选多个文件 / 文件夹，跨目录多选返回「只支持同一文件夹内的多选」提示。
- **原生实现**（`@folio/base-native-host`，`win-context-menu.ts`）：C# 5 辅助类型 + PowerShell STA 现场编译，`SHParseDisplayName` / `SHBindToParent` / `GetUIObjectOf` 取菜单，`TrackPopupMenuEx` 弹出，`IContextMenu2/3` 转发自绘菜单消息；多选目标的完整 PIDL 保留到菜单关闭才释放。脚本落临时 `.ps1` 绕开 Windows 32K 命令行上限，打印 `READY` 后 Node 立即返回，菜单关闭后恢复前台窗口。契约新增 `NativeShellContextMenuOptions/Result` 与可选的 `showShellContextMenu()`。

### 测试

- `workspace-files-host` 新增 2 个用例：快捷文件夹增删改（含系统项改名 / 隐藏）、网络驱动器隐藏 / 恢复、文件与目录背景的系统菜单转发、同目录多选与跨目录拒绝。
- `workspace-files-ui` 新增 `files-browse-ux.test.tsx` 6 个用例：五个分区折叠与本地记忆、快捷文件夹管理器增删改、网络驱动器隐藏 / 恢复、双击空白回上级、空白拖框多选、多选后把整组路径交给原生菜单；现有右键菜单用例补上条目与空白处的系统菜单断言。
- `base-native-host` 新增 3 个脚本构建用例（路径按行 Base64、多选路径、坐标缺省与菜单 C# 入口）。

---

## 0.3.0-alpha.18

本版两块变化：集合视图工具栏从文字下拉改成图标菜单；文件浏览器浏览到项目库项目时自动切换成「归档感知」浏览，归档包里的文件也能看缩略图、双击打开、拖出与复制。

### 文件浏览器 ↔ 项目库归档联动

文件浏览器现在会在浏览到项目库项目时自动切换成「归档感知」浏览：项目里只剩在 `.zpaq` 包里的文件也能看到缩略图、双击打开、拖出和复制，拿到的都是归档里的原文件。

- **契约**（`libs/base-contract`，`projects.ts`）：`folioProjectsHost` 新增三个只读接口——`findProjectForPath`（路径 → 项目 + 相对路径，目标不必存在）、`listProjectDirectory`（清单某一层的条目与 `archiveOnly` 标记）、`resolveProjectFile`（按 `open` / `media` / `reveal` 目的解析实体路径并带回 `thumbKey`），配套 `ProjectPathMatch` / `ProjectDirectoryListing` / `ProjectFileResolveResult` 类型。
- **项目库后端**（`@folio/workspace-projects-host`，`project-browse.ts`）：实现上述三个接口；把 `projects.file.open|preview|reveal` 里重复的「磁盘优先、再交给 `ProjectFileResolver`」逻辑收成 `resolveProjectFileForPurpose` 一份，`open` 优先 `resolveForOpen`、`media` 反之、`reveal` 只认 `resolveForReveal`。
- **文件浏览器后端**（`@folio/workspace-files-host`）：`registerWorkspaceFilesHost` 增加可选的 `projects` 取用器（`apply` 里用 `ctx.get('folioProjectsHost')`，没装项目库时完全降级）。项目目录的 `files.list` 合并清单条目、隐藏 zpaq 卷/备份等产物、为只剩在清单里的目录合成可进入的虚拟目录，并在结果里返回 `project` / `archiveOnly`；`files.inspect` 对归档条目先提取再读尺寸与文本，但 `entry.path` 保持虚拟路径、`mediaUrl` / `thumbUrl` 指向项目路由；`files.preview` / `files.ops.open` / `files.reveal` 与 `/lf/files/media`、`/lf/files/download` 在路径不存在时回落项目解析；新增 `files.project.materialize` 把一批条目转成实体路径（最多 200 条）。
- **文件浏览器界面**（`@folio/workspace-files-ui`）：归档条目显示「归档」徽标，状态栏显示「项目内 / 归档项目 / 归档目录 · 只读」；缩略图改走 `/lf/projects/thumb`，检查器对归档条目禁用属性与终端并提示来源；拖拽在 `pointerdown` 就先提取（首次未就绪时用下载 URL 兜底并提示再拖一次），`复制` / `复制到…` 先提取再进剪贴板与传输任务；`剪切` / `移动` / `重命名` / `删除` / `副本` / `隐藏属性` / `属性` 对归档条目禁用（菜单置灰 + 入口提示），只读目录禁用新建与粘贴。`FileEntry` 增加 `projectId` / `projectRelPath` / `projectThumbKey` / `archiveOnly`，`PaneState` 记录当前目录的 `project` 与 `archiveOnly`。
- **测试**：`workspace-projects-host` 新增 1 个用例（路径匹配、归档目录清单、解析器回落与 `projects.file.open` 实参）；`workspace-files-host` 新增 `project-browse.test.ts` 4 个用例（清单合并与产物隐藏、缺失目录、预览/打开/定位/materialize 回落、归档条目详情）；`workspace-files-ui` 新增 1 个用例（归档徽标、项目缩略图路由、写操作菜单禁用、复制前 materialize）。全量 `pnpm test` 54 个文件 / 358 用例通过（`base-env-check-host` 那条探测真实可执行文件版本的用例首次全量跑时出现一次环境性波动，单跑与复跑均通过）。真机用临时项目验证：归档（源文件回收）后文件浏览器显示「归档项目 + 归档徽标 + 项目缩略图」，双击 `hero.jpg` 从 `.zpaq` 提取后交给 Quick Look，`Ctrl+C` / `Ctrl+V` 复制出的 `cover.png` 与归档内原文件同为 667 B。

### 集合视图工具栏图标化

文件浏览器与项目库的集合视图工具栏从一排文本下拉改成图标按钮 + 下拉菜单，四区里那一行不再被「按时间分组」「按最近扫描」这类长文案撑开。

- **新原语**（`@folio/base-collection-ui`，`CollectionIconMenu.tsx`）：`size-6` 图标触发器 + 单选菜单（`DropdownMenuRadioGroup`），`title` / `aria-label` 拼成 `${label}：${当前选项}`；`active` 缺省按「当前值 ≠ 第一个选项」推断，让「全部分类 / 不分组 / 默认排序」自然成为未激活态；`CollectionOption` 增加可选 `icon`，菜单项可带图标。该组件随 `@folio/base-collection-ui/client` 导出，工作区可直接在 `extraFilters` 里复用。
- **统一工具栏**（`CollectionToolbar`）：类型筛选（`ListFilter`）、分组方式（`Layers`，菜单项带 不分组/时间/类型/名称/文件夹 图标）、排序依据（`ArrowUpDown`）改为图标菜单；排序方向仍是独立的升降序图标按钮。缩略图尺寸滑杆的「缩略图」文字换成 `Image` 图标，数值保留。关键词输入框、四视图切换与各工作区插槽不变。
- **文件浏览器**（`@folio/workspace-files-ui`）：星级筛选同样换成 `Star` 图标菜单（与隐藏文件图标开关并排）；分类与排序菜单项补上对应文件类型图标。原有 `data-lf-files-*` 标记全部保留，只是从 `SelectTrigger` 移到了图标按钮上。
- **项目库**（`@folio/workspace-projects-ui`）：项目内文件的中区随共享工具栏一起变化，分类/排序菜单项补图标；项目卡片总览的标签筛选（`Tag`）、排序（`ArrowUpDown`）、卡片缩放（`LayoutGrid`）也改为图标菜单，其中排序与缩放保持不高亮。
- **测试**：`base-collection-ui` 新增 1 个用例，断言工具栏不再渲染 `combobox`、三个触发器按 `分组方式：按时间分组` 这类可访问名暴露当前值，并能从菜单里选中新选项；三段内环（`base-collection-ui` / `workspace-files-ui` / `workspace-projects-ui`）全部通过。

---

## 0.3.0-alpha.17

文件浏览器从「只读浏览」补成可实际管理文件的资源管理器：多选、写操作、后台复制/移动、递归搜索与属性。

- **多选与键盘导航**：每栏维护选中集合与锚点，支持 `Ctrl/Cmd+单击` 切换、`Shift+单击` 按当前可见顺序范围选择、`Ctrl+A` 全选、方向键/`Home`/`End` 移动并自动滚进视口。检查器在多选时切换为汇总视图（数量、文件夹/文件数、合计字节、批量复制/剪切/副本/重命名/删除/复制路径），状态栏显示已选摘要。为此给 `@folio/base-collection-ui` 的 `CollectionBrowser` 增加通用 `scrollToItemKey`，选中项变化时按行坐标滚进视口。
- **写操作后端**（`@folio/workspace-files-host`，`file-ops.ts` + `names.ts`）：新增 `files.ops.createFolder` / `createFile` / `rename` / `duplicate` / `recycle` / `deletePermanent` / `setHidden` / `batchRename` / `properties` / `hash` / `open` / `openTerminal` / `pickFolder`。名称按 Windows 口径校验（非法字符、保留名、结尾空格或句点、255 长度）；重命名不覆盖；副本自动递增；批量重命名支持 `{name}` / `{ext}` / `{n}` / `{nn}` / `{nnn}` / `{date}` / `{parent}`，两阶段执行避免交换名互相覆盖；删除默认走 `ctx.folioNative.recyclePaths()`，永久删除标记 `risk: critical` 走两步确认；重命名/删除/移动拒绝盘根、用户主目录与系统目录。
- **复制 / 移动后台任务**（`transfer.ts` + `copy.ts` + `actions-transfer.ts`）：`files.ops.planTransfer` 先算目标、同名冲突与字节/文件数，界面据此弹「保留两者 / 跳过 / 覆盖」；`files.ops.transfer` 通过 `ctx.folioTasks` 入队（`scope: 'files'`，可暂停/停止，逐项进度与失败重试），自己递归复制、临时文件原子落位、保留时间戳、跨卷移动退化为复制+删源。复制/移动文件夹到自身或子目录会被拒绝。
- **递归搜索与属性**：`files.search` 在指定目录内做有界 BFS（深度 12、结果 400、扫描 4 万、约 3.5 秒），支持 `-词` 排除与 `*` / `?` 通配符；结果作为独立 `search` 栏模式展示，头部可「重新搜索 / 返回目录」。`files.ops.properties` 返回只读判定与按需文件夹用量，`files.ops.hash` 流式计算 SHA-256/MD5（超过 4 GB 拒绝）。
- **界面接线**（`@folio/workspace-files-ui`）：顶部导航拆成 `FilePaneToolbar`；每栏新增新建文件夹/文件、搜索按钮；空白处右键是独立的 `folio.files.pane` 菜单（新建、粘贴、全选、刷新、搜索、终端、隐藏点文件）；条目菜单加入复制/剪切/粘贴到目标文件夹、复制到…/移动到…、副本、重命名、批量重命名、回收站/永久删除、批量星级与标签、系统隐藏属性、属性、默认程序、终端。新增 `FileOpsDialogs`（名称、删除确认、冲突策略、批量重命名预览、属性、搜索）与 `useFilesOps`（界面剪贴板、对话框、任务入队与刷新）。快捷键补 `Ctrl+A/C/X/V`、`Ctrl+Shift+N`、`F2`、`Delete`、`Shift+Delete`、`Enter`、方向键与 `Esc`。
- **测试**：`workspace-files-host` 新增 6 个文件操作用例（创建/重命名/副本/回收站/永久删除确认/批量重命名/属性/校验/搜索/复制移动/自身嵌套保护），`workspace-files-ui` 新增 6 个界面用例（多选与批量删除、F2 与新建、批量重命名、搜索栏模式、属性与文件夹用量、右键菜单与粘贴计划）。`base-collection-ui` 回归 24 个用例。

---

## 0.3.0-alpha.14

新增一个跨工作区的「本地依赖检测」悬浮面板：本机装没装工作台依赖的外部软件、版本够不够、缺的怎么补，一屏看清。

- **检测后端**（`@folio/base-env-check-host`，`ctx.folioEnvCheck`）：内置 zpaqfranz、Everything、Everything es.exe、FFmpeg、ImageMagick、Eagle、VectorCraft、QuickLook 八项。优先向拥有该软件的插件要状态（`archive.tool.status` / `search.status` / `thumbs.tools.status` / `materials.status`）+ `ctx.folioEagle.ping()`，动作缺席或失败才退回自己的路径探测；聚合结果与路径结果合并，而不是互相覆盖。Eagle、QuickLook 这类 GUI 程序只判文件存在，绝不为了拿版本把它们启动起来。
- **一键安装**（`envcheck.install`）：托管项下载后落位到 `plugins/base-env-check-host/data/tools/<id>/`，校验 PE 头，再把路径写回依赖插件配置（`search.settings.update` / `thumbs.tools.config`），让功能立即生效；写回失败只在结果里说明，不静默。zpaqfranz 优先委托归档插件的 `archive.tool.download`，避免同一引擎出现两个副本。只能引导的项（Everything / Eagle / VectorCraft / QuickLook）返回官方下载页说明。
- **下载韧性**：GitHub API 匿名配额用尽（403）时，退到 `releases/latest` 的 302 Location 取 tag 再拼 `releases/download/<tag>/<asset>`，不再因为一次限流就让安装整体失效；`fetch failed` 之类原始错误改写成带镜像建议的中文提示。ImageMagick 官方只发 `.7z`，解压统一交给系统 bsdtar（`tar.exe -xf`）——同一台机器上 zip 与 7z 走一条路径，也绕开 PS 7 Archive 模块在部分 .NET 版本上 `ExtractToDirectory` 重载缺失导致的静默解压失败。暂存目录放在落位目录**外部**，避免「先删旧版本」把刚解压好的内容一起删掉。
- **面板**（`@folio/base-env-check-ui`）：通用悬浮面板 + 标题栏按钮，汇总可用/缺失/过低的项，支持按名称、路径或受影响功能过滤，按分类筛选与「只看待处理」；每项显示版本对最低要求的结论、来源路径（点击定位）、探测说明与受影响的功能标签。`envcheck` scope 的安装任务在底部显示进度与取消，失败时展示最近 10 分钟内的错误原因。自定义检测项支持名称 / 命令或绝对路径 / 版本参数 / 最低版本 / 官网，版本参数留空即只判存在性。
- **统一到一处管理**：zpaqfranz 的下载不再委托归档插件——`feature-archive-host` 删掉 `archive.tool.download` / `pickLocal` / `revealDir` 与 `downloadManagedBinary` / `importLocalBinary`，只保留 `archive.tool.status`、`archive.settings.update` 与缓存维护；引擎由依赖面板自己下载并写回 `customBinaryPath`。各项具体配置也收进面板：`EnvItemConfig` 描述字段，`envcheck.configure` 转发给拥有它的插件（`archive.settings.update` / `search.settings.update` / `thumbs.tools.config` / `materials.settings.update` / `eagle.settings.update`），空串表示回到自动探测。Eagle 因此新增 `eagle.settings.get|update`（`baseUrl` 可配置，空串回落到 `http://127.0.0.1:41595`），`ctx.folioEagle` 在调用方未显式传地址时读取该设置。
- **工作区退化为消费方**：项目库的「归档引擎」按钮改为「归档策略」（只剩分卷 / 压缩 / 源处置 / 缓存），弹窗顶部与 Inspector 未安装横幅都换成「打开依赖检测」跳转；物料设置的 CLI / GUI 路径输入与状态徽章移除，只留控制端口与两个同步开关，底栏「未检测到 VectorCraft CLI」直接可点开依赖面板。跨插件打开面板统一走契约里的 `openDependencyCheckPanel(ctx.folioShell)` 与 `ENV_CHECK_PANEL_ID`，面板未安装时返回 false、调用方显示提示而不是静默失败。
- **7z 解压不再依赖 bsdtar**：部分 Windows 自带的 `tar.exe` 没编入 liblzma，ImageMagick 的 `.7z` 会报 `LZMA codec is unsupported`。现在 7z 走独立解码器链——已安装的 7-Zip → 托管的 `7zr.exe`（首次自动下载 600KB 官方独立解码器，落在 `data/tools/_decoders/`）→ 最后才回退 tar；zip 仍走 tar。下载失败或解码器不可用时给出「请安装 7-Zip 或点导入」的明确错误，而不是抛原始 stderr。
- **安装位置探测补齐三类来源**：内置候选只覆盖默认安装路径，Eagle / FFmpeg 装在非默认盘就误报「未安装」。现在依次查注册表 `App Paths`、`<盘符>:\<目录>` 浅扫（Eagle、FFmpeg、Everything、es.exe、QuickLook、VectorCraft）、scoop/choco/winget 约定目录；盘符与注册表结果缓存 60 秒，避免 8 个检测项重复扫同一批盘。注册表查询的 stderr 被显式接管，不污染宿主日志。
- **es.exe 换下载源**：官方 `es.zip` 停在 1.1.0.18 且不支持 `-json`（实测 `Unknown switch`），一键下载永远升不到可用版本。改从 GitHub `voidtools/ES` 的 `ES-<tag>.x64.zip` 下载（当前 1.1.1.40）。
- **版本门槛不再被旧副本挡住**：托管副本低于最低版本时继续探测系统安装，系统里有更新版本就用系统的；下载结果的版本不达标时只落位、不写回依赖插件配置（避免把用不了的 es 写进 `search.settings.esPath`）。面板上「版本过低」的按钮文案改为「一键升级」。
- **真机验收**：8 项检测在开发实例中全部命中真实安装（zpaqfranz 65.24z、es.exe 1.1.1.40、FFmpeg、ImageMagick、Eagle、VectorCraft 0.24.1、QuickLook）；ImageMagick 一键安装下载 12.2 MB 落位，`thumbs.tools.config.magickPath` 写回；zpaqfranz 经依赖面板重新安装 15.1 MB 落位到面板托管目录，`archive.settings.update.customBinaryPath` 写回后 `archive.tool.status` 转为 `source: custom`；VectorCraft 的 `cliPath` 从面板配置对话框写入 `materials.settings.update`，清空后回到自动探测；项目库「归档策略」弹窗与物料设置弹窗均只剩各自策略/同步项，跳转按钮可打开依赖面板。
- **测试**：`base-env-check-host` 22 个用例（版本比较、镜像拼接、Release 解析、API 限流回退、单文件/zip 落位、状态聚合、配置转发、自定义项、安装入口），`base-env-check-ui` 5 个用例（注册、渲染、安装调用、配置转发、过滤）。

---

## 0.3.0-alpha.14

工作台不再自带图片/文件查看器，「看大图」统一交给本机安装的 Quick Look。

- **原生预览能力**（`@folio/base-native-host`）：`ctx.folioNative.previewPath(targetPath)` 走 QL-Win 的命名管道 `\\.\pipe\QuickLook.App.Pipe.<SID>`，发送 `QuickLook.App.PipeMessages.Invoke|<path>|`。用 `Invoke` 而非 `Toggle` 是有意的：`TogglePreview` 在「同一文件已预览」时会关掉窗口，`InvokePreview` 对同一路径直接返回，才是「点击查看」需要的幂等语义。实例没运行就依次在 `%LOCALAPPDATA%\Programs\QuickLook`、Program Files、WinGet Links、`PATH` 里找 `QuickLook.exe` 拉起，等管道就绪后补发；找不到返回 `reason: 'not-installed'`。macOS 走 `qlmanage -p`。实时管道监听与消息递交可在单测里替换 `QuickLookTransport`。
- **动作层**：新增 `files.preview` 与 `projects.file.preview`。项目侧把「压缩包内条目先由扩展解析器解出实际路径」的逻辑从 `projects.file.open` 抽成共用的 `resolveFileForSystem()`，预览与打开因此走同一条解析链路，不会出现预览拿不到归档内文件的情况。
- **界面替换（不回退）**：
  - 文件浏览器：图片双击、右键「查看大图」、检查器的放大按钮三处全部改为 `files.preview`；右键菜单项改为「用 Quick Look 预览」并覆盖所有非目录条目（原先只有图片有菜单项）；非图片双击原本无动作，现在也预览。
  - 项目库：双击一律预览，右键菜单新增「用 Quick Look 预览」，保留「用默认程序打开」给编辑场景。
  - 删除 `@folio/base-collection-ui` 的 `useLightboxState` / `<CollectionLightbox />`、两个工作区的灯箱状态与渲染入口。`@folio/base-ui-kit` 的 `Lightbox` 原语保留（测试画廊仍在用）。
  - 选择不回退是明确的：Quick Look 缺失时 Host 返回 `not-installed`，界面 toast 提示安装，不会悄悄换回旧查看器。

---

## 0.3.0-alpha.13

本轮把四件跨插件的通用能力收进 `@folio/base-contract` 并让消费方改成只消费，同时补上两条数据安全纪律。

- **查询表达式引擎**（`libs/base-contract/src/query.ts`）：`parseQueryExpression` / `matchQuery` / `tryParseQueryExpression` 支持空格 AND、`|` OR、前缀 `-` NOT、引号短语、括号分组与 `字段:值` / `标签=值` 精确匹配，预算 512 字符 / 32 词项 / 8 层括号；跨进程传表达式树而不是字符串。语法与字段别名见 [ADR-0009](docs/adr/0009-media-registry-and-query-engine-live-in-contract.md)。
- **媒体格式单一注册表**（`libs/base-contract/src/media-formats.ts`）：`MEDIA_FORMATS` 统一扩展名 → MIME / 分类 / kind / 专项缩略图生成器 / `alpha` / `streamable` / `heavy` / `thumbEligible`，并新增消费者能力表（`textPreview` / `imageProbe` / `windowsThumb`）；`mediaFormatSupportMatrix()` 只声明能力与待验收消费者，不输出「已支持」。**四处扩展名副本全部收口**：`workspace-projects-host` 扫描器、`base-thumbs-host` 的四份数组与忽略/重型名单、`base-fs-host` 分类器、`workspace-files-host` 分类器都改为派生；`FileCategory` / `FsFileCategory` 也从 `MEDIA_CATEGORIES` 派生。新增 `classify-consistency.test.ts` 钉住三个分类入口与注册表的一致性。[ADR-0009](docs/adr/0009-media-registry-and-query-engine-live-in-contract.md)
- **JSON Store 兼容纪律**（`@folio/base-storage-host`）：磁盘格式加保留键 `__schemaVersion`；`jsonStore(file, schema, defaultValue, { version, migrate })` 支持旧文件可读、缺字段由默认值补齐、未知字段原样保留、迁移只跑一次、新版本文件**只读降级**（`json_store_read_only`）、损坏与结构不兼容分别报 `json_store_corrupt` / `json_store_incompatible`。`readEnvelope()` 暴露 `schemaVersion` / `readOnly` / `migratedFrom` / `unknownKeys`。
- **危险动作二阶段确认与幂等键**（`@folio/base-runtime-host`）：动作新增 `risk: 'normal' | 'critical'`；`critical` 首次调用不执行，只返回 `confirmation_required`（409）与绑定 `planHash` 的一次性挑战；第二次必须回传同一 `challengeId` / `planHash` / `idempotencyKey` 才执行，挑战先消费再执行、有 TTL、同键并发共享一次执行、成功结果按幂等键缓存。确认走请求头（`x-folio-*`），不污染动作输入。[ADR-0010](docs/adr/0010-critical-actions-require-two-phase-confirmation.md)
- **标记真实危险动作**：`canvas.boards.delete` 与 `archive.project.cleanExtracted` 改为 `risk: 'critical'`；画板删除补了真正的确认对话框，两条调用点改用 `rpcCallWithConfirmation`，Host 侧新增 `executeActionWithConfirmation` 供已获人工确认的调用方使用。
- **AI 内容分层**（`@folio/workspace-projects-host`）：清单新增 `layers.manual` / `layers.ai`，扁平 `tags` / `summary` / `projectType` 退化为投影缓存（标签取两层并集、摘要与类型人工优先）。AI 重新分析只整层替换 `ai`，永不覆盖人工内容；新增 `projects.meta.clearAi` 与 Inspector 的「清空 AI 内容（保留人工内容）」入口；`projects.batch.tag` 的 `removeTags` 同时剪两层。旧清单（无 `layers`）按人工层处理，扫描器重建清单时不再丢弃分层。真机验收发现并修掉一处静默无效：旧清单无法区分 AI 与人工内容，`clearAi` 对它们只会掉标记，现改为返回 `reason: 'legacy-manifest'`、隐藏按钮并提示重新提取建立分层（`canClearAiContent()` 判定，附单测）。
- **项目数据形状收敛进契约**（`libs/base-contract/src/project-schema.ts`）：清单、摘要、全局索引、AI 分层、归档元信息的 Zod schema 与类型从 `workspace-projects-host/src/types.ts` 移入契约层，Host 与工作区界面共用同一份定义；界面侧 `types.ts` 只剩视图状态类型。归档元信息两个名字统一为「落盘形状 `ProjectArchiveMeta` / 传入形状 `ProjectArchiveMetaInfo`（`z.input`）」，边界显式补默认值。删掉 Host 侧纯转发的 `types.ts`——它是运行时 `export *`，会把整个契约 barrel（含 React）拉进每个 Host 模块。[ADR-0011](docs/adr/0011-project-data-shapes-live-in-contract.md)
- **验证门禁改成「发布才全量」**：日常提交只跑相关范围（`test:plugin` / `typecheck:plugin` / `test`），全量 `pnpm run verify` 前移到带 `v*` 标签的发布提交——`release.bat` 第 4 步本来就跑 verify，CI 也只在 tag 上触发，文档此前写成「提交前一律全量」与管线不符，已按实际门禁改写（`AGENTS.md`、`docs/local-development.md`）。
- **按插件范围验证**（`scripts/scope.mjs` + `pnpm test:plugin` / `pnpm typecheck:plugin` / `pnpm test:changed`）：插件化架构下改单个插件不必跑全量。`test:plugin <名>` 只编译该插件的测试与 import 图（2–4s），`typecheck:plugin <名>` 生成临时 tsconfig 只覆盖该插件及其传递依赖（0.6–2s，全量 tsc 约 6.8s），并会自动降级「单插件模式误报」那一条 cordis `Context.effect` 冲突；真实类型错误照常失败。
- **测试拆成 server / ui 两个 project**（`vitest.config.ts`）：两类成本结构不同——`.test.ts` 是 Host / 契约 / 纯逻辑（node，几乎不吃渲染栈），`.test.tsx` 全部声明 `@vitest-environment happy-dom`，每个文件要拉起重 React + Radix 模块图（单文件启动约 2s）。拆开后 `pnpm test:server`（21 文件 / 177 测试，约 8s）与 `pnpm test:ui`（23 文件 / 93 测试，约 17s）可单独跑；全量用统一并发预算并行两组，并给 UI 侧 15s 超时上限，避免界面测试被 CPU 争抢顶到默认 5s 造成假失败。不要关 `isolate`——界面测试依赖每文件重置的模块状态。
- **项目清单兼容读取**（`@folio/workspace-projects-host`）：`.folio-meta/manifest.json` 不经由 JSON Store 落盘，原先严格校验失败即等于「没有清单」，重扫会用空标签覆盖用户内容。新增 `manifest-compat.ts`：先严格校验，失败则按骨架补齐缺失字段（保留 `tags` / `summary` / `layers` / `archive`，未知字段记入 `droppedKeys`），认不出 `projectId` 或版本未知时仍返回 `null`，读取路径不写盘。
- **集合视图接入查询表达式**（`@folio/base-collection-ui`）：`filterItems` / `filterAndSortItems` 的 `query` 接受完整表达式，新增可选 `getFields(item)` 支持多字段搜索；单个裸词项的过滤结果与旧行为完全一致，语法错误时退化为整串字面量匹配而不是清空列表。解析结果按查询串缓存（16 条），批量渲染不重复解析。

### 依赖

- `@folio/base-collection-ui` 新增 `@folio/base-contract` 依赖（`pnpm-lock.yaml` 同步更新）。

---

## 0.3.0-alpha.12

- 任务监控工作区改为持久化任务账本：`@folio/base-tasks-host` 把任务历史、子项状态与未完成项写入 `plugins/base-tasks-host/data/tasks.json`，重启后历史仍可查看，上次未完成的任务恢复为「已中断」并可继续或重试；监控页的工作区 / 项目 / 状态筛选、搜索词和展开状态写入 `localStorage['folio.monitor.v1']`。
- 完善任务控制语义：新增 `tasks.stop`（停止并保留未完成项）、`stopped` / `interrupted` 状态与 `tasks.retry`（按子项重试）；`pause` / `resume` / `stop` / `cancel` 统一经 RPC 与 SSE 同步。暂停在子项边界协作等待，停止会中止当前子项并保留待处理项，继续时由生产者注册的重试处理器把未完成项交给新任务。
- 后台任务支持子项明细：`TaskRunHelpers.items` 可登记 `{ key, label }` 并逐项报告成功 / 失败 / 取消 / 跳过；`observe` 的 `item` 自动累计子项。任务快照新增 `items` 汇总、`retryable` / `resumable` 与 `retryOf`，新增 `tasks.items` 分页动作。
- 缩略图链路接入子项与单独重试：Eagle 补图（`thumbs.eagle.generate`）、自动缩略图批量（`thumbs.auto.batch`）、项目缩略图活动与归档补图（`archive.project.rebuildThumbs`）现在逐文件记录状态，失败文件可在监控页单选或批量重试；项目 AI 批量提取与批量增量更新也按项目登记子项并支持重试，批量增量更新单个项目失败时改为记录失败项并继续处理其余项目，不再中止整批。
- 重做任务监控 UI：分段进度条区分成功 / 失败 / 跳过 / 取消 / 处理中，显示耗时、按速率估算的剩余时间、最近错误与重试血缘；任务展开后可按「全部 / 失败 / 未完成 / 成功」浏览子项，支持全选失败项、重试选中、重试全部失败与逐行重试。没有子项账本的旧任务会显示说明，并在生产者注册重试处理器时按整个范围重试（项目缩略图会重新检查项目内全部支持文件）。底栏 `TaskStatusBar` 同步支持「停止」与新状态。
- 新增 `release.bat` 一键发布脚本：自动递增版本、同步根 `package.json` 与 `bundles/workbench-suite/package.json`、把本段的 `## 0.3.0-alpha.12` 改成新版本、跑 `pnpm run verify`、提交打标签推送，并等待 GitHub Actions 结束后打印 Release 与安装包直链。脚本只输出 ASCII，避免 `cmd.exe` 代码页乱码；`--dry-run` 可先看计划，`RELEASE_MSG` 可覆盖默认提交信息。

---

## 0.3.0-alpha.11

- 中间文件视图统一到 `@folio/base-collection-ui` 的 `CollectionBrowser`：文件浏览器与项目库现在共用同一套工具栏（关键词筛选、类型/分类筛选、分组方式、排序依据 + 升降序、卡片尺寸、视图切换、折叠全部分组）和同一套布局引擎，两侧的差别只剩卡片内容与各自的数据能力（文件浏览器的星级/隐藏文件、项目库的项目级操作）。
- 新增**瀑布视图**与**等高视图**：瀑布视图按列排布、卡片高度跟随缩略图宽高比；等高视图把同一行的卡片压到同一高度并按比例分配宽度。缩略图解码后把真实宽高比写进共享缓存，两种视图不会在滚动时跳变。文件浏览器与项目库都支持「网格 / 瀑布 / 等高 / 列表」四视图。
- 分组条件统一为 `不分组 / 按时间 / 按类型 / 按名称 / 按文件夹`；文件浏览器原来的「父子文件夹」并入「按文件夹」，项目库新增时间/类型/名称分组。项目库的视图与分组/排序偏好写入 `localStorage['folio.projects.ui.v1']`，文件浏览器沿用 `folio.files.ui.v1`（旧 `gridSize` 与 `parent` 分组自动迁移）。
- 修复统一网格视图卡片行之间缺少垂直间距的问题：网格行距与列距统一使用 12px gap；项目库卡片缩略图改为 `contain`，与文件浏览器一致按原始比例完整显示，不再被裁切。

---

## 0.3.0-alpha.10

- 修复本地构建后热重载时，文件浏览器 / 画板 / 物料工作区左侧面板显示「区域渲染异常」并报 `useSidebar must be used within a SidebarProvider.` 的问题：`@folio/base-ui-kit` 的侧栏 Context、受管 Portal 容器与 Toast 队列改为**页面级单例**（`Symbol.for` 全局符号注册表，见 `page-singleton.ts`），不再随单个插件行被热替换而分叉；`SidebarMenuButton` 的 tooltip 自带 Radix Provider，不再依赖框架那一行的实例；构建脚本对内容未变的产物不再重写，避免一次 `pnpm run build` 因 mtime 变化把每个插件行都热重载一遍。新增回归测试 `plugins/base-ui-kit/src/__tests__/hmr-identity.test.tsx`。
- 项目库（`@folio/workspace-projects-ui`）新增**项目卡片总览**：默认先以虚拟化卡片网格展示全部库的项目，点击卡片进入项目文件视图并可随时返回；左侧栏在总览时切换为库列表（全部项目 / 单库范围、添加、重新扫描、移除），进入项目后切换为该库的项目列表。总览与项目列表共用搜索、标签/变更筛选、排序、卡片缩放、多选批量管理以及既有 AI / 归档 / 缩略图扩展入口。
- 将根包与工作台套件版本同步到 `0.3.0-alpha.10`，确保发布 tag 与归档版本一致。

## 0.3.0-alpha.8

- 将根包与工作台套件版本同步到 `0.3.0-alpha.8`，确保发布 tag 与归档版本一致。

## 0.3.0-alpha.6

- 修复 `zpaqfranz backup -chunk` 生成的编号配套文件（`<stem>_00000000_backup.index` 与 `<stem>_00000000_backup.txt`）被扫描器误判为增量新增文件的问题。
- 修复分卷归档读操作路径解析：校验（`t`）、单文件提取（`x`）、整包顺序还原/抢救（`xx` / `x -recover`）与虚拟盘挂载（`mount`）统一自动解析为 `<stem>_????????.zpaq` 通配分卷目标，兼容既有分卷包（即使 `_00000000_backup.index` 缺失也可正常提取与还原）。

## 0.3.0-alpha.5

- 升级项目库归档插件（`@folio/feature-archive-host` + `@folio/feature-archive-ui`）与扫描器（`@folio/workspace-projects-host`）：新归档全面切换为 `zpaqfranz backup -chunk` 固定大小分卷模式（默认 `8GB`/卷，可在设置中调整，保留跨卷去重与 `.tmp` 中断安全，同时向后兼容既有单文件 `.zpaq`）。
- 归档引擎支持可选 Zstd 压缩等级（默认平衡 / `-m9` / `-m7`）、机械硬盘顺序写入解压（`xx`）以及损坏归档抢救还原（`x -recover`）。
- 一键下载优先托管内置 WinFsp 支持的 `zpaqfranz-full.exe`，并新增只读虚拟盘挂载（`mount` / `mount -all`）与自动卸载生命周期管理。

## 0.3.0-alpha.4

- 升级 `@folio/base-thumbs-host` 缩略图引擎至 v3 架构（方案 B 极致轻量主包）：引入 L0 持久化状态机（优先内置 `node:sqlite` + JSON Store 自动降级与中央 LRU 缓存）、杂项黑名单、三队列并发隔离（`thumbs-fast` / `thumbs-heavy` / `thumbs-eagle`）、L1a/L1b 去白名单化 Try-First 试探与 `>200MB` 重型 PSD/PSB/TIF 避让，以及 L2 ImageMagick 7（内置 `sRGB.icc` + `[0]` 抽层）与 FFmpeg 专项降级。
- 文件浏览器（`@folio/workspace-files-host`）缩略图路由收口至 `ctx.folioThumbs` + `ctx.folioNative`，消除重复进程池；项目库（`@folio/workspace-projects-host`）移除静态后缀白名单，自动通吃 `.cdr`、`.blend`、`.max` 等本机已装软件格式。
- 新增 `@folio/feature-thumbs-eagle-host` 与 `@folio/feature-thumbs-eagle-ui`：提供 `manualOnly: true` 硬隔离的 L3 Eagle 本地 API 手动兜底通道（500ms 探活、专用缓存库切换与自动切回、空间熔断），以及项目库「无缩略图」按后缀分组筛选视图、大文件拷贝二次确认与 `FAILED_EAGLE` 手动重试。

## 0.3.0-alpha.3

- 修复 DSH 在默认 `workspace-write` 沙箱模式下启用工作台时，`base-storage-host` 经由 `ctx.fs` 写入 `%LOCALAPPDATA%\LocalFolio\...` 被拒绝（`file access denied under workspace-write mode`）的问题：插件自有存储统一使用本机原子写（`local-node-fs`），不再受会话 Agent 沙箱策略限制。

## 0.3.0-alpha.2

- GitHub Actions 随版本标签构建、校验并发布 `localfolio-workbench.tgz`。已验证 Windows DSH `0.2.2-rc.5` 能从 GitHub 附件地址安装并启动工作台。[发布记录](https://github.com/sinnyun/LocalFolio/releases/tag/v0.3.0-alpha.2)
- 修复干净克隆缺失的 UI Kit 源文件，以及 Tailwind 构建对 `cmd.exe` 的依赖。
- 修复启用工作台时，存储适配层向 DSH 文件接口传递路径字符串导致的桌面 Host 崩溃。
- 修复 Ubuntu 上解析 Windows Eagle `.info` 路径的兼容性问题。

## 0.3.0-alpha.0

### 新增

- **文件浏览器工作区** `@folio/workspace-files-host` + `@folio/workspace-files-ui`（首个正式产品工作区，形态 A）：快捷文件夹与驱动器容量、懒加载文件树、双栏浏览与可编辑面包屑、Windows 系统缩略图、音视频区间流播放、文本/代码预览、文件检查器。
- **画板工作区** `@folio/workspace-canvas-host` + `@folio/workspace-canvas-ui`（形态 A）：tldraw 无限画布；图片只存本地文件链接；分层 LOD 代理渲染（256/512/1024/2048）；浏览器拖入自动导入托管；断链检测与批量重定位；并向功能插件开放 `ctx.folioCanvas` 链接扩展服务。（[ADR-0005](docs/adr/0005-canvas-stores-file-links-with-layered-lod-proxies.md)）
- **画板 Eagle 链接功能插件** `@folio/feature-canvas-eagle-host` + `@folio/feature-canvas-eagle-ui`：从 Eagle 拖入 `.info` 原图或 `eagle://item/{id}` 深链接时经本地 Eagle Web API 解析原图与来源元数据（条目 ID、名称、所属文件夹、原图路径/URI、缩略图路径、API 地址）并持久化到画板资产，在「图片链接管理」面板展示 Eagle 详情并支持一键在 Eagle 中打开定位。
- **物料工作区** `@folio/workspace-materials-host` + `@folio/workspace-materials-ui`（形态 A）：关联 A3 横版 `.vectorcraft` 文件；页面多选导出单图/多页 PDF；幻灯片式拖拽排序；物料信息头与 VectorCraft 前台双向同步；默认/项目两套物料数据表。（[ADR-0007](docs/adr/0007-vectorcraft-files-stay-the-single-source-of-truth.md)）
- **基础后台任务能力** `@folio/base-tasks-host`（`ctx.folioTasks`）：提供有界并发队列、`node:worker_threads` 执行封装、可暂停/恢复/取消的任务状态机，以及 200ms 节流 SSE `topic` 事件推送。
- **基础桌面原生能力** `@folio/base-native-host`（`ctx.folioNative`）：提供共享 Windows Shell/WIC 缩略图与图像下采样 Worker 池、原生文件/目录选择框、资源管理器定位、默认程序打开与隐藏属性设置。
- **项目库工作区** `@folio/workspace-projects-host` + `@folio/workspace-projects-ui`（形态 A）：Worker 线程非阻塞目录遍历、`.folio-meta/` 就地元数据与按需双尺寸（120/360px）磁盘缩略图缓存、轻量 `size+mtimeMs` 变更检测与增量同步、全局轻量索引首屏秒开、虚拟滚动项目列表与可折叠文件夹分组虚拟卡片网格，并已接入 DSH `ctx.llm` / `ctx.agentDefaultModel` 轻量采样提取、独立 `projects-ai` 后台批量队列、多选批量标签/同步与项目/文件双右键菜单。
- **DSH 交互桥接** `@folio/bridge-dsh-interactions-ui`（`ctx.folioInteractions`）：把 DSH 原生右键菜单、文件拖拽、下载/另存为桥接给各工作区，缺原生服务时自动降级。（[ADR-0008](docs/adr/0008-native-desktop-interactions-go-through-a-bridge-service.md)）
- **内部扩展登记**：`tldraw` 作为 `@folio/workspace-canvas-ui` 的内嵌引擎进入插件清单，在设置页与工作台插件分开展示。
- **Studio Admin 移植** `@folio/test-studio-admin-ui`：四套主题预设、三种侧栏形态与折叠模式、内容宽度与导航栏行为偏好、`⌘J` 命令搜索、指标卡与面积/折线图；上游 25+ 页面保留导航入口并渲染「排队移植」占位。
- **共享数据表原语**进入 `@folio/base-ui-kit`，供后台类界面复用（搜索 / 分面筛选 / 列显隐 / 排序 / 分页 / 行选择与批量删除）。

### 变更

- **套件的产品边界收紧**：六个 `test-*` 移出产品套件，单独成 `@folio/test-suite`；`@folio/workbench-suite` 只带基础能力、桥接与正式工作区。（[ADR-0004](docs/adr/0004-test-surfaces-ship-as-a-separate-suite.md)）
- **外壳与布局框架职责拆分**：外壳收成「一条顶部条 + 一整块内容区」，不再画左右栏与底栏；四区几何完全归 `@folio/base-frame-ui`。`WorkspaceUiContribution` 去掉 `HeaderSlot` / `LeftPanel` / `RightPanel` / `StatusSlot` / `hideStatusBar`，只留 `MainView`；几何持久化从百分比双套收敛为像素一套（`folio.frame.v1`），外壳持久化键升到 `folio.shell.overlay.v3`。（[ADR-0003](docs/adr/0003-shell-owns-window-and-workspace-frame-owns-app-regions.md)）
- **Windows 桌面版标题栏承载工作区切换**：`html[data-windows-titlebar]` 下不画外壳顶部条，把「工作台 ⇄ 返回 DSH」与工作区切换搬进 DSH 标题栏；左右面板开关改为外壳开放的 `registerCaptionAction` 注册点，由框架注册。
- **三类命名落地**：包名前缀与清单分类统一为 `base-* / workspace-* / feature-* / test-* / bridge-*`，对应 `libs/base-contract/src/manifest.ts` 的 `DshPluginCategory` 枚举。
- **系统能力集中到 Host 侧**：缩略图、按目标尺寸解码、区间流、驱动器枚举、文件对话框、资源管理器定位都由对应 Host 插件承担，界面只消费 URL 与结果。（[ADR-0006](docs/adr/0006-windows-system-capabilities-live-in-host-plugins.md)）

### 移除

- 外壳的三栏渲染代码、`react-resizable-panels` 依赖、顶部与标题条上的两个面板开关、`footer` 与 `StatusSlot`、`hideStatusBar`、底栏的「按 Esc 返回 DSH」提示行。

---

## 0.3.0 之前已存在、本轮未改动（版本仍是 `0.2.0-alpha.0`）

- **`@folio/base-contract`**：契约库，声明 `folioStorage` / `folioRuntime` / `folioUi` / `folioShell` / `folioFrame` / `folioInteractions` 六个 Cordis 服务、RPC hooks、动作与清单 schema。
- **`@folio/base-storage-host`**（`ctx.folioStorage`）：按插件隔离的 `plugins/<id>/{data,cache}`、带 Zod 校验的 JSON Store、`dsh-ctx-fs` 与本地原子写两条落盘缝。
- **`@folio/base-runtime-host`**（`ctx.folioRuntime`）：`/lf/*` RPC 与 SSE 网关、动作注册表（read / modify / delete 分级）、插件清单服务与 `createDefaultPluginManifest()`。
- **`@folio/base-settings-ui`**：DSH 设置里的「我的插件」分页。
- **`@folio/test-overview-host`**：独立 Host 插件的最小样板（私有存储 + 动作注册）。

这一轮改动了它们之外的包，因此版本号差异反映的是「这次没碰」，不是「需要先升级才能协同」。

---

## 基座能力（与 `0.2.0-alpha.0` 同时存在，随本轮一起演进到 `0.3.0-alpha.0`）

- `@folio/base-ui-kit`（`ctx.folioUi`）：Radix UI + `lucide-react` + `.lf-*` 样式、受管 Portal 与 Toast、`dsh.client.external` 单实例共享。
- `@folio/base-shell-ui`（`ctx.folioShell`）：工作台外壳、工作区栏、悬浮面板、标题栏动作注册点。
- `@folio/base-frame-ui`（`ctx.folioFrame`）：四区布局框架，自身不画界面、不注册工作区。
- 六个 `test-*` 验证界面与 `@folio/test-suite`。
- 构建链：`scripts/build.mjs`（扫描全部 `plugins/*` 独立构建 host / client 双产物）、`sync-ui-kit.mjs`、`add-ui.mjs`、`check-artifacts.mjs`、`lfdev.ps1`、`shot.mjs`。
- 治理约定：`GLOSSARY.md` 术语表、`docs/adr/` 决策记录、`docs/agents/` 协作约定。

---

## 版本对照（当前）

| 包 | 版本 |
|---|---|
| `localfolio-monorepo`（根）、`@folio/workbench-suite` | `0.3.0-alpha.10` |
| `@folio/base-storage-host`、`base-runtime-host`、`base-settings-ui`、`test-overview-host` | `0.2.0-alpha.0` |
| 其余包（含 `@folio/test-suite`） | `0.3.0-alpha.0` |
