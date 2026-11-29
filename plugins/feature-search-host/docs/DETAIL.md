# `@folio/feature-search-host`

把 **Everything** 的本地索引包装成 `search.*` 动作。它只回答「哪些路径可能匹配」，不参与标签/星级/备注这类语义过滤——那一层仍归 `@folio/base-contract` 的 `query.ts`。

## 两条通道

| 通道 | 形态 | 优点 | 代价 |
|---|---|---|---|
| `everything-http` | `fetch` 一次 JSON | 毫秒级、带 `totalResults`、支持 `offset` 分页 | 需要在 Everything 里手动启用 HTTP Server（默认关闭） |
| `everything-es` | spawn 一次 `es.exe` | 只要一个 exe，不占端口 | 每次约 130–175ms，无 offset，必须自己做防抖 |

`prefer: 'auto'` 时按 **HTTP → es.exe** 尝试；HTTP 失败后进入 30s 冷却，期间直接走 es，避免每帧白等一次超时。

## 动作

| 动作 | 分级 | 说明 |
|---|---|---|
| `search.status` | read | 探测两条通道，返回 `activeProvider`、各自版本/地址或不可用原因、当前设置。结果缓存 15s（`es -version` 要起进程） |
| `search.query` | read | 入参 `query`（1–512 字）、`limit`、`kind`（`all`/`files`/`folders`）、可选 `scopePath` |
| `search.settings.update` | modify | 改 `esPath` / `httpBaseUrl` / `prefer` / `limit`，写库后清缓存并广播 `search` 失效 |
| `search.reveal` | read | 交给 `ctx.folioNative.revealPath`；桌面能力未就绪时回 `native_unavailable` |

`search.query` 的返回：

```ts
{ provider, query, tookMs, total, items: [{ path, name, isDirectory, sizeBytes, modifiedAt, category }] }
```

`category` 由 Host 用 `ctx.folioFs.classifyFile` 补齐，目录固定为 `folder`。

## `es.exe` 的探测顺序

1. 设置里的 `esPath`（显式配置一律保留，不做存在性预筛）
2. `PATH` 里的 `es.exe`
3. `%ProgramFiles%\Everything\es.exe`
4. `%ProgramFiles(x86)%\Everything\es.exe`
5. `%LOCALAPPDATA%\Programs\Everything\es.exe`

## 已知边界

- **`-offset` 在 ES 1.1.1.40 上无效**（传非零只得到空结果），所以 es 通道没有翻页，只按 `limit` 取一次；需要翻页就用 HTTP 通道。
- **es 通道不返回总数**，`total` 等于 `items.length`。
- **类型判定靠 `-filename` 列尾部的反斜杠**，不需要额外 `stat`；HTTP 通道用 `type: 'folder'`。
- **HTTP 的时间列是 FILETIME**（不是 ISO），`size` / `date_modified` 是字符串，避免 64 位精度丢失。
- ES 的 JSON 是「数组逐项换行」打印，解析时取首个 `[` 到末个 `]` 整体 parse。
- 查询词作为**独立参数**传给 `execFile`，不经过 shell，避免被解释成开关。

## 设置文件

`%LOCALAPPDATA%\LocalFolio\plugins\feature-search-host\data\settings.json`

## 验证

```powershell
pnpm typecheck:plugin feature-search-host
pnpm test:plugin feature-search-host
```
