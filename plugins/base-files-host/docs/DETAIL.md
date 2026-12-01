# @folio/base-files-host · 文件能力后端

LocalFolio 的**通用文件能力** Host 插件。它**不画任何界面**，也不注册任何工作区：`@folio/base-files-ui` 负责界面，两个工作区（文件浏览器、进行中项目）都用同一份 `files.*` 动作与三条只读路由。本插件负责所有要接触磁盘和 Windows Shell 的部分——列目录、驱动器容量、文件分类与详情、系统缩略图、媒体流、**新建 / 重命名 / 复制 / 移动 / 删除 / 批量重命名 / 搜索 / 属性**、标签 / 收藏持久化、资源管理器定位。

> 本包原名 `@folio/workspace-files-host`（「文件浏览器后端」）。改名是因为它的能力被两个工作区共用，不再是某一个工作区的专属后端。**存储命名空间随之变为 `base-files-host`，没有做数据迁移**：开发机上的旧目录 `%LOCALAPPDATA%\LocalFolio\plugins\workspace-files-host\` 会变成孤儿目录，插件不再读取它；需要保留收藏夹 / 标签的话请手工迁移 `preferences.json` / `favorites.json` / `metadata.json`。


## 1. 它做什么

| 能力 | 落在哪个文件 | 对外形态 |
|---|---|---|
| 列目录、懒加载子目录、文件树 | `fs-ops.ts` | `files.list` / `files.tree` |
| 文件详情、图片尺寸、文本片段、预览 URL | `fs-ops.ts` + `classify.ts` | `files.inspect` |
| 项目目录合并清单、归档条目识别 | `project-browse.ts` | 供 `files.list` / `files.inspect` 使用 |
| 归档条目提取成可复制实体 | `project-browse.ts` + `host.ts` | `files.project.materialize` |
| 驱动器枚举与容量、标准快捷文件夹、用户快捷文件夹覆盖 / 隐藏、网络驱动器过滤 | `drives.ts` | `files.roots` / `files.prefs.quick.*` / `files.prefs.networkDrives` |
| Windows 资源管理器同款原生右键菜单 | `host.ts` + `ctx.folioNative` | `files.shell.contextMenu` |
| 文件夹收藏夹与分组 | `favorites.ts` | `files.favorites.*` |
| 文件星级 / 标签 / 备注索引 | `metadata.ts` | `files.meta.*` / `files.tags.*` |
| Windows 系统缩略图（`IShellItemImageFactory`） | `win-thumb.ts` | `GET /lf/files/thumb` |
| 媒体流（Range）与整文件下载 | `media-route.ts` | `GET /lf/files/media`、`/lf/files/download` |
| 在系统资源管理器中定位 | `fs-ops.ts` | `files.reveal` |
| 新建、重命名、副本、回收站、批量重命名、隐藏属性 | `file-ops.ts` + `names.ts` | `files.ops.*` |
| 复制 / 移动任务、冲突策略、失败重试 | `transfer.ts` + `copy.ts` + `actions-transfer.ts` | `files.ops.planTransfer` / `files.ops.transfer` |
| 目录内递归搜索 | `search.ts` | `files.search` |
| 属性、文件夹用量、SHA-256 | `file-ops.ts` | `files.ops.properties` / `files.ops.hash` |
| 用默认程序打开、在目标目录开终端、选择文件夹 | `file-ops.ts` | `files.ops.open` / `files.ops.openTerminal` / `files.ops.pickFolder` |

Host **不写文件内容**：新建空文件、复制、移动、重命名、删除都只做文件系统操作，不解析或改写文件内容；缩略图与图标缓存全部交给 Windows Shell 自己维护。

### 1.1 与项目库联动（可选依赖）

运行期通过 `ctx.get('folioProjectsHost')` 取项目库后端，**没装项目库时整段逻辑静默降级为纯文件系统浏览**，与旧行为完全一致。接入后的规则（`project-browse.ts`）：

- **合并清单**：当前目录落在已登记项目里时，`files.list` 把磁盘条目与项目清单同一层合并。磁盘上真实存在的条目永远优先，只补 `projectId` / `projectRelPath` / `projectThumbKey` 标记；只有清单里 `archiveOnly`（磁盘没有实体、归档包里才有）的条目才会被虚拟出来。
- **隐藏实现产物**：归档项目的根目录不再显示 `<项目>.zpaq` 卷、`_backup.txt`、`.tmp/.spaz` 等 zpaq 产物，和项目库的可见内容保持一致。
- **虚拟目录**：源文件已被回收 / 删除的项目，子目录可能只剩在清单里。这种目录照样能进入（`files.list` 在 `stat` 失败但清单有内容时不报错），并标记 `archiveOnly`；`files.list` 结果的 `project` / `archiveOnly` 让界面显示「项目内 / 归档目录 · 只读」。
- **动作回落**：`files.preview`、`files.ops.open`、`files.reveal` 在路径不存在时按项目相对路径交给 `resolveProjectFile`（预览/打开会触发 zpaq 单文件提取）；`/lf/files/media`、`/lf/files/download` 路由同样在文件缺失时回落，因此检查器预览、下载、另存为对归档条目也能用。缩略图由界面直接走项目库的 `/lf/projects/thumb`（项目侧有持久化缓存），不重复生成。
- **复制 / 拖出的实体化**：`files.project.materialize` 把一批条目转成真实路径——磁盘条目原样返回，归档条目提取到 `feature-archive-host` 的提取缓存。界面在拖拽按下与复制/「复制到…」前调用它，后续的剪贴板与传输链路处理的是普通文件。提取缓存的生命周期、LRU 与清理都归 `feature-archive-host`，本插件不复制也不删除它们。

## 2. 注册

```ts
export const inject = ['folioRuntime', 'folioStorage', 'folioThumbs', 'folioNative', 'folioFs'] as const

