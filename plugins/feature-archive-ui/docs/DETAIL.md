# `@folio/feature-archive-ui`

Standalone UI feature plugin injecting archive management controls into `@folio/workspace-projects-ui` via `ctx.folioProjects`.

## Provided Contributions (`ProjectsUiExtension`)
- **Toolbar button & Policy Dialog**: Opens archive policy settings — fixed chunk size limit (`backup -chunk`, default 8GB), Zstd compression level (`default` / `-m9` / `-m7`), sequential HDD extraction (`xx`) toggle, source disposal policy, `.folio-meta` hidden toggle, and LRU cache cleanup. The `zpaqfranz` install / update / import / path controls are **not** here anymore: the dialog shows the engine state read-only plus a 「打开依赖检测」 button that hands off to `@folio/base-env-check-ui`.
- **Project Badges**: Shows `已归档` indicator on sidebar rows and workspace project headers.
- **Inspector Section**: Displays volume count / chunk size / compression metadata, archive compression savings, verification timestamp, pack / append / verify / multi-volume export / restore / bad-archive recovery (`-recover`), and read-only virtual drive mount (`mount` / `mount -all` / unmount) controls. When the engine is missing it shows a jump-off button into the dependency panel instead of an inline downloader.
- **File Actions & Context Menus**: Adds 「提取此文件到…」, 「导出归档包…」, 「归档此项目」, 「校验完整性」, 「解包还原整个项目」 and temporary-copy open notifications.

## Boundary with the dependency check plugin
`zpaqfranz` is an external local dependency. Its detection, download, PE validation, import and custom path all live in `@folio/base-env-check-host` / `@folio/base-env-check-ui`. This plugin only:
- reads engine state through `archive.tool.status` to decide whether archive actions are available;
- consumes the resolved binary path that the dependency panel writes back through `archive.settings.update` (`customBinaryPath`);
- offers `openDependencyCheckPanel(ctx.folioShell)` as the single install path.
