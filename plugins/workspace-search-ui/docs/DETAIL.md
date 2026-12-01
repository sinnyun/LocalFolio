# `@folio/feature-search-ui` · 全盘搜索

形态 B 工作区：整个内容区就是它自己，没有四区框架。

数据全部来自 `@folio/feature-search-host` 的 RPC 动作，界面不碰磁盘、不碰 Everything。

## 交互

| 操作 | 行为 |
|---|---|
| 输入 | 停顿 260ms 后发一次 `search.query`；连续输入只保留最后一次 |
| `↑` / `↓` | 移动高亮行 |
| `Enter` | 在资源管理器中定位当前行 |
| `Esc` | 清空输入 |
| 单击行 | 选中 |
| 双击行 | 定位 |
| 「复制」 | 复制完整路径 |
| 右上角齿轮 | 展开通道设置（es 路径 / HTTP 地址 / 优先通道 / 上限） |
| 右上角刷新 | 重新探测通道状态 |

## 状态与降级

- 挂载时先 `search.status`；`activeProvider` 为 null 时顶部显示「没有检测到可用的 Everything 通道」并给两条安装路径（开 HTTP Server 或放 `es.exe`），而不是显示空列表。
- 查询中显示「查询中…」，命中后显示 `命中 N` 与耗时。
- 请求带 `AbortSignal`：新的输入会中止上一个请求，不会在界面上留下过期结果。
- 设置保存后立刻重新探测，通道冷却与探测缓存由 Host 负责。

## 与本地表达式搜索的分工

本工作区只做**候选路径**的全盘发现。`tag=`、`author:`、星级、备注这些语义过滤仍由 `@folio/base-contract` 的 `query.ts` 在本地条目上完成；两者刻意不合并，避免把「外部索引」和「本地元数据」耦成一层。

## 限制

- 只显示 `search.query` 一次返回的结果，没有滚动加载更多（受 es 通道无 offset 限制）。
- 没有多选、批量操作；一次只处理一行。
- 结果行内的「复制」依赖 `navigator.clipboard`，失败只在顶部提示。

## 验证

```powershell
pnpm typecheck:plugin feature-search-ui
pnpm test:plugin feature-search-ui
```
