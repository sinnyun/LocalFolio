# `@folio/workspace-active-host` · 进行中项目后端

「进行中项目」工作区的持久化与动作层。它**不认识项目库**：项目库管的是归档与历史，这里的「项目」只是用户手动标记的一个文件夹。

## 1. 存储

`ctx.folioStorage.forPlugin('workspace-active-host')`，`data/active-projects.json`：

```ts
{
  version: 1,
  projects: [{ path, displayName, addedAt, lastOpenedAt }],
  lastSelectedPath: string | null
}
```

- `path` 是唯一键，规范化口径与项目库 `classify.ts` 一致（统一分隔符、去尾部分隔符、小写）。
- `displayName` 只是标签，改它不动磁盘。默认取**用户输入原路径**的文件夹名——规范化会小写，用它当标签会把 `2024-客户A` 变成 `2024-客户a`。
- **不做嵌套检测**：允许同时标记 `D:\A` 与 `D:\A\sub`，系统不拦。

## 2. 动作

| 动作 | 层级 | 说明 |
|---|---|---|
| `active.projects.list` | read | 返回记录 + 失效探测结果。探测带硬超时 |
| `active.projects.add` | modify | 幂等；`displayName` 缺省取原路径文件夹名 |
| `active.projects.rename` | modify | 只改 `displayName` |
| `active.projects.remove` | delete | **只删记录，绝不碰磁盘**；删的若是 `lastSelectedPath` 一并置空 |
| `active.projects.relink` | modify | 文件夹改名 / 移动后指向新路径，保留显示名与 `addedAt`；目标是已标记的另一个项目时返回 `duplicate_project` |
| `active.projects.select` | modify | 记住上次选中，同时刷新 `lastOpenedAt`；传 `null` 清空 |
| `active.projects.pickFolder` | read | 系统文件夹选择框；没装 `base-native-host` 时返回 `supported: false` |

## 3. 失效探测的硬边界

`liveness.ts` 的三个常量就是「工作区秒开」的保证：

| 常量 | 值 | 作用 |
|---|---|---|
| `LIVENESS_STAT_TIMEOUT_MS` | 2000 | 单个 `stat` 上限 |
| `LIVENESS_CONCURRENCY` | 8 | 同时在飞的数量 |
| `LIVENESS_TOTAL_BUDGET_MS` | 5000 | 整批预算，到点即返回 |

超时项返回 `{ missing: false, checkTimedOut: true }`——**不当作失效**，界面只会提示「部分文件夹状态未能确认」。这条很重要：网络驱动器短暂不响应不该让用户的标记变红。

失败映射：`ENOENT` / `ENOTDIR` → `not-found`；`stat` 成功但不是目录 → `not-a-directory`；其它 → `error` 并带回截断后的 message。

## 4. 边界

- 不做索引、不做扫描、不读 `.folio-meta`。这些是项目库的事。
- 不做名称校验之外的路径重写（不解析软链接）。
- 列表永远不抛错：探测失败也是数据的一部分。

## 5. 验证

```powershell
pnpm test:plugin workspace-active-host
```

7 个用例：完整生命周期、幂等添加、相对路径与文件被拒、失效上报、重复链接被拒、超时项、整批预算。
