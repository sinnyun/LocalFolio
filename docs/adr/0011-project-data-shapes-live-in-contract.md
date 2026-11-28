# 项目库的数据形状归契约层，插件不再各存一份

项目清单（`.folio-meta/manifest.json`）、搜索结果摘要、全局索引、AI 分层、归档元信息这套形状，此前有两份手写定义：Host 侧带 Zod schema 的 `types.ts`，界面侧一份纯 `interface` 的 `types.ts`。两份都得跟着改，漏一处就出现「Host 写了新字段，界面读不到」或者「界面以为可选，Host 其实必填」。

更隐蔽的一处：为了让插件内部 `from './types.js'` 的导入路径不变，Host 的 `types.ts` 曾一度写成 `export * from '@folio/base-contract'`。这是**运行时**转发，等于每个 Host 模块启动时都去加载整个契约 barrel——里面包括 `rpc-client.ts`（因此把 React 拖进 Host 模块图）。纯转发的类型壳子本身就是零收益的间接层。

因此把数据形状移进 `@folio/base-contract/src/project-schema.ts`：

- Zod schema 与推断类型同处一处，Host 与界面都从这里取；服务接口（`FolioProjectsHostService` / `FolioProjectsUiService`）继续留在 `projects.ts`，分工是「服务 ↔ 数据」。
- Host 插件删掉自己的 `types.ts`，各文件直接从 `@folio/base-contract` 导入。
- 界面插件的 `types.ts` 只剩视图状态类型（`FileViewMode` / `FileGroupBy` / `CardZoom`…）与类型再导出，不再抄写数据形状。
- 归档元信息两个名字被统一：`ProjectArchiveMeta`（Zod 推断，落盘形状，字段齐全）与 `ProjectArchiveMetaInfo`（`z.input`，传入形状，可省字段由默认值补齐）。原先手写的 `ProjectArchiveMetaInfo` interface 与 Zod schema 是同一份语义的两次表达。

## Consequences

- 一处定义，两侧共用；界面再也不会「少一个字段」而编译通过。
- 带 schema 默认值的字段在落盘形状里是必填的（`archived` / `archiveBytes` / `extractedFiles` / `versions`…）。测试夹具必须写全——这反而更接近真实数据，因为 Host 一直是补齐后发出的。
- 服务接口的入参应使用 `*Info`（`z.input`）这类可省形状；落盘前在边界显式补默认值（`normalizeArchiveMeta` 里的 `?? null` / `?? 1`），而不是靠类型系统假装它一定存在。
- 不要为「保持导入路径」而写 `export *` 转发壳：类型转发没有收益，运行时转发会把 React 拖进 Host。
- 违反信号：界面目录里再出现 `interface ProjectManifest`；Host 侧再出现一份 `FileCategorySchema`。