export function apply(ctx: Context): void {
  ctx.effect(
    () =>
      registerWorkspaceFilesHost({
        runtime: ctx.folioRuntime,
        storage: ctx.folioStorage,
        fs: ctx.folioFs,
        thumbs: ctx.folioThumbs,
        native: ctx.folioNative,
        // 任务服务按可选消费：没装 base-tasks-host 时复制 / 移动返回 503。
        tasks: ctx.get('folioTasks'),
      }),
    'workspace-files-host: actions + thumb/media routes',
  )
}
```

`registerWorkspaceFilesHost({ runtime, storage, thumbProvider? })` 返回总 disposer：按注册逆序注销动作、三条 GET 路由与复制任务的重试处理器，并在自己创建了缩略图提供者时一并 `dispose()`。`thumbProvider` 可注入（测试用的桩实现），传入后调用方持有其生命周期。`tasks` 与 `native` 可缺省：缺省时 `files.ops.transfer` 返回 503，隐藏属性 / 回收站 / 默认程序打开等依赖原生服务的动作返回不可用错误，其余读写动作照常注册。

## 3. 动作与路由

动作一律以 `POST /lf/rpc/<actionId>` 调用（`/lf` 为 `folioRuntime.routePrefix` 默认值）；路由以 `GET` 注册，`HEAD` 请求由运行时回落到同名 `GET`。

| 方法 | 路径 | 用途 | 分级 |
|---|---|---|---|
| POST | `/lf/rpc/files.roots` | 快捷文件夹 + 驱动器 + `homePath` / `platform` / `pinnedFolders` / `hideNetworkDrives` / `hiddenNetworkDriveCount` | read |
| POST | `/lf/rpc/files.list` | 列目录（`path?`、`showHidden?`、`includeSubdirChildren?`；项目目录会并入清单条目） | read |
| POST | `/lf/rpc/files.tree` | 单层子目录树（`path` 必填，含 `hasSubdirs`） | read |
| POST | `/lf/rpc/files.inspect` | 文件 / 目录详情、图片尺寸、文本片段、`mediaUrl` / `thumbUrl`；归档条目先提取再读 | read |
| POST | `/lf/rpc/files.project.materialize` | 把归档内条目提取成实体路径（`paths`，最多 200） | read |
| POST | `/lf/rpc/files.reveal` | 在资源管理器中打开或选中 | read |
| POST | `/lf/rpc/files.prefs.pin` | 固定快捷文件夹 | modify |
| POST | `/lf/rpc/files.prefs.unpin` | 取消固定快捷文件夹 | modify |
| POST | `/lf/rpc/files.prefs.quick.add` | 新增自定义快捷文件夹（`path`、`name?`；路径必须是可访问目录，重复 409） | modify |
| POST | `/lf/rpc/files.prefs.quick.update` | 改快捷文件夹的名称 / 路径（系统项存覆盖、固定项改写 `pinnedFolders`、自定义项改写条目） | modify |
| POST | `/lf/rpc/files.prefs.quick.remove` | 移除快捷文件夹（系统项记为隐藏，不删磁盘目录） | delete |
| POST | `/lf/rpc/files.prefs.networkDrives` | 隐藏 / 显示网络驱动器（`hidden`） | modify |
| POST | `/lf/rpc/files.shell.contextMenu` | 弹出 Windows 原生 Shell 右键菜单（`path`、`x?` / `y?` 物理屏幕坐标、`background?`） | read |
| POST | `/lf/rpc/files.favorites.get` | 读取收藏夹与分组 | read |
| POST | `/lf/rpc/files.favorites.add` | 加入收藏（`path`、`name?`、`groupId?`） | modify |
| POST | `/lf/rpc/files.favorites.update` | 改名 / 移动分组 / 排序 | modify |
| POST | `/lf/rpc/files.favorites.remove` | 按 `id` 或 `path` 移除 | delete |
| POST | `/lf/rpc/files.favorites.group.create` | 新建分组（`name`、`color?`） | modify |
| POST | `/lf/rpc/files.favorites.group.update` | 分组改名 / 改色 / 排序 | modify |
| POST | `/lf/rpc/files.favorites.group.delete` | 删分组（`mode`: `move-to-default` \| `delete-items`） | delete |
| POST | `/lf/rpc/files.meta.get` | 标签、文件记录与 `tagCounts` 快照 | read |
| POST | `/lf/rpc/files.meta.set` | 设置 `rating` / `tagIds` / `note` | modify |
| POST | `/lf/rpc/files.meta.pruneMissing` | 批量清理失效记录（`paths`） | delete |
| POST | `/lf/rpc/files.tags.create` | 新建标签（重名 409） | modify |
| POST | `/lf/rpc/files.tags.update` | 改标签名 / 色 / 描述 | modify |
| POST | `/lf/rpc/files.tags.delete` | 删标签并级联清理记录 | delete |
| POST | `/lf/rpc/files.tags.files` | 聚合标签下的现存文件与 `missingPaths` | read |
| GET | `/lf/files/thumb?path=&size=&fallback=` | Windows 系统缩略图（PNG 或 204 / 304） | read |
| GET | `/lf/files/media?path=` | 图片 / 音视频流，支持 `Range` | read |
| GET | `/lf/files/download?path=` | 整文件下载（附件头） | read |
| POST | `/lf/rpc/files.ops.createFolder` | 新建文件夹（`dirPath`、`name`） | modify |
| POST | `/lf/rpc/files.ops.createFile` | 新建空文件（`dirPath`、`name`、`content?`） | modify |
| POST | `/lf/rpc/files.ops.rename` | 重命名（`path`、`newName`） | modify |
| POST | `/lf/rpc/files.ops.duplicate` | 原地创建副本（`paths`） | modify |
| POST | `/lf/rpc/files.ops.recycle` | 移到系统回收站（`paths`） | delete |
| POST | `/lf/rpc/files.ops.deletePermanent` | 永久删除（`paths`，`risk: critical`） | delete |
| POST | `/lf/rpc/files.ops.setHidden` | 设置 / 取消 Windows 隐藏属性（`paths`、`hidden`） | modify |
| POST | `/lf/rpc/files.ops.batchRename` | 按模板批量重命名（`paths`、`pattern`、`startIndex?`） | modify |
| POST | `/lf/rpc/files.ops.properties` | 属性与文件夹用量（`path`、`includeFolderStats?`） | read |
| POST | `/lf/rpc/files.ops.hash` | SHA-256 / MD5（`path`、`algorithm?`） | read |
| POST | `/lf/rpc/files.ops.open` | 用系统默认程序打开（`path`） | read |
| POST | `/lf/rpc/files.ops.openTerminal` | 在目标目录打开终端（`path`） | read |
| POST | `/lf/rpc/files.ops.pickFolder` | 调用系统文件夹选择器（`title?`、`initialDir?`） | read |
| POST | `/lf/rpc/files.ops.planTransfer` | 规划复制 / 移动、检测同名冲突（`sources`、`destDir`、`mode`） | read |
| POST | `/lf/rpc/files.ops.transfer` | 入队复制 / 移动任务（`sources`、`destDir`、`mode`、`conflict`） | modify |
| POST | `/lf/rpc/files.search` | 目录内递归搜索（`rootPath`、`query`、`showHidden?`、上限参数） | read |

写操作后统一 `runtime.events.emitInvalidate(...)`；目录 / 文件类写操作带路径或 id，偏好类（快捷文件夹增删改、网络驱动器开关）只发 `scope: 'files'`，界面据此重取 `files.roots`。失效作用域取动作 id 第一个点之前的部分（`files`），因此界面侧的 `files.*` 查询会自动重取。复制 / 移动任务逐项 `emitInvalidate` 目标目录与（移动时）源目录，同时通过 `ctx.folioTasks` 的 SSE 进度通知任务监控面板。

### 3.1 Windows 原生右键菜单（`files.shell.contextMenu`）

`path` / `paths` 必须是磁盘上真实存在的文件或目录；归档条目会先经项目库解析器提取，再对实体路径弹菜单。多选时 `paths` 是整组路径，全部位于同一父目录才会交给 Shell 的多选 `GetUIObjectOf`；跨目录无法合并，直接返回 `mixed_parents` 的可读错误。`x` / `y` 是界面按 `window.screenX + clientX` 与 `devicePixelRatio` 换算出的**物理屏幕坐标**，缺省时由原生层取当前光标位置；`background: true` 且只选一个目录时打开目录背景菜单，否则打开条目菜单。

动作本身只负责校验与转发给 `ctx.folioNative.showShellContextMenu()`：菜单由 Shell 的 `IContextMenu` 自己渲染与执行（打开方式、发送到、属性、复制为路径等），Host 不参与具体命令，也不等待用户选择。原生服务缺省或非 Windows 时返回 503 / 不可用，界面保留自己的桥接菜单。

## 4. 列目录、树与详情

`files.list` 未给 `path` 时用 `os.homedir()`。入口先 `stat` 判目录，再 `readdir(withFileTypes)`，随后按 **32 个一批**（`STAT_BATCH_SIZE`）并发 `lstat` 组装条目：

- 隐藏判定只看文件名是否以 `.` 开头（`isHiddenName`），`showHidden=false` 时在 `readdir` 之后过滤。
- 符号链接先 `lstat` 再 `stat`：能解析就采用目标的 `isDir` / `size` / `mtime`，断链则保留链接自身信息。
- 目录 `size` 归零；`mtimeMs` 用 `mtime`，`ctimeMs` 取 `birthtimeMs || ctimeMs`。
- 单目录上限 `MAX_DIR_ENTRIES = 5000`，超出时截断并置 `truncated: true`，`totalEntries` 仍是过滤后的真实数量。
- `includeSubdirChildren` 时按名称自然序取前 `MAX_SUBDIR_GROUPS = 40` 个子目录，每个最多 `MAX_SUBDIR_CHILDREN = 100` 条子项装进 `childGroups`，供界面「父子文件夹」分组直接用。
- 返回值还带 `parentPath`（到盘根为 `null`）与 `breadcrumbs`（盘根显示为 `C:`）。

`files.tree` 只返回子目录节点，`hasSubdirs` 由 `opendir` 提前探测（命中首个可见子目录即返回），界面据此决定是否显示展开箭头，避免一次拉全树。

`files.inspect` 在条目基础上补：`realpath` 解析结果、`W_OK` 探测出的 `readonly`、目录的子项 / 子目录 / 文件计数（扫描上限 `INSPECT_DIR_SCAN_CAP = 10000`）、图片像素尺寸、前 `TEXT_PREVIEW_BYTES = 8192` 字节文本片段（含 `\0` 即判定为二进制而放弃），并生成带版本号的预览 URL：

```
/lf/files/media?path=<encoded>&v=<mtime 取整>
/lf/files/thumb?path=<encoded>&size=512&v=<mtime 取整>
```

## 5. 文件分类规则（`classify.ts`）

分类与能力判定全部来自 `@folio/base-contract` 的媒体格式注册表（`MEDIA_FORMATS` + 能力表），本插件不再维护自己的扩展名清单：

- `EXT_MAP` 由注册表派生。文件浏览器不承认 `design` 这一档，派生时按历史行为降级：`.psd` → `image`，其余设计工程 → `other`。
- `thumbSupported` = `hasThumbGenerator(ext)`：注册表有没有给这个格式声明生成器（专项或 Shell 兜底）。这是「值不值得发一次请求」，不是「这台机器能不能出图」。
- `isTextPreviewable` = `isTextPreviewableExtension(ext)`；`isStreamableMediaExt` = `isStreamableMediaExtension(ext)`。
- 目录恒为 `folder` + `inode/directory`；表外扩展名为 `other` + `application/octet-stream`。

当前生效的分类（`design` 已按上述规则降级，故不出现）：

| 类别 | 扩展名 |
|---|---|
| `image` | `.png .jpg .jpeg .jfif .webp .gif .bmp .ico .avif .svg .tif .tiff .heic .heif .psd` |
| `video` | `.mp4 .m4v .webm .mov .mkv .avi .wmv .flv` |
| `audio` | `.mp3 .wav .ogg .flac .m4a .aac .wma` |
| `document` | `.pdf .doc .docx .xls .xlsx .ppt .pptx .txt .md .mdx .rtf .csv .log` |
| `code` | `.ts .tsx .js .jsx .mjs .cjs .json .jsonc .yaml .yml .toml .xml .html .htm .css .scss .py .rs .go .java .c .cpp .h .cs .sh .ps1 .sql .ini .env` |
| `archive` | `.zip .rar .7z .tar .gz .bz2 .xz .zpaq` |

`thumbSupported` 与 `image` 不再相等：注册表里声明了任意生成器的格式都算（含 `.cdr .ai .eps .blend .c4d .max .indd` 等设计/DCC 工程与 3D 模型），`.mp3` 这类没有生成器的音频、代码与压缩包仍返回 `false`。

**能不能真出图不在这里裁决。** `/lf/files/thumb` 在生成之前会问一次 `ctx.folioNative.probeThumbProvider(ext)`：Windows 注册表里 `.ext\ShellEx\{8895b1c6-…}`、默认 ProgID、`SystemFileAssociations\.ext` 三处都没有 `IThumbnailProvider` 时直接返回 204（`private, max-age=600`），既省掉一次必然失败的 COM 调用，也不往缩略图索引里写无意义的 `MISSING`；判为 `registered` 或 `unknown` 时才真正生成。探测结论按扩展名缓存 10 分钟，装/卸软件后由 `invalidateThumbProviderProbes()` 失效。注册表已声明专项生成器的格式（SVG / PSD / WIC 图片）不受探测影响。

三处消费者（文件系统 `base-fs-host`、文件浏览器本插件、项目库 `workspace-projects-host`）与注册表的一致性由 `src/__tests__/classify-consistency.test.ts` 钉住：同一扩展名在三个入口的分类、MIME 与能力判定必须相同。

- 路径规范化 `normalizeBrowsePath`：`C:` → `C:\`，盘符统一大写，其余走 `path.resolve`。

图片尺寸靠读文件头 64 KB 解析，支持 PNG（IHDR）、JPEG（SOFn）、GIF87a/89a、WebP（VP8 / VP8L / VP8X）、BMP 与 SVG（`width`/`height` 或 `viewBox`），其余格式返回 `null`。

## 6. 驱动器与快捷文件夹（`drives.ts`）

Windows 下并发探测 A–Z 全部盘符，用 `fsp.statfs` 的 `bsize × blocks` / `bsize × bavail` 算总容量与可用容量；卷标来自一次 PowerShell `Get-CimInstance Win32_LogicalDisk`（`-NoProfile -NonInteractive`，2.5 s 超时），结果按 `DeviceID` 缓存 **30 秒**，超时或失败就只用盘符命名。`DriveType` 2 映射 `removable`、4 映射 `network`、其余 `fixed`。非 Windows 平台固定给 `/`（`kind: 'root'`）再加 `/Volumes`（macOS）或 `/mnt`（Linux）下的挂载目录。

标准快捷文件夹按 `home` / `desktop` / `documents` / `downloads` / `pictures` / `videos` / `music` 逐项 `stat` 探测，只保留真实存在的；随后追加 `preferences.json` 里的 `pinnedFolders`（去重、不可访问则跳过），`id` 形如 `pin:<绝对路径>`、`kind: 'pinned'`。

用户管理叠加在合并结果之上（`applyQuickFolderPreferences`）：

- `quickFolderOverrides[id]` 给系统项 / 固定项覆盖 `name` 与 `path`；`hiddenQuickFolders` 隐藏系统项（只影响侧栏，不删目录）；`customQuickFolders` 追加用户新增项（`id: custom:<uuid>`，`kind: 'pinned'`）。
- 合并顺序是系统项 → 固定项 → 自定义项，路径按小写去重；`files.prefs.quick.*` 负责增删改，`files.prefs.networkDrives` 只控制 `files.roots` 是否返回 `kind: 'network'` 的驱动器，同时回传被隐藏数量。

## 7. Windows 系统缩略图（`win-thumb.ts` + `@folio/base-native-host`）

`win-thumb.ts` 只是薄封装：真正的长驻 PowerShell 工作进程池在 `@folio/base-native-host`（`win-media-pool.ts`），`powershell.exe -NoProfile -NonInteractive -STA -EncodedCommand <base64(UTF-16LE 脚本)>`，脚本内 `Add-Type` 现场编译 C#，通过 COM 接口 `IShellItemImageFactory`（`{bcc18b79-ba16-442f-80c4-8a59c30c463b}`）的 `GetImage(SIZE, flags, out HBITMAP)` 拿系统缩略图：

```
请求行(JSON) → stdin → GetImage → GDI GetDIBits → System.Drawing.Bitmap → PNG → base64 → stdout
```

- flags：`SIIGBF_BIGGERSIZEOK (0x1)`，默认再并上 `SIIGBF_THUMBNAILONLY (0x8)`；只有请求带 `fallback=icon` 时才放开图标回退。
- 池容量 `MAX_WORKERS = 4`，单请求超时 `REQUEST_TIMEOUT_MS = 10000`（超时即销毁该 worker），空闲 `IDLE_SHUTDOWN_MS = 60000` 自动回收。
- 尺寸在 provider 内夹到 `32–512`；路由再吸附到 `96 / 160 / 256 / 512` 四档桶，保证缓存命中。
- 非 Windows 平台换成 no-op provider，`getThumbnail` 恒返回 `null`。
- 没有任何磁盘缓存：命中与失效都交给 Windows 的缩略图 / 图标缓存。

**处理器存在性探测**：`@folio/base-native-host` 的 `win-thumb-probe.ts` 用一次 PowerShell 调用（扩展名经环境变量批量传入）查 `.ext\ShellEx\{8895b1c6-…}`、默认 ProgID 的 `ShellEx`、`SystemFileAssociations\.ext\ShellEx` 三处，全部走 .NET `Registry.ClassesRoot`（含每用户注册），不解析 `reg.exe` 的本地化输出。结论按扩展名缓存 10 分钟、同一 tick 的多个扩展名合并成一次进程调用。路由据此在「系统明确没有处理器」时提前 204，而不是先跑一次必然失败的 COM。

路由语义：`ETag` 为 `W/"thumb-<size>-<mtime>-<bucket>-<0|1>"`，带 `If-None-Match` 命中返回 `304`；系统不给图（如 `.md`，或探测判定 `absent` 的设计工程格式）返回 `204 No Content`（前者 `private, max-age=60`，后者 `private, max-age=600`）；成功返回 `image/png` + `private, max-age=300`。

## 8. 媒体流与下载（`media-route.ts`）

`/lf/files/media` 只服务 `STREAMABLE_MEDIA_EXTS` 内的普通文件（否则 `415`），图片超过 `50 MB` 直接 `413`：

- `Accept-Ranges: bytes`，单段 `Range: bytes=start-end`（也支持开区间）返回 `206` + `Content-Range: bytes s-e/total`；格式非法或越界返回 `416` + `Content-Range: bytes */total`。
- 无 `Range` 返回 `200` 全量流（`fs.createReadStream` 转 Web `ReadableStream`，不整块读进内存）。
- `HEAD` 只回头部。`ETag` 为 `"media-<size>-<mtime>"`，`Cache-Control: private, max-age=300`。
- `.svg` 额外加 `Content-Security-Policy: sandbox`，所有响应带 `X-Content-Type-Options: nosniff`。

`/lf/files/download` 面向任意类型普通文件，上限 `100 MB`，`Content-Disposition: attachment; filename*=UTF-8''<encoded>`，`Cache-Control: private, no-store`，`.svg/.html/.htm` 同样加 `sandbox` CSP。

## 9. 文件写操作与命名规则

- **命名校验**（`names.ts`）：拒绝空名、`< > : " / \ | ? *`、控制字符、`.` / `..`、Windows 保留名（CON / PRN / AUX / NUL / COM1-9 / LPT1-9）、结尾空格或句点，长度上限 255。新建与重命名都先过这一关。
- **冲突处理**：新建遇到同名返回 `name_exists`；重命名不覆盖目标；副本名按 `名称 - 副本.ext`、`名称 - 副本 (2).ext` 递增；批量重命名模板生成重复名时整体失败并返回 `name_conflict`。
- **批量重命名模板**：`{name}` 原主名、`{ext}` 扩展名（不含点）、`{n}` / `{nn}` / `{nnn}` 序号、`{date}` `yyyyMMdd`、`{parent}` 上级目录名。执行分两阶段：先全部改成临时名，再落到目标名，因此 `A→B`、`B→A` 这类交换不会互相覆盖；失败时尽力回滚。
- **保护路径**：重命名、删除、移动前拒绝盘根、用户主目录本身、`C:\Users`、`SystemRoot`、`Program Files`、`Program Files (x86)`、`ProgramData`，返回 `protected_path`（403）。复制 / 移动文件夹到自身或子目录返回 `invalid_target`。
- **删除**：默认走 `ctx.folioNative.recyclePaths()`（Windows 为 `Microsoft.VisualBasic.FileIO.FileSystem` + `RecycleOption.SendToRecycleBin`）；原生服务缺席时退化为直接删除。`files.ops.deletePermanent` 标记 `risk: critical`，界面必须走两步确认协议。
- **隐藏属性**：调用 `ctx.folioNative.setHiddenAttribute()`。它只改 Windows 文件属性，工作台目录列表仍按「文件名以 `.` 开头」判断点文件，两者刻意不混用。
- **打开**：`files.ops.open` 走 `ctx.folioNative.openPath()`；`files.ops.openTerminal` 在 Windows 启动脱离的 `powershell.exe -NoExit -Command Set-Location`，macOS 用 `open -a Terminal`，其余平台用 `$TERMINAL` / `x-terminal-emulator`。

