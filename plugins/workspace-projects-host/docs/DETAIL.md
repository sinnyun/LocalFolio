# `@folio/workspace-projects-host`

项目库工作区的后端插件，基于 `@folio/base-tasks-host`、`@folio/base-native-host`、`@folio/base-storage-host` 与 `@folio/base-runtime-host` 协作。

## 数据分层

- **就地元数据**（单一事实来源）：每个项目文件夹下的 `.folio-meta/manifest.json` 与 `.folio-meta/thumbs/`（若项目目录只读，则自动降级到插件 `cache/fallback-meta/`）。
- **全局轻量索引**：`%LOCALAPPDATA%\LocalFolio\plugins\workspace-projects-host\data\index.json`，用于首屏毫秒级加载左侧项目列表。
- **文件组织数据**：同一插件命名空间中的 `organization.json` 保存项目文件标签与智能集合条件，不改写归档文件或 DSH 工作区模型。
- **数据形状归契约层**：清单、摘要、索引、AI 分层、归档元信息的 Zod schema 与类型都在 `@folio/base-contract` 的 `project-schema.ts`。本插件不再有自己的 `types.ts`（原先那个纯转发的壳会在运行时把整个契约 barrel 拉进每个 Host 模块），工作区界面也从同一处取类型。服务接口（`FolioProjectsHostService` / `FolioProjectsUiService`）仍在契约的 `projects.ts`。

### 给文件浏览器的三个查询接口

`folioProjectsHost` 除了原有的索引 / 快照 / 缩略图预热，还公开三个只读查询，供 `@folio/base-files-host` 把项目目录渲染成归档感知的浏览视图（实现见 `project-browse.ts`）：

| 接口 | 语义 |
|---|---|
| `findProjectForPath(targetPath)` | 判断绝对路径落在哪个已登记项目里（项目根或后代），返回项目记录与 posix 相对路径（根为 `''`）。目标**不必存在**：归档项目的逻辑文件在磁盘上没有实体。项目之间按路径长度取最长匹配，避免嵌套库互相抢。 |
| `listProjectDirectory(projectId, relDir)` | 读取清单中某一层的文件与子目录，并给每个条目算 `archiveOnly`（归档项目里磁盘上确实没有实体才为真）。清单缺失返回 `null`，调用方按纯磁盘目录处理。只读清单，不触发扫描。 |
| `resolveProjectFile(projectId, relPath, purpose?)` | 把相对路径解析成系统可用路径：磁盘上有实体直接返回；否则按目的（`open` / `media` / `reveal`）交给已注册的 `ProjectFileResolver`（如 zpaq 单文件提取），并带上清单里的 `thumbKey`。`projects.file.open|preview|reveal` 与 `/lf/projects/media` 都收敛到这条链路。 |

## 性能设计

1. **Worker 线程扫描**：`scanner.worker.ts` 运行在独立 `node:worker_threads`，采用 `fs.promises.opendir()` 流式遍历与有界 `stat` 并发，绝不阻塞主进程。
2. **轻量级指纹**：仅组合 `size:mtimeMs` 检测文件增删改，绝不读取超大文件全文计算哈希。
3. **双尺寸按需缩略图**：导入库时仅生成每项目 1 张 `120px` 封面图；进入项目后按文件夹分组按需生成 `360px` 卡片缩略图并持久化到 `.folio-meta/thumbs/`，路由返回 `Cache-Control: public, max-age=31536000, immutable`。
4. **DSH 原生 AI 采样与提取队列**：可选注入 `ctx.llm` 与 `ctx.agentDefaultModel`，仅采样目录树（深度≤3/80行）、前 2 份说明文本前 2000 字与文件分布，经 Zod 校验输出项目类型、标签、摘要与推荐封面，通过 `queue: 'projects-ai'` 串行调度单项目与可暂停/取消的批量提取。

## 人工内容 / AI 内容分层

`manifest.json` 里的人工内容与 AI 产物分开保存（`layers.manual` / `layers.ai`），扁平字段 `tags` / `summary` / `projectType` 退化为**投影缓存**，旧界面与索引读它们即可，不必感知分层。

| 字段 | 投影规则 |
|---|---|
| `tags` | 两层并集：AI 标签在前、人工补充在后、去重 |
| `summary` / `projectType` | 人工非空用人工，否则回落 AI |

由此得到的保证：

- **AI 永不覆盖人工**：`extractSingleProjectWithAi` 走 `applyAiContent`，只整层替换 `ai`；用户手写的标签、摘要、类型不会消失。
- **重新分析不叠加**：AI 层是原子替换，旧 AI 标签随本次结果一起消失（除非人工层也有）。
- **清空 AI 不动人工**：`projects.meta.clearAi` 只清 `ai` 层与 `aiExtractedAt` / `aiLastTrace`，人工内容与技术元信息（stats、groups、archive）保持原样。
- **移除标签是显式否定**：`projects.batch.tag` 的 `removeTags` 同时剪掉两层；只剪人工层会让「AI 打的那个标签」继续出现，用户会认为删除没生效。
- **旧清单按人工处理**：没有 `layers` 的历史清单，其扁平内容整体视为人工层。上一版可能是 AI 写的，但把来源不明的内容当人工内容是唯一不丢数据的假设。
- **扫描不丢层**：`scanner-core.ts` 重建清单时原样带回 `layers`。

