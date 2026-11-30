# @folio/workspace-files-ui · 文件浏览器

文件浏览器工作区的**界面层**，形态 A：它把 `@folio/base-frame-ui` 的四区框架当作自己的 `MainView`，只注册一个应用并声明四个区域。布局、分隔条、折叠、宽度持久化、逐区 `Suspense` 与错误边界都归框架；磁盘相关的一切（列目录、驱动器容量、分类、系统缩略图、媒体流、收藏与标签落盘）全归 `@folio/workspace-files-host`（见 `plugins/workspace-files-host/docs/DETAIL.md`）。

```text
┌ Left ────────────┬ Main ──────────────────────────────┬ Right ───────────────┐
│ 收藏夹           │ 导航 · 面包屑 · 双栏开关           │ 预览 · 音视频 · 文本 │
│ 标签             │ 统一集合视图：筛选 · 类型 · 星级   │ 星级 · 标签 · 备注   │
│ 快捷文件夹       │ 分组 · 排序 · 网格/瀑布/等高/列表  │ 多选汇总 · 属性 · 操作 │
│ 驱动器容量条     │ 右键菜单 · 拖出 · Quick Look        │ 复制路径与定位       │
│ 文件树（懒加载） │ 一栏或双栏（独立历史） · 递归搜索  │ 折叠交给框架         │
├──────────────────┴────────────────────────────────────┴──────────────────────┤
│ Status：栏位 · 目录名 · 筛选计数 · 已选文件摘要                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

左栏图标轨折叠（`Ctrl+B`）与右栏折叠（`Ctrl+Alt+R`）由框架提供，插件不实现、也不拦截这两个键。

## 它做什么

本地文件与 Windows 系统缩略图的浏览界面，也是一个可实际管理文件的资源管理器：左侧收藏 / 标签 / 快捷文件夹 / 驱动器 / 文件树，中间一栏或两栏目录视图（支持多选、新建、重命名、复制 / 移动、删除到回收站、批量重命名、递归搜索），右侧单文件检查器或多选汇总，底部信息栏显示当前栏位置、计数与已选摘要。界面**不持有任何磁盘事实**——目录内容、驱动器容量、文件分类、缩略图、媒体流、收藏夹、标签、星级与备注、写操作与复制任务全部由 Host 计算或持久化，这里只负责调用与渲染。

## 四区声明

`createFilesApp()` 返回的 `FrameAppDefinition`：

| 区域 | 组件（`src/components/`） | 职责 |
|---|---|---|
| 左 `Left` | `FilesSidebar` | 五个可折叠分区：收藏夹分组、标签列表、快捷文件夹、驱动器容量条、懒加载文件树 |
| 中 `Main` | `FilesMain` | 一个或两个 `FilePane`、收藏夹/标签/快捷文件夹管理弹层 |
| 右 `Right` | `FilesInspector` | 单文件预览、快捷操作、星级/标签/备注、元数据与定位 |
| 底 `Status` | `FilesStatus` | 当前栏位、目录名、计数与截断标记、已选文件摘要 |
| `Provider` | `FilesProvider`（`src/context.tsx`） | 分片 Context（侧栏/树/标签/布局/选中/对话框/元数据），一次挂载；状态容器在 `src/state/files-state.ts`，导航、数据与订阅分别在 `src/hooks/` 下 |

其余字段要点：

```ts
id: 'files.browser', workspaceId: 'files', order: 1,
title: '文件浏览器', subtitle: '本地文件与缩略图',
rightTitle: '文件检查器', leftCollapse: 'icon',
defaultLayout: { leftWidth: 264, rightWidth: 320, leftCollapsed: false, rightCollapsed: false },
```

工作区贡献是 `id: 'files'`、`order: 2`、`MainView: ctx.folioFrame.WorkspaceHost`，所以框架的用户宽度设置会覆盖 `defaultLayout`，`rightTitle` 是右栏标题栏文案。

## 页面结构

`FilesMain` 只做两件事：铺 `FilePane`（双栏时中间一条 1px 分隔线）、挂三个管理弹层。真实结构在 `FilePane` 的两段里：

| 段 | 内容 |
|---|---|
| 导航行 | 后退 / 前进 / 上一级 / 刷新；面包屑、标签聚合头或路径输入框；左栏是双栏开关，右栏是「关闭右栏」 |
| 统一集合视图 | `@folio/base-collection-ui` 的 `CollectionBrowser`：文件名筛选框、类型筛选图标菜单、星级筛选图标菜单、隐藏文件图标开关、分组方式图标菜单、排序依据图标菜单 + 升降序图标、缩略图尺寸图标 + 滑杆、网格/瀑布/等高/列表四视图图标切换、折叠全部分组；主体是同一套虚拟化布局，卡片由本插件渲染 |

- **视图**：网格（等比缩略图格）、瀑布（按缩略图宽高比堆叠）、等高（同一行等高、按比例分宽）、列表（五列固定行 + 固定表头）。缩略图解码后把真实宽高比回报给共享缓存，瀑布/等高只重排一次。
- **分组**：不分组、按时间（今天 / 昨天 / 本周 / 本月 / 今年 / 更早）、按类型（文件夹 / 图片 / 视频 / 音频 / 文档 / 代码 / 压缩包 / 其他 的固定序）、按名称（`0-9` / `A`–`Z` / 中文与符号 / 其他）、按文件夹（当前目录文件一组 + 每个子目录一组，可直接「进入目录」）。分组桶与项目库共用 `base-collection-ui` 的 `grouping.ts`。点组标题可折叠，组标题右侧的数字带 `+` 表示该组被截断。
- **缩略图桶**：卡片尺寸默认 `176`，滑杆 `96–256`、步长 `16`；请求尺寸取 `round(cardSize × 1.25)` 吸附到 `96 / 160 / 256 / 512` 四档，且只对 `entry.thumbSupported` 为真的条目请求。
- **列表视图**：五列固定布局（名称 / 标记 / 类型 / 大小 / 修改时间），名称列带 `48px` 小缩略图，表头固定在滚动区上方。
- **排序**：按名称（自然序）、修改时间、大小、类型、星级；升降序独立切换。除「按类型分组」和按文件夹分组里的「当前目录文件」组外，文件夹始终排在文件前。

## 浏览到项目库项目（归档联动）

文件浏览器不知道「项目」是什么：合并清单、隐藏 `.zpaq` 产物、把归档条目解出来，全在 Host 侧（见 [files-host DETAIL](../../workspace-files-host/docs/DETAIL.md) §1.1）。界面只消费 `files.list` 回来的 `project` / `archiveOnly` 与条目上的 `projectId`、`projectRelPath`、`projectThumbKey`：

- **状态提示**：状态栏在目录属于项目时显示「项目内」，归档项目显示「归档项目」，只存在于清单里的目录显示「归档目录 · 只读」。
- **缩略图**：归档条目（`archiveOnly`）的缩略图直接请求 `/lf/projects/thumb?projectId&relPath&tk`，复用项目库已持久化的 360px 缓存；磁盘上的条目仍走 `/lf/files/thumb`。卡片与列表视图在条目旁显示「归档」小徽标。
- **双击 / 打开**：照常调 `files.preview` / `files.ops.open`，Host 在文件不存在时按项目解析器提取；返回 `extractedFromArchive: true` 时界面提示「已从归档提取并预览」，说明读到的是归档里的原文件。
- **拖出**：拖拽源就是把原文件交给宿主（`/lf/files/download`，归档条目由 Host 按项目解析器提取），所以归档条目的首次拖出不再依赖「先提取完再拖」。`files.project.materialize` 只在后台补跨工作区互拖用的磁盘路径（`setFallbackPayload`）。载荷没准备好时本次手势会被取消并提示「文件正在准备，请稍候再拖一次」，不会再退化成只有文件名的文本。
- **复制**：`复制` / `复制到…` 先用 `materialize` 把归档条目换成实体路径再进剪贴板 / 传输任务，粘贴与任务面板看到的都是普通文件。`剪切`、`移动`、`重命名`、`删除`、`创建副本`、`隐藏属性`、`属性` 对归档条目禁用（菜单项置灰，函数入口也会给出说明），因为源文件只在归档包里；要改请先在项目库还原。
- **只读目录**：进入 `archiveOnly` 目录时禁用新建与粘贴，避免在不存在的位置写盘。

## 主要交互

快捷键挂在 `FilePane` 的 `<section tabIndex={-1}>` 上，**必须先点进该栏**。焦点落在 `input / textarea / select / [contenteditable]` 里时，只有 `Ctrl+L` 与 `Ctrl+F` 仍然生效，导航类按键交给输入框自己处理。

| 键 | 作用 |
|---|---|
| `Ctrl+L` | 面包屑换成路径输入框（`Enter` 提交、`Esc` 放弃并还原、失焦只是退出输入） |
| `Ctrl+F` | 聚焦该栏的文件名筛选框 |
| `Alt+←` / `Alt+→` | 后退 / 前进（每栏独立历史，标签聚合视图也进历史） |
| `Alt+↑` | 上一级；在标签聚合 / 搜索视图里退回最近一个目录 |
| `Backspace` | 等价于「上一级」 |
| `Ctrl+A` | 全选当前可见条目 |
| `Ctrl+单击` / `Shift+单击` | 切换单项 / 按可见顺序范围选择 |
| `↑ ↓ ← →` / `Home` / `End` | 移动选中项，并把它滚进视口 |
| `Enter` | 打开选中项（目录进入、文件交给 Quick Look） |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | 复制 / 剪切 / 粘贴到当前目录 |
| `Ctrl+Shift+N` | 新建文件夹 |
| `F2` | 重命名单个选中项 |
| `Delete` / `Shift+Delete` | 移到回收站 / 永久删除（永久删除走两步确认） |
| `Ctrl+Enter` | 保存检查器备注（失焦同样会保存） |
| `Esc` | 取消当前选择 |

- **双击条目**：目录进入，其它文件一律交给系统 Quick Look 预览（图片看大图，PDF / 视频 / Office / 文本看内容）。界面不再自带查看器。
- **右键条目**：交给 `folioInteractions` 渲染桥接菜单，菜单内容由插件按条目动态解析：

| 菜单项 | 出现条件 | 行为 |
|---|---|---|
| 进入文件夹 | 目录 | 当前栏进入 |
| 用 Quick Look 预览 / 用默认程序打开 | 非目录 | `files.preview` / `files.ops.open` |
| 在另一栏中打开 | 单条 | 切双栏，把该目录（文件取其父目录）载入另一栏 |
| 收藏文件夹 / 取消收藏文件夹 | 目录 | `files.favorites.add` / `files.favorites.remove` |
| 复制 / 剪切 / 粘贴到此处 | 总是 | 写入界面剪贴板；粘贴目标是目录本身，文件则是其父目录 |
| 复制到… / 移动到… | 总是 | `files.ops.pickFolder` 选目标目录，再走 `files.ops.transfer` |
| 创建副本 | 总是 | `files.ops.duplicate` |
| 重命名… / 批量重命名… | 单条 / 多条 | 名称对话框 / 模板对话框 |
| 删除到回收站 / 永久删除… | 总是 | `files.ops.recycle` / `files.ops.deletePermanent`（后者两步确认） |
| 星级评分 ▸ 清除 / 1–5 星 | 总是（多选时批量应用） | `files.meta.set` |
| 标签 ▸ 逐个打勾切换 / 管理标签… | 总是（多选时批量应用） | `files.meta.set`（切换成员）或打开标签管理器 |
| 设置 / 取消系统隐藏属性 | 总是 | `files.ops.setHidden` |
| 复制图片 / 下载原文件 / 另存为… | 单条非目录 | 交给 `folioInteractions`，失败由菜单统一提示 |
| 复制完整路径 / 复制多条路径 | 总是不分单多 | 剪贴板（失败回退隐藏 `textarea`） |
| 在资源管理器中打开 / 属性… / 在终端中打开 | 单条 | `files.reveal` / 属性对话框 / `files.ops.openTerminal` |
| 打开系统右键菜单 | 单条或多条、Windows、非归档条目 | `files.shell.contextMenu` 弹出资源管理器同款原生菜单（打开方式 / 发送到 / 属性等由 Shell 自己执行）；多选要求同一文件夹，菜单标题会带「N 项」 |

空白处右键是独立的 `folio.files.pane` 菜单：新建文件夹 / 新建文件、粘贴、全选、取消选择、刷新、在此文件夹搜索、在终端中打开、显示 / 隐藏点文件、打开系统右键菜单（目录背景菜单）。标签聚合视图里写操作类菜单项禁用，避免在聚合结果上误建文件。

- **拖出**：非目录条目在 `pointerdown`（或悬停 80ms，≤32MB 才预热）预建拖拽会话（`url` = `/lf/files/download?…`、`paths` = 原路径、`sourceWorkspace: 'files'`），统一由 `useFolioFileDrag`（`@folio/base-ui-kit/client`）管理预热与释放；载荷就绪前起拖会被取消，拖完保留句柄给连拖，离开 5s / 拖完 3s 后释放。
- **Quick Look 预览**：`previewEntry` → `files.preview` → `ctx.folioNative.previewPath()`，预览窗口归 Quick Look 自己管理（方向键在同目录继续切换）；未安装 Quick Look 时 Host 返回 `not-installed`，界面用 toast 提示安装而不是悄悄退回旧查看器。
- **双栏**：只有两栏，没有同步滚动；活动栏用内描边高亮，`FilesStatus` 显示「左栏 / 右栏」标记。
- **侧栏折叠**：收藏夹 / 标签 / 快捷文件夹 / 驱动器 / 文件树各有独立标题行，整行点击折叠或展开，右侧保留该分区的操作按钮；状态写入 `localStorage['folio.files.sidebar.sections.v1']`，按分区 id 记住。收藏夹分组仍可单独折叠。
- **文件树**：点箭头懒加载一层（`files.tree`），点名字在当前活动栏导航；「在文件树中定位当前目录」用面包屑祖先链批量展开，只在当前栏是普通目录时可用。
- **快捷文件夹与固定**：`+` 把当前目录固定为快捷文件夹（`files.prefs.pin`），已固定项悬停出现取消固定。齿轮打开快捷文件夹管理器：新增（名称 + 路径 + 选择文件夹）、给系统项或固定项改名 / 换路径、移除任意一项（系统项只是隐藏，不删除磁盘目录）。文件夹在当前目录上的「星」是**收藏夹**，与快捷文件夹是两套数据。
- **网络驱动器**：驱动器分区标题右侧的 `Network` 按钮切换「隐藏 / 显示网络驱动器」（`files.prefs.networkDrives`），隐藏时在列表底部提示「已隐藏 N 个网络驱动器 · 显示」，文件树与另一栏的驱动器根也同步使用过滤后的列表。
- **三个管理弹层**：收藏夹管理器（分组新建/改名/配色/上下移、条目改名/换组/上下移/打开/移除、按名称与路径搜索、把当前目录以别名加入指定分组）；标签管理器（新建带颜色与描述、搜索、改名改色、删除、点标签跳到聚合视图）；快捷文件夹管理器（见上）。

## 文件操作与多选

- **选择模型**：每栏维护 `selectedPaths` 与 `selectionAnchor`；单击替换、`Ctrl/Cmd+单击` 切换、`Shift+单击` 按当前分组/排序后的可见顺序做范围选择。在文件视图空白处按住左键拖出选框（`use-pane-marquee.ts`）会按条目矩形命中选择，`Ctrl/Cmd+拖动` 是追加；单击空白处清空选择。检查器在多选时切换为汇总视图（数量、文件夹/文件数、合计字节、批量复制/剪切/副本/重命名/删除/复制路径），状态栏显示「已选 N 项 · X」。
- **空白处双击**：双击文件视图的空白区域（不含条目、分组头、按钮、输入框与滚动条）等价于「上一级」，与工具栏的上箭头一致；根目录下不做任何事。框选只在指针移动超过阈值后才捕获指针，普通单击 / 双击不会被改写成清空选择。
- **多选后的原生菜单**：条目菜单里的「打开系统右键菜单」会把整组选中路径交给 Shell 的多选 `IContextMenu`（同一父文件夹）；跨目录多选会给出「只支持同一文件夹内的多选」提示，而不是只显示其中一项的菜单。
- **写操作**全部走 Host 的 `files.ops.*`，界面只负责弹窗、错误提示与刷新：新建文件夹/文件、重命名、副本、回收站删除、永久删除、批量重命名、系统隐藏属性。名称校验、冲突、保护路径都在 Host，界面把错误原样显示在对话框内。
- **复制 / 剪切 / 粘贴**：剪贴板是界面内状态（`{ mode, paths, sourcePaneId }`），不写系统剪贴板。剪切项在列表里半透明；`Ctrl+V` / 空白处「粘贴」按当前栏目录执行。粘贴前先 `files.ops.planTransfer` 检查同名冲突，有冲突弹出「保留两者 / 跳过 / 覆盖」选择，再入队后台任务。
- **后台任务**：复制 / 移动用 `ctx.folioTasks`，每项一个子任务，支持暂停/继续/停止与按失败项重试；任务出现在任务监控面板的 `files` scope 下。界面用 toast 告知「已加入任务」，目录内容由 watcher 与 `files` 失效事件增量刷新。
- **对话框**（`FileOpsDialogs.tsx`）：名称输入（新建/重命名）、删除确认、冲突策略、批量重命名（实时预览前 6 项）、属性（文件夹用量与 SHA-256 按需计算）、递归搜索。
- **递归搜索**：工具栏放大镜或空白处菜单打开搜索框，结果以独立 `search` 栏模式展示，头部可「重新搜索 / 返回目录」；搜索范围是当前文件夹（搜索模式下是原根目录），受 Host 的结果数、扫描数与时间上限约束。
- **属性**：单条右键或检查器「属性…」打开；文件夹可点「计算大小」，文件可点「计算 SHA-256」，都不阻塞列表。

## 数据与状态

调用的 Host 动作（为什么调用，不复述 Host 的路由表）：

| 动作 | 界面侧用途 |
|---|---|
| `files.roots` | 首屏与固定/取消固定后的快捷文件夹、驱动器与容量 |
| `files.list` | 每栏导航；`includeSubdirChildren` 只在分组切到「父子文件夹」时为真 |
| `files.tree` | 文件树展开一层；`showHidden` 取**左栏**的设置 |
| `files.inspect` | 检查器选中项的详情（预览 URL、文本片段、图片尺寸、子项计数） |
| `files.favorites.*` | 侧栏收藏、目录星标、收藏夹管理器的全部写操作 |
| `files.meta.get` / `set` / `pruneMissing` | 星级、标签、备注；标签聚合视图的失效记录清理 |
| `files.tags.*` / `files.tags.files` | 标签管理器的增删改、聚合视图取文件与 `missingPaths` |
| `files.prefs.pin` / `unpin` | 快捷文件夹的固定与取消固定 |
| `files.prefs.quick.add` / `update` / `remove` | 快捷文件夹管理器的新增、改名 / 换路径、移除（系统项走隐藏） |
| `files.prefs.networkDrives` | 驱动器分区隐藏 / 显示网络驱动器 |
| `files.shell.contextMenu` | 右键菜单的「打开系统右键菜单」，参数携带物理屏幕坐标与是否目录背景 |
| `files.reveal` | 检查器与右键菜单的「在资源管理器中打开」 |
| `files.preview` | 双击文件与右键菜单的「用 Quick Look 预览」 |
| `files.ops.createFolder` / `createFile` / `rename` / `duplicate` | 写操作对话框 |
| `files.ops.recycle` / `deletePermanent` | 删除确认；永久删除用 `rpcCallWithConfirmation` 完成两步协议 |
| `files.ops.batchRename` | 批量重命名对话框 |
| `files.ops.planTransfer` / `transfer` / `pickFolder` | 粘贴、复制到…、移动到… |
| `files.ops.setHidden` | 右键「设置/取消系统隐藏属性」 |
| `files.ops.properties` / `hash` | 属性对话框 |
| `files.ops.open` / `openTerminal` | 右键与检查器的默认程序 / 终端 |
| `files.search` | 递归搜索栏模式 |

媒体与缩略图走三条只读路由（都带 `v=<mtime 取整>` 做缓存失效）：`/lf/files/thumb?size=<桶>`、`/lf/files/media`、`/lf/files/download`。

持久化有两个键：`localStorage['folio.files.ui.v1']` 存视图偏好，`localStorage['folio.files.sidebar.sections.v1']` 存侧栏各分区的折叠状态。

```ts
// folio.files.ui.v1
{ dualPane, viewMode, cardSize, groupBy, sortBy, sortDir, showHidden, leftPath, rightPath }
// folio.files.sidebar.sections.v1
{ favorites?, tags?, 'quick-folders'?, drives?, tree? }
```

- `viewMode` 为 `grid | waterfall | equal | list`；`groupBy` 为 `none | time | type | name | folder`。旧版本写入的 `gridSize` 会迁移为 `cardSize`，旧 `parent` 分组会迁移为 `folder`。
- 视图偏好取**当前聚焦栏**的值写回（两栏共用一份），左右路径各自保存；刷新后按 `leftPath` / `rightPath` 恢复，`dualPane` 为真时右栏同时载入。
- **不持久化**：`filterQuery`、`categoryFilter`、`minRating`、导航历史与游标、选中项、文件树展开状态、界面剪贴板与所有操作对话框。刷新即回到默认筛选与空选中。

组件内状态：`panes`（每栏的目录、条目、历史、视图偏好、加载/错误、选中集合与锚点）、`activePaneId` 与 `selectedEntry`（选中项跨栏共享）、`treeChildren` / `treeExpanded` / `treeLoading`、三个管理弹层、`useFilesOps` 里的剪贴板与操作对话框（名称/删除/冲突/批量重命名/属性/搜索）。导航用每栏一个 `AbortController` 取消上一请求；标签/星级/备注写库是「先本地乐观更新，成功后用 Host 返回的 `tagCounts` 校正，失败再 `files.meta.get` 回灌」；写操作成功后统一刷新当前打开的栏，并靠 watcher / `files` 失效事件增量补丁。

## 与 Host 的分工

- 界面负责：四区内容、两栏与全部视图状态、面包屑/路径输入、筛选/分组/排序/四视图、检查器、右键菜单内容解析、拖拽会话、两个管理弹层。
- Host 负责：列目录与截断、驱动器容量、分类与 MIME、Windows 系统缩略图、媒体流/下载、收藏与标签与元数据持久化、资源管理器定位、Quick Look 唤起。**缩略图生成与缓存都在 Windows Shell 里**，界面不缓存也不生成。
- 单目录上限、`childGroups` 的 40×100 截断、缩略图 204 语义等细节见 Host 文档；界面侧只要记住「条目可能被截断」并显示 `已截断`。

## 限制与边界

- **没有标签页**：每栏只有一条位置，另开目录只能靠双栏或新开工作区；没有「标签页恢复」。
- **没有撤销**：写操作执行后只能靠系统回收站或重新操作；永久删除不可撤销。
- **没有应用内拖放**：拖拽用于把文件拖出到系统（Electron 原生拖拽会接管指针事件），栏内移动请用剪切/粘贴或「移动到…」。
- **没有压缩 / 解压、批量导出**：这些属于独立 `feature-*` 能力，不塞进本界面插件。
- **名称与路径由 Host 决定**：界面不做最终校验；`Ctrl+L` 手输的路径原样交给 `files.list`，相对路径会相对 Host 进程的工作目录解析。
- 大目录是「截断 + 提示」，不是分页；只能靠筛选或退出该目录。面包屑超过 5 段时折叠成「首段 + … + 末 4 段」，中间层只能靠 `Ctrl+L` 手输。
- 缩略图仅 Windows 可用：Host 返回 `204` 或加载失败时回退到类型图标 + 扩展名徽标；界面不请求 `fallback=icon`，音频、代码、压缩包即使系统有图标也不会拿到缩略图。
- 剪贴板写失败（无 `navigator.clipboard` 且 `execCommand` 不可用）只弹提示，没有别的回退。
- 标签聚合视图里的失效记录只能整体清理（`files.meta.pruneMissing`），没有逐条重选路径的能力。
- 文件树与活动栏的隐藏文件开关不一致：树的 `showHidden` 永远取左栏，两栏设置不同时树跟随左栏。
- 复制 / 移动的暂停在目录项边界生效；单个超大文件正在复制时要等它结束。跨卷移动会退化为复制 + 删源，耗时更长。
- 文件编辑与其它扩展能力将作为独立的 `feature-*` 功能插件挂载到本工作区，不塞进这个界面插件。
- **归档联动依赖两个条件**：装了项目库后端（`folioProjectsHost`）且项目已归档。没装项目库时浏览行为与旧版一致；项目未归档时磁盘就是全部真相，不会出现虚拟条目。归档条目的提取由 `feature-archive-host` 负责——没装归档插件时缩略图与目录仍可见，但打开 / 拖出会报「解析不出实体文件」。
- 标签聚合视图、递归搜索与侧栏文件树只看磁盘，不包含只在归档里的虚拟条目；要浏览它们请按目录进入项目。

## 验证

```powershell
pnpm run typecheck
pnpm run build
pnpm run verify
```

`src/__tests__/files-ui.test.tsx` 覆盖四块：`format.ts` 的格式化/筛选/排序/五种分组与按文件夹分组；四区渲染（侧栏根目录、树展开、双栏、筛选/分组/排序控件、网格→瀑布→等高→列表四视图切换、卡片尺寸几何、检查器的复制路径/定位/星级/标签/备注）；收藏夹分组与标签管理器、标签聚合视图；桥接右键菜单动作与非目录条目的原生拖拽会话。

`src/__tests__/file-ops-ui.test.tsx` 覆盖新增的文件管理能力：多选与全选、批量删除确认、F2 重命名、`Ctrl+Shift+N` 新建文件夹、批量重命名模板、递归搜索栏模式、属性/文件夹用量、右键菜单的复制/剪切/删除/重命名/属性/终端与空白处菜单、系统右键菜单入口、粘贴计划。

`src/__tests__/files-browse-ux.test.tsx` 覆盖本轮浏览交互：五个侧栏分区的折叠与 `localStorage` 记忆、快捷文件夹管理器的新增/改名换路径/移除、隐藏与恢复网络驱动器、双击空白处回到上一级、空白处拖框多选。
