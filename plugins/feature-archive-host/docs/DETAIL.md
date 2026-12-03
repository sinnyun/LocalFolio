# `@folio/feature-archive-host`

Standalone backup & archive feature host plugin powered by `zpaqfranz`.

## Decoupled Boundaries
- Collaborates with `@folio/workspace-projects-host` strictly through `@folio/base-contract` (`ctx.folioProjectsHost`), registering a `ProjectFileResolver` for transparent on-demand single-file extraction (`projects.file.open`, `projects.file.reveal`, and `/lf/projects/media`).
- Stores the engine binary path resolved by `archive.tool.status` (custom path written back by the dependency panel, or a legacy managed copy under `%LOCALAPPDATA%\LocalFolio\plugins\feature-archive-host\data\tools\zpaqfranz\`) and temporary extracted files under `cache\extracted\` with automatic LRU eviction.
- All new archives use `zpaqfranz backup -chunk <N>GB -longpath` (default 8GB, requires `zpaqfranz >= 65.11`) with cross-volume deduplication and `.tmp` crash safety. `-longpath` is also used for legacy single-file archive additions so Windows paths over 260 characters are not silently skipped. Nonzero exits remain failures, preventing verification and source disposal after any skipped entry.
- Supports configurable Zstd compression levels (`default` / `-m9` / `-m7`), sequential HDD extraction (`xx`), damaged archive recovery (`x -recover`), and read-only virtual drive mounting (`mount` / `mount -all`) with automatic unmount on plugin dispose.

## RPC Actions
- `archive.projects.packBatch` — queues selected unarchived projects in order on the serial archive queue. Each project has its own progress, verification result, and task status.
- `archive.project.rebuildThumbs` — rebuilds missing thumbnails for selected files on the serial archive queue, extracting and releasing one temporary source at a time. Stores previews in the project thumbnail cache and reports per-file outcomes in task progress.
- `archive.tool.status`
- `archive.settings.update` / `archive.cache.clear`
- `archive.project.pack` / `archive.project.append` / `archive.project.verify` / `archive.project.restore` (supports `restore_and_remove_archive`, `extract_all_keep_archive`, `recover_keep_archive`)
- `archive.projectCanvas.queue` 为进行中项目复用同一项目清单和现有归档队列。首次打包要求项目已入库或其上级目录已登记为项目库，增量追加复用现有归档。画布发起的打包及追加均保留源文件。
- `archive.project.mount` / `archive.project.unmount`
- `archive.file.extractInPlace` / `archive.file.extractTo` / `archive.project.exportArchive`

项目清单引用画布时，每次导出都创建独立的项目文件夹，包含 ZPAQ 分卷、清单、画布数据和缩略图。把导出的项目文件夹放入项目库根目录后可以继续浏览。要重新打开画布，将该文件夹添加到「进行中项目」。

打包或增量追加遇到 zpaqfranz 跳过条目时，任务错误会列出未归档路径与相关输出。归档校验通过后先写入归档状态，再逐文件处理源文件；回收站/删除失败的文件会保留并登记为提取态，任务仍完成且报告剩余路径，后续可手动处理后增量追加。Windows 打包命令传入 `-longpath`。缩略图预热结果单独显示，不混入任务成功/失败子项计数。
