# @folio/base-collection-ui · 集合浏览与交互原语

各工作区（文件浏览器、项目库、画板等）共用的客户端基础能力插件。通过 `dsh.client.external` 导出无业务耦合的虚拟滚动、分组网格、筛选排序与本地目录选择弹窗组件，自身不注册独立工作区或后台路由。

> 图片与文件的「看大图」已统一交给系统 Quick Look（`ctx.folioNative.previewPath()`），这里不再提供内置灯箱。

## 导出能力一览

| 模块 | 导出符号 | 用途 |
|---|---|---|
| `virtual.ts` | `useVirtualList`、`useVirtualGroupedGrid`、`VirtualListItem`、`VirtualGroupRow` | 泛型虚拟列表与自适应列数的可折叠分组网格（支持 `activeStickyGroup` 吸顶分组头） |
| `layout.ts` | `layoutCollection`、`resolveCollectionColumnCount`、`CollectionViewMode` | 四种中间视图的统一几何：`grid` 等比网格（行列同 `gap`）、`waterfall` 按宽高比堆叠、`equal` 等高行（按比例分宽）、`list` 单列；输出带 `x/y/width/height` 的扁平行，一次虚拟化覆盖全部模式 |
| `grouping.ts` | `groupItems`、`groupItemsByTime/ByCategory/ByNameInitial`、`collectionCategoryLabel` | 统一分组桶（今天/昨天/本周…、固定类别序、`0-9` / `A`–`Z` / `中文与符号`），供文件浏览器与项目库共用 |
| `aspect.ts` | `readCachedAspectRatio`、`writeCachedAspectRatio`、`normalizeAspectRatio` | 缩略图真实宽高比的进程内缓存，瀑布/等高布局在图片解码后只重排一次 |
| `CollectionToolbar.tsx` | `<CollectionToolbar />`、`COLLECTION_VIEW_OPTIONS`、`COLLECTION_GROUP_OPTIONS` | 统一工具栏：关键词筛选框、类型筛选图标菜单、分组方式图标菜单、排序依据图标菜单 + 升降序按钮、缩略图尺寸滑杆、四视图切换；`leading` / `actions` / `extraFilters` 插槽承载各工作区的独有控件 |
| `CollectionIconMenu.tsx` | `<CollectionIconMenu />`、`CollectionMenuOption` | 图标触发的单选下拉：触发器是 `size-6` 图标按钮，菜单项可带图标，`active` 缺省按「当前值 ≠ 第一个选项」推断；类型筛选、星级筛选、分组、排序、标签筛选与卡片缩放都用它，工作区可在 `extraFilters` 里直接复用 |
| `CollectionBrowser.tsx` | `<CollectionBrowser />` | 工具栏 + 四视图主体 + 吸顶/可折叠分组头 + 虚拟滚动 + 加载/空态插槽；卡片内容由 `renderItem` 决定 |
| `filter-sort.ts` | `compareNaturalName`、`filterItems`、`sortByNaturalName`、`filterAndSortItems`、`filterAndSortGroups` | 自然文件名排序；关键词过滤支持完整查询表达式（见下节） |
| `GroupedVirtualGrid.tsx` | `<GroupedVirtualGrid />` | 吸顶分组头、可折叠分组标题栏（支持自定义标题与右侧操作按钮）、虚拟化网格行、加载骨架屏与空状态插槽 |
| `LocalFilePickerDialog.tsx` | `<LocalFilePickerDialog />` | 通用本地文件/目录选择弹窗（`single-file` / `multi-file` / `folder`），通过回调注入根目录、目录列举与缩略图地址 |

## 统一中间文件视图

`CollectionBrowser` 是文件浏览器与项目库中区共用的唯一入口。两个工作区只需要提供：

- `groups` + `getGroupKey` / `getGroupItems` / `getGroupTitle` / `getGroupMeta` / `hasHeader`；
- 各自的筛选、分类、排序选项（`filter` / `category` / `sort` / `groupBy` 受控对象）；
- `renderItem(item, group, layout)` —— `layout` 带 `mode`、`width`、`height`、`thumbHeight`、`aspectKey` 与 `reportAspectRatio`，卡片按需把缩略图的真实宽高比回报给布局。

由此得到的可见差异只有卡片本身：文件浏览器显示星级/标签/备注与拖拽、右键菜单，项目库显示项目内文件的分类/大小与项目级操作；筛选、分组、排序、视图切换与折叠行为完全一致。