## 10. 复制 / 移动任务（`transfer.ts` + `copy.ts`）

- **规划**（`files.ops.planTransfer`）：校验目标目录、源存在性、自身嵌套，按名称算出目标路径与冲突，并递归测量字节 / 文件 / 目录数。测量有 20,000 项与 2.5 秒上限，超出时 `complete: false`，任务进度改用不确定总量。
- **任务**（`files.ops.transfer`）：`ctx.folioTasks.enqueue({ scope: 'files', queue: 'files-ops', concurrency: 1, pausable: true, cancellable: true })`，每项一个 `TaskItem`，重试处理器 `kind: 'files-transfer'` 可只重试失败项。任务参数与 `sources` 一起存进 `retry.params`，重启后仍可继续。
- **复制引擎**：自己递归遍历，不跟随符号链接（优先重建链接，失败时对文件退化为复制目标内容）；普通文件写 `<target>.lfpart-<pid>-<rand>` 再改名，取消时删除半成品；复制后保留源 `atime/mtime`；单目录层级上限 64。字节进度按 120 ms 节流上报，暂停在目录项边界生效。
- **移动**：同卷直接 `fsp.rename`；跨卷（`EXDEV`）自动退化为「复制 + 删源」。
- **冲突策略**：`rename`（自动改名，默认）、`skip`（跳过同名项）、`overwrite`（先删除目标同名项再写入，界面会二次警告）。目标同名目录按整体替换处理。
- **结果**：每项记录 `succeeded / skipped / failed`、字节与文件数；任务完成的 `progress.detail` 汇总成功、失败、跳过与忽略项。

