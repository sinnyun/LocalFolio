import * as React from 'react'
import {
  ArrowRightLeft,
  CheckSquare,
  FilePlus2,
  Pencil,
  Plus,
  Search,
  Square,
  Trash2,
} from 'lucide-react'
import {
  Badge,
  Button,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  toast,
  TabsList,
  TabsTrigger,
} from '@folio/base-ui-kit/client'
import type { MaterialCatalogBinding } from '@folio/base-contract/material-forms'
import type {
  MaterialDataScope,
  MaterialFieldCategory,
  MaterialOptionItem,
  MaterialTemplateItem,
} from '@folio/base-contract/materials'

function reportError(error: unknown) { toast({title:'操作失败',description:error instanceof Error?error.message:String(error),tone:'danger'}) }

export const CATEGORY_LABELS: Record<MaterialFieldCategory, string> = {
  title: '常用标题',
  material: '材质',
  craft: '工艺',
  size: '尺寸',
  quantity: '数量',
  note: '备注',
}

export const ALL_CATEGORIES: readonly MaterialFieldCategory[] = [
  'material',
  'craft',
  'size',
  'quantity',
  'note',
  'title',
]

export interface MaterialDataToolbarProps {
  subTab: 'options' | 'templates'
  setSubTab: React.Dispatch<React.SetStateAction<'options' | 'templates'>>
  optionCount: number
  templateCount: number
  categoryFilter: 'all' | MaterialFieldCategory
  setCategoryFilter: React.Dispatch<React.SetStateAction<'all' | MaterialFieldCategory>>
  query: string
  setQuery: React.Dispatch<React.SetStateAction<string>>
  selectedOptionCount: number
  selectedTemplateCount: number
  onBatchDeleteOptions: () => Promise<void>
  onBatchDeleteTemplates: () => Promise<void>
  openAddOption: () => void
  openAddTemplate: () => void
}