```tsx
<CollectionBrowser<Group, Item>
  groups={groups}
  getGroupKey={g => g.key}
  getGroupItems={g => g.items}
  getItemKey={item => item.id}
  getItemAspectKey={item => `thumb:${item.id}`}
  renderItem={(item, _group, layout) => (
    <CardThumb item={item} onAspectRatio={layout.reportAspectRatio} />
  )}
  collapsedKeys={collapsed}
  onToggleGroupCollapsed={toggle}
  viewMode={viewMode}
  onViewModeChange={setViewMode}
  cardSize={cardSize}
  onCardSizeChange={setCardSize}
  filter={{ value: query, onChange: setQuery }}
  category={{ value: category, onChange: setCategory, options: CATEGORY_OPTIONS }}
  groupBy={{ value: groupBy, onChange: setGroupBy }}
  sort={{
    value: sortKey,
    onChange: setSortKey,
    options: SORT_OPTIONS,
    dir: sortDir,
    onDirChange: setSortDir,
  }}
/>
```

## 工具栏形态

工具栏自身只留一个关键词输入框，其余切换项统一收敛成图标 + 下拉菜单，和四视图图标按钮同一尺寸（`size-6`），横向空间不再随选项文案长度变化：

- **类型筛选**（`ListFilter`）、**分组方式**（`Layers`）、**排序依据**（`ArrowUpDown`）由 `CollectionIconMenu` 渲染；排序方向仍是独立的升降序图标按钮，点一下即翻转。
- 图标按钮的 `title` / `aria-label` 是 `${label}：${当前选项}`（如 `分组方式：按时间分组`），悬停与读屏都能读到当前值。
- 当前值不等于第一个选项时按钮高亮（`bg-primary/10 text-primary`），第一个选项因此天然是「全部 / 不分组 / 默认排序」的默认态；`active` 传 `false` 可关掉高亮（项目总览的排序与缩放就是这么做的）。
- 选项类型 `CollectionOption` 支持可选的 `icon`，菜单项左侧显示该图标；`extraFilters` 里可直接复用 `<CollectionIconMenu />`（星级筛选就是这么接的）。

```tsx
<CollectionIconMenu
  icon={Star}
  label="按星级筛选"
  value={String(minRating)}
  onChange={next => setMinRating(Number(next))}
  options={RATING_OPTIONS}
/>
```

## 关键词过滤与查询表达式

`filterItems` 的 `query` 现在接受完整查询表达式，语法与匹配实现都在 `@folio/base-contract` 的 `query.ts`，三个入口（工具栏、Host 动作、将来的 Agent 调用）共用同一份解析器：

| 写法 | 含义 |
|---|---|
| 空格 | AND |
| `\|` | OR |
| 前缀 `-` | NOT（作用于一个词项或一对括号） |
| `"..."` | 引号短语，支持 `\"` 与 `\\` |
| `( ... )` | 分组 |
| `字段:值` | 指定字段的包含匹配（`name:` `tag:` `desc:` `source:` `author:` `path:` `meta:`） |
| `字段=值` | 完整匹配，仅标签允许 |

实现要点：

- **解析一次、逐项匹配**：解析结果按查询字符串缓存（最多 16 条），批量渲染不会重复走词法分析；匹配仍是纯字符串比较，不额外占线程。
- **向后兼容**：单个裸词项的表达式与原「子串包含」结果完全一致，现有调用点不改也照样工作。
- **语法错误不清空列表**：解析失败时按「整串字面量」过滤，既不静默改变用户意图，也不会把画布刷成空白。需要定位错误时用 `tryParseQueryExpression` 拿 `QuerySyntaxError.position`。
- **多字段搜索**：默认只搜文件名（旧语义）；调用方提供了 `getFields(item)` 时才按字段搜索，例如文件浏览器可传 `{ filename, tags, folder_path }`。

解析预算沿用契约层默认值：512 字符、32 个词项、8 层括号，超出即报错而不是让长输入拖垮布局。

## 接入方式

在消费方插件 `package.json` 的 `dsh.client` 中声明：

```json
{
  "dsh": {
    "client": {
      "inject": ["@folio/base-ui-kit", "@folio/base-collection-ui"],
      "external": ["@folio/base-ui-kit", "@folio/base-collection-ui"]
    }
  }
}
```

随后即可直接从 `@folio/base-collection-ui/client` 导入组件、Hook 与工具函数。
