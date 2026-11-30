# `@folio/base-thumbs-host`

Standalone base capability plugin providing `ctx.folioThumbs` (`FolioThumbsService`).

## Responsibilities
- **L0 Persistent State Machine (`ThumbIndexStore`)**: Tracks `READY` / `MISSING` / `IGNORED` / `FAILED_EAGLE` per file fingerprint (`size_mtimeMs`) using built-in `node:sqlite` (with automatic `jsonStore` fallback) and central LRU disk cache (`cache/thumbs/`).
- **L0 Misc Blacklist**: Immediately marks plain text, configs, code, logs, temp files, and executables as `IGNORED` so they never enter the `MISSING` backlog.
- **Three Concurrency Lanes (via `@folio/base-tasks-host`)**:
  - `thumbs-fast` (concurrency 4): embedded PSD/PSB JPEG, SVG, WIC, and Windows Shell.
  - `thumbs-heavy` (concurrency 2): Windows Shell for large design files, L2 ImageMagick 7 & FFmpeg.
  - `thumbs-eagle` (concurrency 1): Strictly serial L3 manual-only providers.
- **Itemised batches**: `generateAutoBatch` / `generateManual` accept `onBeforeItem` and `onItem` callbacks so producers can report one ledger entry per file, pause/stop at item boundaries, and hand failed paths back through their own retry handler. `thumbs.auto.batch` registers the `thumbs-auto` retry kind.
- **Large design files**: PSD and PSB first try their embedded JPEG with bounded random-access reads. Files over 200 MiB with extensions `.psd/.psb/.tif/.tiff` skip WIC and use Windows Shell in the heavy queue before falling back to ImageMagick. Automatic misses are retried on a later request after five minutes. Cancelled requests do not record a miss.
- **Hard `manualOnly` Isolation**: Automatic generation (`generate` / `generateAutoBatch`) never invokes `manualOnly: true` providers (such as L3 Eagle).

## Built-in Providers
1. `svg-direct` (priority 10, `fast`): `.svg` (`<= 2MB` direct pass-through)
2. `psd-embedded-jpeg` (priority 15, `fast`): PSD and PSB image resource 1036, up to 4 MiB, without reading image layers.
3. `win-wic-image` (priority 20, `fast`): WIC image decode (`strictWicOnly: true`, avoids `>200MB` PSD/PSB/TIF)
4. `win-shell-media` (priority 30, `fast`): `*` catch-all via Windows Shell `IShellItemImageFactory` with `SIIGBF_THUMBNAILONLY`
5. `win-shell-design-heavy` (priority 31, `heavy`): Windows Shell for design files above the fast-queue size limit.
6. `magick-design` (priority 60, `heavy`): ImageMagick 7 (`magick`, `[0]` layer + bundled `assets/sRGB.icc` + `-strip` -> `.webp`)
7. `ffmpeg-video` (priority 70, `heavy`): FFmpeg (`-ss` before `-i` -> `.webp`)

## Actions
- `thumbs.providers.list` — lists active providers, extensions, and ignored blacklist.
- `thumbs.status.query` — queries persisted L0 status for file paths.
- `thumbs.auto.batch` — runs automatic L0~L2 batch generation (never triggers `manualOnly`).
- `thumbs.manual.run` — runs a specified `manualOnly` provider on selected files.
- `thumbs.tools.status` / `thumbs.tools.config` — detects and configures L2 `magick` / `ffmpeg` paths.
- `thumbs.cache.stats` / `thumbs.cache.clear` — inspects or clears the L0 index and central cache.

## 媒体格式单一注册表（不再手写扩展名数组）

扩展名知识统一由 `@folio/base-contract` 的 `MEDIA_FORMATS` 提供，本插件只消费：

- `WIC_IMAGE_EXTS` = `extensionsForThumbGenerator('wic')`
- `MAGICK_DESIGN_EXTS` = `extensionsForThumbGenerator('magick')`
- `FFMPEG_VIDEO_EXTS` = `extensionsForThumbGenerator('ffmpeg')`
- `SHELL_MEDIA_EXTS` = `extensionsForThumbGenerator('shell')`
- L0 忽略名单 = 注册表里 `thumbEligible: false` 的格式
- 重型设计文件 = `heavy: true`（当前仅 `.psd/.psb/.tif/.tiff`）；视频不再带 `heavy`，它们本来就由 FFmpeg 走 `thumbs-heavy`

`base-fs-host`（文件系统分类）、`workspace-files-host`（文件浏览器）与 `workspace-projects-host`（项目库）已全部改为消费同一份注册表；三个入口的一致性由 `workspace-files-host/src/__tests__/classify-consistency.test.ts` 钉住。

消费者能力（`textPreview` / `imageProbe`）与格式表同处一个文件，通过 `isTextPreviewableExtension` 这类谓词暴露，不导出裸数组以免被二次复制。

`windowsThumb` 能力表已移除：那描述的是「这台机器装了哪个软件的缩略图处理器」，是运行时事实而不是格式知识，改由 `ctx.folioNative.probeThumbProvider(ext)` 查注册表并按扩展名缓存结论。注册表这里只回答「值不值得试」——`hasThumbGenerator(ext)` 为真（`thumb` 非空）才发起请求。

## 格式支持判定表

新增格式的完成标准 —— 任一列为空只能写「部分支持」，不能写「支持」：

| 消费者 | 要验证什么 | 判定位置 |
|---|---|---|
| `scan` | 能识别、索引、重扫、删除；分类与 MIME 正确 | `workspace-projects-host/src/classify.ts` + 注册表 |
| `thumbnail` | 专项生成器或 Try-First 能出图；损坏文件有明确失败状态 | `providers.ts` + `thumbs-host.test.ts` |
| `stream` | 能 Range 播放；不能播就不要标 `streamable` | `workspace-files-host` 媒体流 |
| `preview` | 工作区能预览/查看，而不是只显示通用图标 | `workspace-files-ui` |
| `filter` | 出现在格式过滤预设里 | 各工作区过滤项 |

`mediaFormatSupportMatrix()` 只声明能力与「仍需验收的消费者」，不输出「已支持」布尔值：能力可以声明，验收必须留证据（需求条目 / 实现位置 `file:line` / 自动化测试 `test:line` / 人工平台证据）。

已知的格式歧义（注册表是唯一裁决处）：

- `.ts` / `.mts`：TypeScript 源码优先，归 `code` 且不做缩略图；FFmpeg 抽帧不认领它们，MPEG-TS 视频需另行决定扩展名策略。
- `.tif` / `.tiff`：WIC 与 ImageMagick 都声明能力，但按历史行为**不带** `alpha` 标记（缩略图铺底策略未验收）。