export function MaterialDataToolbar({
  subTab,
  setSubTab,
  optionCount,
  templateCount,
  categoryFilter,
  setCategoryFilter,
  query,
  setQuery,
  selectedOptionCount,
  selectedTemplateCount,
  onBatchDeleteOptions,
  onBatchDeleteTemplates,
  openAddOption,
  openAddTemplate,
}: MaterialDataToolbarProps): React.ReactElement {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-4 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={subTab} onValueChange={v => setSubTab(v as 'options' | 'templates')}>
          <TabsList className="h-7">
            <TabsTrigger value="options" data-lf-data-tab-options="" className="text-xs">
              快捷字段选项表 ({optionCount})
            </TabsTrigger>
            <TabsTrigger value="templates" data-lf-data-tab-templates="" className="text-xs">
              物料模板表 ({templateCount})
            </TabsTrigger>
          </TabsList>
        </Tabs>

        {subTab === 'options' ? (
          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              variant={categoryFilter === 'all' ? 'secondary' : 'ghost'}
              size="sm"
              className="h-6 px-2 text-[11px]"
              onClick={() => setCategoryFilter('all')}
            >
              全部
            </Button>
            {ALL_CATEGORIES.map(cat => (
              <Button
                key={cat}
                type="button"
                variant={categoryFilter === cat ? 'secondary' : 'ghost'}
                size="sm"
                className="h-6 px-2 text-[11px]"
                onClick={() => setCategoryFilter(cat)}
              >
                {CATEGORY_LABELS[cat]}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-2">
        <div className="relative w-52">
          <Search
            size={13}
            className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="搜索物料数据..."
            className="h-7 pl-7 text-xs"
          />
        </div>

        {subTab === 'options' ? (
          <>
            {selectedOptionCount > 0 ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="h-7 text-xs"
                onClick={() => void onBatchDeleteOptions().catch(reportError)}
              >
                <Trash2 size={12} className="mr-1" />
                批量删除 ({selectedOptionCount})
              </Button>
            ) : null}
            <Button
              type="button"
              variant="default"
              size="sm"
              data-lf-data-add-option=""
              className="h-7 text-xs"
              onClick={openAddOption}
            >
              <Plus size={12} className="mr-1" />
              新增选项
            </Button>
          </>
        ) : (
          <>
            {selectedTemplateCount > 0 ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="h-7 text-xs"
                onClick={() => void onBatchDeleteTemplates().catch(reportError)}
              >
                <Trash2 size={12} className="mr-1" />
                批量删除 ({selectedTemplateCount})
              </Button>
            ) : null}
            <Button
              type="button"
              variant="default"
              size="sm"
              data-lf-data-add-template=""
              className="h-7 text-xs"
              onClick={openAddTemplate}
            >
              <Plus size={12} className="mr-1" />
              新增模板
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

export interface MaterialOptionTableProps {
  options: readonly MaterialOptionItem[]
  selectedIds: Set<string>
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<string>>>
  scope: MaterialDataScope
  activeProject: MaterialCatalogBinding['activeProject']
  copyOption: MaterialCatalogBinding['copyOption']
  deleteOptions: MaterialCatalogBinding['deleteOptions']
  openEditOption: (item: MaterialOptionItem) => void
  toggleOptionSelect: (id: string) => void
}

export function MaterialOptionTable({
  options,
  selectedIds,
  setSelectedIds,
  scope,
  activeProject,
  copyOption,
  deleteOptions,
  openEditOption,
  toggleOptionSelect,
}: MaterialOptionTableProps): React.ReactElement {
  return (
    <div className="rounded-md border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <button
                type="button"
                aria-label="全选选项"
                onClick={() => {
                  if (selectedIds.size === options.length) {
                    setSelectedIds(new Set())
                  } else {
                    setSelectedIds(new Set(options.map(o => o.id)))
                  }
                }}
                className="flex items-center justify-center text-muted-foreground"
              >
                {options.length > 0 && selectedIds.size === options.length ? (
                  <CheckSquare size={14} className="text-primary" />
                ) : (
                  <Square size={14} />
                )}
              </button>
            </TableHead>
            <TableHead className="w-24 text-xs">分类</TableHead>
            <TableHead className="text-xs">快捷值</TableHead>
            <TableHead className="text-xs">说明备注</TableHead>
            <TableHead className="w-44 text-right text-xs">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {options.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5} className="py-8 text-center text-xs text-muted-foreground">
                {scope === 'project'
                  ? '当前项目暂无自定义选项，可从默认数据复制或点击「新增选项」'
                  : '暂无匹配选项'}
              </TableCell>
            </TableRow>
          ) : (
            options.map(item => (
              <TableRow key={item.id} data-lf-option-row={item.id}>
                <TableCell>
                  <button
                    type="button"
                    onClick={() => toggleOptionSelect(item.id)}
                    aria-label={`选择 ${item.value}`}
                    className="flex items-center justify-center text-muted-foreground"
                  >
                    {selectedIds.has(item.id) ? (
                      <CheckSquare size={14} className="text-primary" />
                    ) : (
                      <Square size={14} />
                    )}
                  </button>
                </TableCell>
                <TableCell>
                  <Badge variant="outline" className="text-[10px]">
                    {CATEGORY_LABELS[item.category]}
                  </Badge>
                </TableCell>
                <TableCell className="text-xs font-medium">{item.value}</TableCell>
                <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                  {item.description || '—'}
                </TableCell>
                <TableCell className="text-right">
                  <div className="inline-flex items-center justify-end gap-1">
                    {activeProject ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-1.5 text-[11px]"
                        title={scope === 'default' ? '复制到当前项目' : '提升为全局默认'}
                        onClick={() =>
                          void copyOption(
                            item.id,
                            scope,
                            scope === 'default' ? 'project' : 'default',
                          ).catch(reportError)
                        }
                      >
                        <ArrowRightLeft size={11} className="mr-1" />
                        {scope === 'default' ? '复制到项目' : '设为默认'}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="h-6 w-6"
                      title="编辑"
                      onClick={() => openEditOption(item)}
                    >
                      <Pencil size={12} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="h-6 w-6 text-destructive hover:text-destructive"
                      title="删除"
                      onClick={() => void deleteOptions(scope, [item.id]).catch(reportError)}
                    >
                      <Trash2 size={12} />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  )
}

export interface MaterialTemplateTableProps {
  templates: readonly MaterialTemplateItem[]
  selectedIds: Set<string>
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<string>>>
  scope: MaterialDataScope
  activeProject: MaterialCatalogBinding['activeProject']
  templateActionEnabled: boolean
  templateActionLabel: string
  copyTemplate: MaterialCatalogBinding['copyTemplate']
  deleteTemplates: MaterialCatalogBinding['deleteTemplates']
  openEditTemplate: (tpl: MaterialTemplateItem) => void
  toggleTemplateSelect: (id: string) => void
  onApplyTemplate: (tpl: MaterialTemplateItem) => Promise<void>
}

export function MaterialTemplateTable({
  templates,
  selectedIds,
  setSelectedIds,
  scope,
  activeProject,
  templateActionEnabled,
  templateActionLabel,
  copyTemplate,
  deleteTemplates,
  openEditTemplate,
  toggleTemplateSelect,
  onApplyTemplate,
}: MaterialTemplateTableProps): React.ReactElement {
  return (
    <div className="rounded-md border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <button
                type="button"
                aria-label="全选模板"
                onClick={() => {
                  if (selectedIds.size === templates.length) {
                    setSelectedIds(new Set())
                  } else {
                    setSelectedIds(new Set(templates.map(t => t.id)))
                  }
                }}
                className="flex items-center justify-center text-muted-foreground"
              >
                {templates.length > 0 && selectedIds.size === templates.length ? (
                  <CheckSquare size={14} className="text-primary" />
                ) : (
                  <Square size={14} />
                )}
              </button>
            </TableHead>
            <TableHead className="text-xs">模板名称</TableHead>
            <TableHead className="text-xs">默认标题</TableHead>
            <TableHead className="text-xs">材质</TableHead>
            <TableHead className="text-xs">工艺</TableHead>
            <TableHead className="text-xs">尺寸</TableHead>
            <TableHead className="text-xs">数量</TableHead>
            <TableHead className="text-xs">备注</TableHead>
            <TableHead className="w-52 text-right text-xs">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {templates.length === 0 ? (
            <TableRow>
              <TableCell colSpan={9} className="py-8 text-center text-xs text-muted-foreground">
                {scope === 'project'
                  ? '当前项目暂无自定义模板，可从默认数据复制或点击「新增模板」'
                  : '暂无匹配模板'}
              </TableCell>
            </TableRow>
          ) : (
            templates.map(tpl => (
              <TableRow key={tpl.id} data-lf-template-row={tpl.id}>
                <TableCell>
                  <button
                    type="button"
                    onClick={() => toggleTemplateSelect(tpl.id)}
                    aria-label={`选择模板 ${tpl.name}`}
                    className="flex items-center justify-center text-muted-foreground"
                  >
                    {selectedIds.has(tpl.id) ? (
                      <CheckSquare size={14} className="text-primary" />
                    ) : (
                      <Square size={14} />
                    )}
                  </button>
                </TableCell>
                <TableCell className="text-xs font-semibold">{tpl.name}</TableCell>
                <TableCell className="text-xs">{tpl.title || '—'}</TableCell>
                <TableCell className="text-xs">{tpl.material || '—'}</TableCell>
                <TableCell className="text-xs">{tpl.craft || '—'}</TableCell>
                <TableCell className="text-xs">{tpl.size || '—'}</TableCell>
                <TableCell className="text-xs">{tpl.quantity || '—'}</TableCell>
                <TableCell className="max-w-44 truncate text-xs text-muted-foreground">
                  {tpl.note || '—'}
                </TableCell>
                <TableCell className="text-right">
                  <div className="inline-flex items-center justify-end gap-1">
                    {templateActionEnabled ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 px-1.5 text-[11px]"
                        title={templateActionLabel}
                        onClick={() => void onApplyTemplate(tpl).catch(reportError)}
                      >
                        <FilePlus2 size={11} className="mr-1" />
                        应用
                      </Button>
                    ) : null}
                    {activeProject ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-1.5 text-[11px]"
                        onClick={() =>
                          void copyTemplate(
                            tpl.id,
                            scope,
                            scope === 'default' ? 'project' : 'default',
                          ).catch(reportError)
                        }
                      >
                        {scope === 'default' ? '复制到项目' : '设为默认'}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="h-6 w-6"
                      onClick={() => openEditTemplate(tpl)}
                    >
                      <Pencil size={12} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="h-6 w-6 text-destructive hover:text-destructive"
                      onClick={() => void deleteTemplates(scope, [tpl.id]).catch(reportError)}
                    >
                      <Trash2 size={12} />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  )
}
