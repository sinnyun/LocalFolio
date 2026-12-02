import * as React from 'react'
import { BookmarkPlus, Search } from 'lucide-react'
import { formatMaterialSpec } from '@folio/base-contract/material-forms'
import type { MaterialTemplateItem } from '@folio/base-contract/materials'
import { Badge, Button, Input } from '@folio/base-ui-kit/client'
import { useTraceDrawContext } from '../context.js'
import { BatchTemplateView } from './BatchTemplateView.js'
import { StylePickerBar } from './StylePickerBar.js'

type FilterKind = 'all' | 'catalog' | 'custom'

export function TemplatePluginView({ categoryId }: { readonly categoryId: string }): React.ReactElement {
  const {
    forms,
    tableEditor,
    status,
    executable,
    catalog,
    catalogActions,
    activeStyle,
    variableValues,
    setVariableValue,
    setManyVariableValues,
    hiddenVariables,
    setVariableHidden,
    busy,
    fire,
    writeStyleTemplate,
  } = useTraceDrawContext()

  const [query, setQuery] = React.useState('')
  const [filterKind, setFilterKind] = React.useState<FilterKind>('all')
  const [managing, setManaging] = React.useState(false)
  const [batch, setBatch] = React.useState(false)
  const [batchVisited, setBatchVisited] = React.useState(false)

  const variables = activeStyle?.variables ?? []
  const hasCatalogVars = React.useMemo(
    () => variables.some(v => v.catalogCategory !== null || v.label === '规格'),
    [variables],
  )

  const filteredVariables = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return variables.filter(v => {
      if (filterKind === 'catalog' && v.catalogCategory === null && v.label !== '规格') return false
      if (filterKind === 'custom' && (v.catalogCategory !== null || v.label === '规格')) return false
      if (!q) return true
      return v.label.toLowerCase().includes(q) || v.key.toLowerCase().includes(q)
    })
  }, [variables, filterKind, query])

  const applyMaterialTemplate = (template: MaterialTemplateItem) => {
    const title = template.title || template.name
    const spec = formatMaterialSpec({
      material: template.material,
      craft: template.craft,
      size: template.size,
      quantity: template.quantity,
      note: template.note,
    })
    setManyVariableValues({
      标题: title,
      物料标题: title,
      材质: template.material,
      工艺: template.craft,
      尺寸: template.size,
      数量: template.quantity,
      备注: template.note,
      规格: spec,
    })
    setManaging(false)
  }

  const buildPayloadValues = (): Record<string, string | null> => {
    const out: Record<string, string | null> = {}
    for (const v of variables) {
      if (hiddenVariables[v.key]) {
        out[v.key] = null
      } else {
        const raw = variableValues[v.label]
        out[v.key] = raw !== undefined ? raw : v.defaultValue
      }
    }
    return out
  }

  const syncSpecFromFields = () => {
    const spec = formatMaterialSpec({
      material: variableValues['材质'] ?? '',
      craft: variableValues['工艺'] ?? '',
      size: variableValues['尺寸'] ?? '',
      quantity: variableValues['数量'] ?? '',
      note: variableValues['备注'] ?? '',
    })
    if (spec) setVariableValue('规格', spec)
  }

  if (managing) {
    return (
      <div className="space-y-4">
        <div className="flex justify-end">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setManaging(false)}>
            返回模板填写
          </Button>
        </div>
        <forms.DataManager
          binding={{
            ...catalogActions,
            activeProject: null,
            catalog,
            dataScopeDefault: 'default',
            onBack: () => setManaging(false),
            templateAction: {
              label: '套用到变量',
              enabled: true,
              run: async template => applyMaterialTemplate(template),
            },
          }}
        />
      </div>
    )
  }

  const selectClass = 'block h-9 rounded-md border bg-background px-2 text-sm'

  return (
    <div className="space-y-4" data-lf-tracedraw-plugin={`template-${categoryId}`}>
      <StylePickerBar tabKey={categoryId} categoryId={categoryId} />
      {tableEditor && activeStyle && (
        <div className="flex gap-2" role="group" aria-label="生成方式">
          <Button type="button" size="sm" aria-pressed={!batch} variant={batch ? 'outline' : 'default'} onClick={() => setBatch(false)}>单份填写</Button>
          <Button type="button" size="sm" aria-pressed={batch} variant={batch ? 'default' : 'outline'} onClick={() => {
            setBatch(true)
            setBatchVisited(true)
          }}>批量生成</Button>
        </div>
      )}
      {batchVisited && tableEditor && activeStyle && (
        <div hidden={!batch}>
          <BatchTemplateView style={activeStyle} defaults={buildPayloadValues()} editor={tableEditor}
            canGenerate={status.connection.state === 'connected'} />
        </div>
      )}
      <div hidden={batch && Boolean(tableEditor && activeStyle)} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input
              aria-label="筛选变量"
              className="h-8 w-44 pl-7 text-xs"
              placeholder="筛选变量名称…"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </div>
          <Button
            type="button"
            size="sm"
            variant={filterKind === 'all' ? 'default' : 'outline'}
            onClick={() => setFilterKind('all')}
          >
            全部 ({variables.length})
          </Button>
          <Button
            type="button"
            size="sm"
            variant={filterKind === 'catalog' ? 'default' : 'outline'}
            onClick={() => setFilterKind('catalog')}
          >
            词库变量
          </Button>
          <Button
            type="button"
            size="sm"
            variant={filterKind === 'custom' ? 'default' : 'outline'}
            onClick={() => setFilterKind('custom')}
          >
            自定义变量
          </Button>
        </div>

        {hasCatalogVars ? (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="物料模板"
              className={selectClass}
              value=""
              disabled={busy}
              onChange={e => {
                const [, id] = e.target.value.split(':')
                const row = catalog.defaultTemplates.find(t => t.id === id)
                if (row) applyMaterialTemplate(row)
              }}
            >
              <option value="">套用全局物料模板…</option>
              {catalog.defaultTemplates.map(t => (
                <option key={t.id} value={`default:${t.id}`}>
                  {t.name}
                </option>
              ))}
            </select>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setManaging(true)}>
              物料数据管理
            </Button>
          </div>
        ) : null}
      </div>

      {!activeStyle ? (
        <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
          请先在上方选择一个样式组，系统会自动解析其中的 <code>$变量</code> 图层并生成对应表单。
        </div>
      ) : filteredVariables.length === 0 ? (
        <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
          {variables.length === 0
            ? '当前样式组内没有命名以 $ 开头的变量图层；直接写入将 100% 无损保留所有静态图形与文字。'
            : '没有匹配当前筛选条件的变量。'}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2" data-lf-tracedraw-var-form="">
          {filteredVariables.map(v => {
            const isHidden = Boolean(hiddenVariables[v.key])
            const currentVal = variableValues[v.label] ?? v.defaultValue
            const catOptions = v.catalogCategory
              ? catalog.defaultOptions.filter(o => o.category === v.catalogCategory)
              : []
            const matchingPills = catOptions.filter(o => {
              const needle = currentVal.trim().toLowerCase()
              return !needle || o.value.toLowerCase().includes(needle) || o.label.toLowerCase().includes(needle)
            })

            return (
              <div key={v.key} className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      aria-label={`显示 ${v.label}`}
                      checked={!isHidden}
                      disabled={busy}
                      onChange={e => setVariableHidden(v.key, !e.target.checked)}
                    />
                    <span>{v.label}</span>
                    <code className="rounded bg-muted px-1 text-[10px] text-muted-foreground">{v.key}</code>
                  </label>
                  <Badge variant="outline" className="text-[10px]">
                    {v.align}/{v.verticalAlign} · {v.sizePt}pt
                  </Badge>
                </div>

                <div className="flex items-center gap-1.5">
                  <Input
                    aria-label={v.label}
                    value={currentVal}
                    placeholder={v.defaultValue || `输入${v.label}`}
                    disabled={busy || isHidden}
                    onChange={e => setVariableValue(v.label, e.target.value)}
                  />
                  {v.catalogCategory ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      title="存入全局词库"
                      disabled={busy || isHidden || !currentVal.trim()}
                      onClick={() =>
                        fire(() =>
                          catalogActions.upsertOption({
                            scope: 'default',
                            category: v.catalogCategory!,
                            value: currentVal.trim(),
                          }),
                        )
                      }
                    >
                      <BookmarkPlus size={13} />
                    </Button>
                  ) : null}
                  {v.label === '规格' ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy || isHidden}
                      onClick={syncSpecFromFields}
                    >
                      组合生成
                    </Button>
                  ) : null}
                </div>

                {v.catalogCategory && catOptions.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      aria-label={`${v.label}词库筛选`}
                      className="h-7 rounded border bg-background px-1.5 text-[11px] text-muted-foreground"
                      value=""
                      disabled={busy || isHidden}
                      onChange={e => {
                        if (e.target.value) setVariableValue(v.label, e.target.value)
                      }}
                    >
                      <option value="">从词库选择 ({matchingPills.length})…</option>
                      {matchingPills.map(opt => (
                        <option key={opt.id} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    {matchingPills.slice(0, 4).map(opt => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={busy || isHidden}
                        onClick={() => setVariableValue(v.label, opt.value)}
                        className="rounded border bg-muted/40 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:border-primary hover:text-foreground"
                      >
                        {opt.value}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={busy || !activeStyle || !executable.trim()}
          onClick={() => fire(() => writeStyleTemplate('new', activeStyle!.id, buildPayloadValues()))}
        >
          {busy ? '正在写入…' : '新建空白页并写入（100% 无损）'}
        </Button>
        <Button
          variant="outline"
          disabled={busy || !activeStyle || !executable.trim()}
          onClick={() => fire(() => writeStyleTemplate('update', activeStyle!.id, buildPayloadValues()))}
        >
          原地更新当前空白页文字
        </Button>
      </div>
      </div>
    </div>
  )
}
