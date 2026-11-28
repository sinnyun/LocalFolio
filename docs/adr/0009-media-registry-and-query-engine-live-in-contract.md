# 扩展名知识与查询语法收敛进契约层，插件只消费不复制

此前三个地方各自维护同一份「扩展名知识」：项目库扫描的 `classify.ts`（分类 + MIME + 缩略图资格）、缩略图引擎的 `providers.ts`（四份扩展名数组）与 `blacklist.ts`（忽略名单 + 重型名单）、文件浏览器的 `classify.ts`。加一个格式要改三处，漏一处就出现「能导入但没缩略图」这类半支持；`.ts` 到底是 TypeScript 还是 MPEG-TS 这种歧义，也会在不同副本里给出不同答案。

同一件事也发生在查询上：每个工作区自己写「关键词包含」，于是文件浏览器和项目库的搜索能力不一样，`tag=角色` 这种「完整标签名 vs 包含匹配」的区分无处安放。

因此把两份数据/算法收进 `@folio/base-contract`：

- `media-formats.ts`：`MEDIA_FORMATS` 是扩展名的唯一权威表（MIME、分类、kind、专项缩略图生成器、`alpha` / `streamable` / `heavy` / `thumbEligible`）。消费方只调用 `extensionsForThumbGenerator()`、`isThumbEligibleExtension()`、`resolveMediaFormat()` 这类纯函数，不再持有数组副本。
- `query.ts`：`parseQueryExpression` / `matchQuery` 是查询语法的唯一实现（AND/OR/NOT、引号、括号、字段限定、512 字符 / 32 词项 / 8 层预算）。界面只负责把用户输入变成表达式树，跨进程只传树。

两条克制：

1. **注册表只声明能力，不声明「已支持」。** 把扩展名写进去只代表某个入口看见它了；要叫「支持」必须逐个消费者验收（scan / thumbnail / stream / preview / filter）并留下四列证据。`mediaFormatSupportMatrix()` 故意不输出布尔值，就是为了不让人用「表里有」冒充「已验证」。
2. **不为分层付出 bundle 代价。** 注册表不建模块级 Set/Map，派生集合放懒加载函数里，纯查询模块保持无副作用，客户端按需 tree-shake。

## Consequences

- 新增格式只改 `media-formats.ts`：文件系统分类、文件浏览器分类、项目库扫描、缩略图引擎、忽略名单与重型避让同时生效。
- 消费者能力（文本预览、像素探测、Windows 缩略图）与格式表同处一个文件，用谓词暴露而不导出裸数组，避免被二次复制成新副本。
- 三个分类器的一致性由 `workspace-files-host/src/__tests__/classify-consistency.test.ts` 钉住：同一扩展名在三个入口的分类、MIME 与能力判定必须相同，`design` 档在文件浏览器里按 `psd → image`、其余 → `other` 降级。
- 为保持迁移前后的行为不变，注册表刻意复制了当时的判定：`.ts` / `.mts` 归源码、`.tif` / `.tiff` 不带 `alpha`、`.mkv` / `.avi` / `.wmv` / `.flv` 不带 `streamable`。这些「缺口」是待验收项，不是遗漏。
- 查询表达式的语法错误不抛给用户界面：`filterItems` 解析失败时退化为整串字面量匹配，避免「打错一个括号，列表全空」。
- 违反信号：某个插件里再出现一张 `'.png': { category, mime }` 表，或第二套 `STREAMABLE_MEDIA_EXTS`。
