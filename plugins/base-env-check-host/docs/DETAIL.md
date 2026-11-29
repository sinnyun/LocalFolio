# 环境依赖检测后端（base-env-check-host）

统一回答一件事：本机装没装工作台依赖的外部软件、版本够不够、缺的能不能一键补上。
检测不另起一套软件知识，而是优先向拥有该软件的插件要状态，拿不到才退回自己的路径探测。

## 服务面

`ctx.folioEnvCheck`（`FolioEnvCheckService`，定义在 `@folio/base-contract` 的 `env-check.ts`）：

| 方法 | 用途 |
| --- | --- |
| `scan({ refresh?, items? })` | 全量扫描；8 秒内重复调用复用缓存，并发调用合并成一次 |
| `scanItem(id, refresh?)` | 单项扫描，安装后立即回读用 |
| `install(id)` | 托管下载（后台任务）或返回官方下载页说明 |
| `importLocal(id, filePath?)` | 手动导入本地可执行文件到托管目录 |
| `reveal(id)` / `openHomepage(id)` | 定位文件 / 打开官方下载页 |
| `listCustom()` / `upsertCustom()` / `removeCustom()` | 自定义检测项的增删改查 |
| `getSettings()` / `updateSettings()` | 镜像前缀、探测超时、可选依赖显示 |

## 动作

全部挂在 `envcheck.*` scope 下，界面通过 `/lf/rpc/envcheck.scan` 这类地址调用：

`envcheck.scan`、`envcheck.install`、`envcheck.importLocal`、`envcheck.reveal`、
`envcheck.openHomepage`、`envcheck.custom.list` / `upsert` / `remove`、
`envcheck.settings.get` / `update`。

`scan` 是只读动作；安装、导入与自定义项维护是 `modify`。

## 内置检测项

| 项 | 状态来源 | 最低版本 | 安装方式 |
| --- | --- | --- | --- |
| zpaqfranz | `archive.tool.status` + 路径 | 65.11（分卷追加） | 面板自己下载 `zpaqfranz-full.exe`，写回 `archive.settings.update.customBinaryPath` |
| Everything | `search.status` 的 HTTP 通道 + 路径 | — | 引导官方下载页 |
| Everything es.exe | `search.status` 的 es 通道 + 路径 | 1.1.1（`-json` 支持） | 下载 GitHub `voidtools/ES` 的 `ES-<tag>.x64.zip` 并写回 `search.settings.update` |
| FFmpeg | `thumbs.tools.status` + 路径 | 4.0 | 下载 gyan.dev essentials 包并写回 `thumbs.tools.config` |
| ImageMagick | `thumbs.tools.status` + 路径 | 7.0 | 下载 GitHub 便携包并写回 `thumbs.tools.config` |
| Eagle | 安装路径 + `folioEagle.ping()` | — | 引导官方下载页 |
| VectorCraft | `materials.status` + 路径 | — | 引导官方下载页 |
| QuickLook | 安装路径 | — | 引导官方下载页 |

`Eagle.exe`、`QuickLook.exe` 这类 GUI 程序只判断文件是否存在，绝不为了拿版本把它们启动起来。

## 依赖软件的具体配置

每项的状态动作顺带带回自己的设置，面板据此渲染通用配置表单（`EnvItemConfig`），
保存时只把字段转发给**拥有该软件的插件**：

| 项 | 配置动作 | 字段 |
| --- | --- | --- |
| zpaqfranz | `archive.settings.update` | `customBinaryPath` |
| Everything | `search.settings.update` | `httpBaseUrl`、`prefer`（通道选择） |
| Everything es.exe | `search.settings.update` | `esPath` |
| FFmpeg / ImageMagick | `thumbs.tools.config` | `ffmpegPath` / `magickPath` |
| VectorCraft | `materials.settings.update` | `cliPath`、`appPath` |

空串统一表示「清空 / 回到自动探测」。动作不存在（插件未启用）时返回 `env_config_unavailable`，
面板不直接写别人的存储。工作区插件不再提供这些路径输入，只保留「打开依赖检测」的跳转。

## 托管下载

下载落位在 `%LOCALAPPDATA%/LocalFolio/plugins/base-env-check-host/data/tools/<id>/`：

- 单文件（zpaqfranz）直接落 exe，并校验 PE 头（`MZ`）。
- zip 包（FFmpeg / es.exe）交给系统 `tar.exe` 解压；7z 包（ImageMagick 官方只发 `.7z`）走独立的解码器链：已安装的 7-Zip → 托管的 `7zr.exe` → 现下官方 `7zr.exe`（约 600KB，落在 `data/tools/_decoders/`）→ 最后才回退 `tar.exe`。**不指望 bsdtar 解 7z**：Windows 自带版本的 libarchive 可能没编入 liblzma，会报 `LZMA codec is unsupported`。
- 解压后剥掉唯一顶层目录，整棵树落位，再在树里定位 exe。
- 落位后调用依赖插件的配置动作写回路径，让功能立即生效；动作不存在时只在结果里说明，不静默失败。

所有下载都跑在 `folioTasks` 的 `envcheck` scope / `env-install` 队列里，可取消、有节流进度，
任务监控面板与面板内的进度条读的是同一份快照。

## 安装位置探测

按 `配置路径 → 托管目录 → PATH → 注册表 App Paths → 常见安装目录 → 其它盘符浅扫 → 包管理器目录` 顺序找可执行文件。
盘符只探固定层级（如 `<drive>:\Eagle\Eagle.exe`、`<drive>:\ffmpeg\bin\ffmpeg.exe`），不做全盘递归；
盘符与注册表结果缓存 60 秒。托管副本低于最低版本时会继续找系统安装，避免旧副本挡住系统里的新版。

## 限制

- 面板不静默安装系统级软件：Everything、Eagle、VectorCraft、QuickLook 只引导官方下载页。
- 镜像前缀原样拼在源 URL 前，不做 URL 改写；GitHub API 与资产地址都会套用。`7zr.exe` 走官方直链，不套镜像——镜像通常只转发 GitHub，套在 7-zip.org 上反而会失败。
- 扫描缓存 8 秒；需要绝对实时结果时传 `refresh: true`。
- 自定义检测项只做「存在性 + 版本命令」两件事，不写注册表、不改 PATH。