写入路径与动作：

| 动作 | 写入层 |
|---|---|
| `projects.meta.update` | 只写 `manual` |
| `projects.extract`（单项目 / 批量） | 只整层替换 `ai` |
| `projects.batch.tag` | 新增标签写 `manual`；`removeTags` 剪两层 |
| `projects.meta.clearAi` | 清空 `ai`，重算投影 |

界面在 Inspector 的「AI 智能整理」面板提供「清空 AI 内容（保留人工内容）」入口，仅在存在 AI 内容层（`layers.ai`）时出现；已分层时还会显示「人工标签 N / AI 标签 M（仅 AI K）/ provider/model」，让清空不是盲操作。

**旧清单的例外**：没有 `layers` 的历史清单无法区分 AI 内容与人工内容，清空只会把现有内容整体留作人工内容、只掉一个标记——等于静默无效。因此 `projects.meta.clearAi` 对这类清单直接返回 `{ cleared: false, reason: 'legacy-manifest' }`，界面隐藏按钮并显示「重新 AI 提取一次即可建立分层」的提示；判定逻辑是 `layers.ts` 的 `canClearAiContent()`（有 `layers` 且 `layers.ai !== null` 才允许）。

测试：`src/__tests__/layers.test.ts` 覆盖旧清单回落、逐字段投影、AI 不覆盖人工、重新分析原子替换、清空幂等、双层裁剪标签、以及新清单与旧清单都能通过 `ProjectManifestSchema` 往返。

## AI 提示词覆盖

系统指令原本写死在 `ai-sampler.ts` 的 `buildAiExtractionPrompts` 里，想调整输出风格只能改代码。现在拆成两层：

- **默认值**（`DEFAULT_AI_SYSTEM_PROMPT`）：JSON 输出约定（`projectType` / `tags` / `summary` / `recommendedCoverRelPath`）与采样格式强绑定，覆盖版必须保留这些字段约定。
- **用户覆盖**（`ai-prompt-store.ts`）：落在插件隔离存储的 `data/ai-prompts.json`，只有两个字段——`systemPrompt`（整段替换系统指令）与 `userPromptExtra`（追加在采样内容之后，位置在封面候选之后拉最后，不能挤掉采样字段）。两者为 `null` 或空串时回落默认。

| 动作 | 作用 |
|---|---|
| `projects.ai.prompts.get` | 返回生效值、默认值与 `systemPromptCustom`，界面据此显示「自定义」徽章和「恢复默认」按钮 |
| `projects.ai.prompts.update` | 传 `systemPrompt` / `userPromptExtra`；字段不给表示不改，传空串表示恢复默认 |

提示词是**插件级全局设置**，不写进项目清单：所有项目共用一套，改一次全库生效，也不会出现「某个项目改了提示词、下次重扫又丢」。`projects.ai.previewSample` 与 `extractSingleProjectWithAi` 都从同一个 store 读覆盖，所以预览看到的就是下一次提取会发送的内容；成功/失败的 `aiLastTrace` 里记录的仍是**实际发送**的 system/user prompt，历史记录不会因为事后改提示词而变。单字段上限为系统指令 4000 字、附加要求 1000 字，超长直接报 `ai_prompt_too_long`，不静默截断。

测试：`projects-host.test.ts` 覆盖默认配置读取、活动覆盖的预览与真实提取、空串恢复默认与持久化。

## 清单兼容读取（`manifest-compat.ts`）

`.folio-meta/manifest.json` 是用户元数据的唯一副本，但它不经由 `@folio/base-storage-host` 的 JSON Store 落盘，拿不到那套版本信封。若严格校验失败就当作「没有清单」，紧接着的重扫会用空标签覆盖用户内容——这是最贵的一种数据丢失。

因此读取统一走 `parseProjectManifest(raw)`：

1. 先严格校验，通过即用；
2. 失败则宽容修复：能认出 `projectId` 就按骨架补齐缺失字段（`stats` / `groups` / 时间戳 / 封面字段…），保留 `tags` / `summary` / `projectType` / `layers` / `archive`，未知字段记入 `droppedKeys`；
3. 修复后再校验一次，仍失败才返回 `null`。

刻意不做的两件事：

- **不解释未知版本**：`version !== 1` 且严格校验失败时返回 `null`，不把未来结构当 v1 硬读。
- **读取路径不写盘**：修复结果由下一次正常写入落盘，避免「读一下文件就改了文件」。

测试：`src/__tests__/manifest-compat.test.ts` 覆盖缺字段补齐、用户内容保留、分层与 AI 痕迹不被抹掉、缺 `projectId` 返回 null、未知版本返回 null、未知字段记入 `droppedKeys`。