## 11. 递归搜索（`search.ts`）

`files.search` 从 `rootPath` 广度优先遍历，默认跳过隐藏项（除非 `showHidden`）与 `$RECYCLE.BIN` / `System Volume Information`，上限为深度 12、结果 400、扫描 40,000 项、约 3.5 秒；命中结果仍由 `buildFileEntry()` 组装成完整条目。查询词按空格拆分，`-词` 排除，含 `*` / `?` 时按通配符匹配，否则按不区分大小写的子串匹配。结果按「文件夹在前 + 路径自然序」返回，`reason` 说明是结果、扫描、时间还是深度触发截断。

## 12. 属性与校验值

`files.ops.properties` 返回条目、`realpath`、`W_OK` 只读判定；`includeFolderStats` 为真时递归累加文件数与字节数（100,000 项 / 4 秒上限，`truncated` 标记截断）。`files.ops.hash` 以流式 SHA-256（或 MD5）计算，超过 4 GB 返回 `file_too_large`。

## 13. 数据与目录

存储用 `folioStorage.forPlugin('workspace-files-host')`，根为 `%LOCALAPPDATA%\LocalFolio\plugins\workspace-files-host\`（Linux/macOS 为 `$XDG_DATA_HOME/LocalFolio/`，可用 `LOCALFOLIO_DATA_DIR` 整体重定向）：

| 文件（`data/` 下） | schema | 默认值 |
|---|---|---|
| `preferences.json` | `FilesPrefsSchema` — `pinnedFolders`、`quickFolderOverrides`、`hiddenQuickFolders`、`customQuickFolders`、`hideNetworkDrives` | 空数组 / 空对象 / `false` |
| `favorites.json` | `FavoritesStateSchema` — `version: 1`、`groups[]`、`items[]` | 单个分组 `default` / 「常用收藏」/ `#3b82f6` |
| `metadata.json` | `MetadataStateSchema` — `version: 1`、`tags[]`、`files: Record<key, FileMetaRecord>` | `{ tags: [], files: {} }` |

