import * as React from 'react'
import { ArrowLeft, RotateCcw } from 'lucide-react'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FolioSwitch,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsList,
  TabsTrigger,
  toast,
} from '@folio/base-ui-kit/client'
import type { MaterialCatalogBinding } from '@folio/base-contract/material-forms'
import type {
  MaterialDataScope,
  MaterialFieldCategory,
  MaterialOptionItem,
  MaterialTemplateItem,
} from '@folio/base-contract/materials'
import {
  ALL_CATEGORIES,
  CATEGORY_LABELS,
  MaterialDataToolbar,
  MaterialOptionTable,
  MaterialTemplateTable,
} from './MaterialDataManagerSections.js'

export function MaterialDataManager({ binding }: { readonly binding: MaterialCatalogBinding }): React.ReactElement {
  const {
    activeProject,
    catalog,
    dataScopeDefault,
    onBack,
    templateAction,
    upsertOption,
    deleteOptions,
    copyOption,
    upsertTemplate,
    deleteTemplates,
    copyTemplate,
    resetCatalogDefaults,
  } = binding

  const [scope, setScope] = React.useState<MaterialDataScope>(
    activeProject ? dataScopeDefault : 'default',
  )
  const [subTab, setSubTab] = React.useState<'options' | 'templates'>('options')
  const [categoryFilter, setCategoryFilter] = React.useState<'all' | MaterialFieldCategory>('all')
  const [query, setQuery] = React.useState('')
  const [selectedOptionIds, setSelectedOptionIds] = React.useState<Set<string>>(() => new Set())
  const [selectedTemplateIds, setSelectedTemplateIds] = React.useState<Set<string>>(() => new Set())

  const [optionDialogOpen, setOptionDialogOpen] = React.useState(false)
  const [editingOption, setEditingOption] = React.useState<MaterialOptionItem | null>(null)
  const [optCategory, setOptCategory] = React.useState<MaterialFieldCategory>('material')
  const [optValue, setOptValue] = React.useState('')
  const [optDesc, setOptDesc] = React.useState('')

  const [templateDialogOpen, setTemplateDialogOpen] = React.useState(false)
  const [editingTemplate, setEditingTemplate] = React.useState<MaterialTemplateItem | null>(null)
  const [tplName, setTplName] = React.useState('')
  const [tplTitle, setTplTitle] = React.useState('')
  const [tplMaterial, setTplMaterial] = React.useState('')
  const [tplCraft, setTplCraft] = React.useState('')
  const [tplSize, setTplSize] = React.useState('')
  const [tplQuantity, setTplQuantity] = React.useState('')
  const [tplNote, setTplNote] = React.useState('')
  const [tplShowProject, setTplShowProject] = React.useState(false)

  const reportError = (error: unknown) => toast({title:'操作失败',description:error instanceof Error?error.message:String(error),tone:'danger'})
  React.useEffect(()=>{
    setSelectedOptionIds(new Set()); setSelectedTemplateIds(new Set())
    setOptionDialogOpen(false); setTemplateDialogOpen(false)
    if(!activeProject)setScope('default')
  },[activeProject?.id])

  const currentOptions =
    scope === 'default' ? catalog.defaultOptions : catalog.projectOptions
  const currentTemplates =
    scope === 'default' ? catalog.defaultTemplates : catalog.projectTemplates

  const filteredOptions = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return currentOptions.filter(item => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false
      if (!q) return true
      return (
        item.value.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        CATEGORY_LABELS[item.category].includes(q)
      )
    })
  }, [currentOptions, categoryFilter, query])

  const filteredTemplates = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return currentTemplates
    return currentTemplates.filter(tpl =>
      [tpl.name, tpl.title, tpl.material, tpl.craft, tpl.size, tpl.quantity, tpl.note]
        .join(' ')
        .toLowerCase()
        .includes(q),
    )
  }, [currentTemplates, query])

  const openAddOption = () => {
    setEditingOption(null)
    setOptCategory(categoryFilter === 'all' ? 'material' : categoryFilter)
    setOptValue('')
    setOptDesc('')
    setOptionDialogOpen(true)
  }

  const openEditOption = (item: MaterialOptionItem) => {
    setEditingOption(item)
    setOptCategory(item.category)
    setOptValue(item.value)
    setOptDesc(item.description)
    setOptionDialogOpen(true)
  }

  const submitOption = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!optValue.trim()) return
    await upsertOption({
      scope,
      id: editingOption?.id,
      category: optCategory,
      value: optValue.trim(),
      label: optValue.trim(),
      description: optDesc.trim(),
    })
    setOptionDialogOpen(false)
    toast({ title: editingOption ? '物料选项已更新' : '已添加物料选项', tone: "success" })
  }

  const openAddTemplate = () => {
    setEditingTemplate(null)
    setTplName('')
    setTplTitle('')
    setTplMaterial('')
    setTplCraft('')
    setTplSize('')
    setTplQuantity('')
    setTplNote('')
    setTplShowProject(false)
    setTemplateDialogOpen(true)
  }

  const openEditTemplate = (tpl: MaterialTemplateItem) => {
    setEditingTemplate(tpl)
    setTplName(tpl.name)
    setTplTitle(tpl.title)
    setTplMaterial(tpl.material)
    setTplCraft(tpl.craft)
    setTplSize(tpl.size)
    setTplQuantity(tpl.quantity)
    setTplNote(tpl.note)
    setTplShowProject(tpl.showProjectName)
    setTemplateDialogOpen(true)
  }

  const submitTemplate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!tplName.trim()) return
    await upsertTemplate({
      scope,
      id: editingTemplate?.id,
      name: tplName.trim(),
      title: tplTitle.trim(),
      material: tplMaterial.trim(),
      craft: tplCraft.trim(),
      size: tplSize.trim(),
      quantity: tplQuantity.trim(),
      note: tplNote.trim(),
      showProjectName: tplShowProject,
    })
    setTemplateDialogOpen(false)
    toast({ title: editingTemplate ? '物料模板已更新' : '已添加物料模板', tone: "success" })
  }

  const toggleOptionSelect = (id: string) => {
    setSelectedOptionIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleTemplateSelect = (id: string) => {
    setSelectedTemplateIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleBatchDeleteOptions = async () => {
    const ids = Array.from(selectedOptionIds)
    if (ids.length === 0) return
    await deleteOptions(scope, ids)
    setSelectedOptionIds(new Set())
    toast({ title: `已删除 ${ids.length} 条选项`, tone: "success" })
  }

  const handleBatchDeleteTemplates = async () => {
    const ids = Array.from(selectedTemplateIds)
    if (ids.length === 0) return
    await deleteTemplates(scope, ids)
    setSelectedTemplateIds(new Set())
    toast({ title: `已删除 ${ids.length} 个模板`, tone: "success" })
  }

  const handleApplyTemplate = async (template: MaterialTemplateItem) => { await templateAction?.run(template) }

  return (
    <div data-lf-data-manager="" className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* 顶部栏 */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b bg-background px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={onBack}
          >
            <ArrowLeft size={13} className="mr-1" />
            返回
          </Button>
          <h2 className="text-sm font-semibold">物料数据表格管理</h2>
          {activeProject ? (
            <Badge variant="outline" className="text-[11px]">
              当前项目：{activeProject.name}
            </Badge>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <Tabs
            value={scope}
            onValueChange={v => {
              setScope(v as MaterialDataScope)
              setSelectedOptionIds(new Set())
              setSelectedTemplateIds(new Set())
            }}
          >
            <TabsList className="h-8">
              <TabsTrigger value="default" data-lf-data-scope-default="" className="text-xs">
                默认数据（全局）
              </TabsTrigger>
              <TabsTrigger
                value="project"
                data-lf-data-scope-project=""
                disabled={!activeProject}
                className="text-xs"
              >
                项目数据（当前项目）
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {scope === 'default' ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              onClick={() => void resetCatalogDefaults().catch(reportError)}
            >
              <RotateCcw size={12} className="mr-1" />
              恢复默认数据
            </Button>
          ) : null}
        </div>
      </header>

      {/* 二级切换与筛选工具条 */}
      <MaterialDataToolbar
        subTab={subTab}
        setSubTab={setSubTab}
        optionCount={currentOptions.length}
        templateCount={currentTemplates.length}
        categoryFilter={categoryFilter}
        setCategoryFilter={setCategoryFilter}
        query={query}
        setQuery={setQuery}
        selectedOptionCount={selectedOptionIds.size}
        selectedTemplateCount={selectedTemplateIds.size}
        onBatchDeleteOptions={handleBatchDeleteOptions}
        onBatchDeleteTemplates={handleBatchDeleteTemplates}
        openAddOption={openAddOption}
        openAddTemplate={openAddTemplate}
      />

      {/* 数据表格区 */}
      <div className="flex-1 overflow-auto p-4">
        {subTab === 'options' ? (
          <MaterialOptionTable
            options={filteredOptions}
            selectedIds={selectedOptionIds}
            setSelectedIds={setSelectedOptionIds}
            scope={scope}
            activeProject={activeProject}
            copyOption={copyOption}
            deleteOptions={deleteOptions}
            openEditOption={openEditOption}
            toggleOptionSelect={toggleOptionSelect}
          />
        ) : (
          <MaterialTemplateTable
            templates={filteredTemplates}
            selectedIds={selectedTemplateIds}
            setSelectedIds={setSelectedTemplateIds}
            scope={scope}
            activeProject={activeProject}
            templateActionEnabled={Boolean(templateAction?.enabled)}
            templateActionLabel={templateAction?.label ?? '应用模板'}
            copyTemplate={copyTemplate}
            deleteTemplates={deleteTemplates}
            openEditTemplate={openEditTemplate}
            toggleTemplateSelect={toggleTemplateSelect}
            onApplyTemplate={handleApplyTemplate}
          />
        )}
      </div>

      {/* 新增/编辑选项弹窗 */}
      <Dialog open={optionDialogOpen} onOpenChange={setOptionDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingOption ? '编辑快捷物料选项' : '新增快捷物料选项'}</DialogTitle>
            <DialogDescription>
              所属作用域：{scope === 'default' ? '全局默认数据' : `项目数据（${activeProject?.name}）`}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={e => void submitOption(e).catch(reportError)} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">字段分类</label>
              <Select
                value={optCategory}
                onValueChange={v => setOptCategory(v as MaterialFieldCategory)}
              >
                <SelectTrigger className="h-8 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ALL_CATEGORIES.map(cat => (
                    <SelectItem key={cat} value={cat}>
                      {CATEGORY_LABELS[cat]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">选项内容</label>
              <Input
                value={optValue}
                onChange={e => setOptValue(e.target.value)}
                placeholder="例如：10mm 安迪板（雪弗板）"
                className="h-8 text-xs"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">说明备注（可选）</label>
              <Input
                value={optDesc}
                onChange={e => setOptDesc(e.target.value)}
                placeholder="例如：室内主展板常用基材"
                className="h-8 text-xs"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOptionDialogOpen(false)}>
                取消
              </Button>
              <Button type="submit">保存</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 新增/编辑模板弹窗 */}
      <Dialog open={templateDialogOpen} onOpenChange={setTemplateDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingTemplate ? '编辑物料模板' : '新增物料模板'}</DialogTitle>
            <DialogDescription>
              所属作用域：{scope === 'default' ? '全局默认数据' : `项目数据（${activeProject?.name}）`}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={e => void submitTemplate(e).catch(reportError)} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">模板名称 *</label>
                <Input
                  value={tplName}
                  onChange={e => setTplName(e.target.value)}
                  placeholder="如：签到处背景板"
                  className="h-8 text-xs"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">默认页面标题</label>
                <Input
                  value={tplTitle}
                  onChange={e => setTplTitle(e.target.value)}
                  placeholder="如：签到区背景板"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">材质</label>
                <Input
                  value={tplMaterial}
                  onChange={e => setTplMaterial(e.target.value)}
                  placeholder="如：10mm 安迪板"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">工艺</label>
                <Input
                  value={tplCraft}
                  onChange={e => setTplCraft(e.target.value)}
                  placeholder="如：高清UV直喷"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">尺寸</label>
                <Input
                  value={tplSize}
                  onChange={e => setTplSize(e.target.value)}
                  placeholder="如：400×300cm"
                  className="h-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">数量</label>
                <Input
                  value={tplQuantity}
                  onChange={e => setTplQuantity(e.target.value)}
                  placeholder="如：1 套"
                  className="h-8 text-xs"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">备注</label>
              <Input
                value={tplNote}
                onChange={e => setTplNote(e.target.value)}
                placeholder="如：需现场安装"
                className="h-8 text-xs"
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-xs">默认显示项目名称</span>
              <FolioSwitch
                checked={tplShowProject}
                onCheckedChange={v => setTplShowProject(Boolean(v))}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setTemplateDialogOpen(false)}>
                取消
              </Button>
              <Button type="submit">保存模板</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