- 收藏项 id 为 `fav_<12 hex>`，分组 id 为 `grp_<12 hex>`；`default` 分组不可删除，删除其它分组时按 `mode` 把条目迁回 `default` 或一并删除。
- 每次读取都会跑 `normalizeFavoritesState`：补默认分组、把指向失效分组的条目归入 `default`、按 `order` 重排序号。
- 文件记录主键 `toMetaKey()` = 规范化路径再 `toLowerCase()`；`rating`、`tagIds`、`note` 全空时该记录被删除而不是留空。标签 id 为 `tag_<12 hex>`。
- `files.tags.files` 逐条 `stat` 已存路径，读得到进 `entries`，读不到进 `missingPaths`，供界面提示并调用 `files.meta.pruneMissing` 清理。

## 14. 限制与边界

- **没有访问白名单**：路径只做规范化（`path.resolve` + 盘符大写），不限制目录范围，也不存在「工作区根目录」。凡是 Host 进程账号读得到、写得进的路径都能列、能流、能下载、能写；相对路径会相对 Host 进程的工作目录解析，因此界面侧始终传绝对路径。
- 缩略图、媒体流、下载三条路由同样不校验路径来源，只依赖底层的进程级访问控制。
- 缩略图仅 Windows 可用；其它平台一律 `204`，界面回退到自己的类型图标。
- **写操作只做文件系统动作**：新建空文件、复制、移动、重命名、删除、批量重命名、隐藏属性；不写文件内容、不做编辑器。
- **回收站依赖原生服务**：`ctx.folioNative.recyclePaths()` 缺席时删除退化为永久删除，界面仍按「回收站」文案提示；非 Windows 平台原生实现直接 `rm`。
- 批量重命名的模板先展开再校验；生成重复名或目标已存在时整批拒绝，不会部分改名后留下半成品（两阶段失败会尽力回滚）。
- 复制 / 移动的暂停在目录项边界生效；单个超大文件正在流式复制时，暂停要等该文件结束。
- 符号链接优先按链接复制，Windows 无权限创建链接时对文件退化为复制目标内容，目录链接跳过并计入 warning。
- 大目录策略是「截断 + 提示」（`truncated`），不是分页；`files.tree` 每次只取一层。搜索与用量统计都有扫描 / 时间上限。
- `files.reveal` 会 `spawn` 外部 `explorer.exe`（macOS `open`、Linux `xdg-open`）并 `detached + unref`，只在 spawn 成功时视为完成。

## 验证

```powershell
pnpm run typecheck
pnpm run build
pnpm run verify
```
