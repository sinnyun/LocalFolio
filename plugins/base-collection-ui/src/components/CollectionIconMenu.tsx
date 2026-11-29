import * as React from 'react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  cn,
} from '@folio/base-ui-kit/client'
import type { LucideIcon } from 'lucide-react'

export interface CollectionMenuOption<TValue extends string = string> {
  readonly value: TValue
  readonly label: string
  /** 菜单项左侧图标；缺省时只显示单选指示点。 */
  readonly icon?: LucideIcon
}

export interface CollectionIconMenuProps<TValue extends string = string> {
  /** 触发按钮上的固定图标，不随选中项变化。 */
  readonly icon: LucideIcon
  /** 控件语义名，用于 title 与无障碍标签：`${label}：${当前值}`。 */
  readonly label: string
  readonly value: TValue
  readonly onChange: (value: TValue) => void
  readonly options: readonly CollectionMenuOption<TValue>[]
  /** 菜单顶部说明，缺省等于 `label`。 */
  readonly menuLabel?: string
  /**
   * 高亮态。缺省按「当前值不等于第一个选项」推断，
   * 让首个选项自然成为默认值（不分组 / 全部类型 / 默认排序）。
   */
  readonly active?: boolean
  readonly align?: 'start' | 'center' | 'end'
  readonly dataAttr?: Record<string, string>
  readonly className?: string
}

/**
 * 工具栏里的图标下拉：一个尺寸与四视图按钮一致的图标按钮，
 * 点开后是单选菜单。用于把「类型筛选 / 分组方式 / 排序依据」这类
 * 文本下拉收敛成图标 + 菜单，节省横向空间并保持视觉一致。
 */
export function CollectionIconMenu<TValue extends string = string>({
  icon: Icon,
  label,
  value,
  onChange,
  options,
  menuLabel,
  active,
  align = 'end',
  dataAttr,
  className,
}: CollectionIconMenuProps<TValue>): React.ReactElement {
  const current = options.find(option => option.value === value)
  const currentLabel = current?.label ?? label
  const highlighted = active ?? (options.length > 0 && value !== options[0]!.value)
  const accessibleLabel = `${label}：${currentLabel}`

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={accessibleLabel}
          title={accessibleLabel}
          className={cn(
            'shrink-0',
            highlighted && 'bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary',
            className,
          )}
          {...dataAttr}
        >
          <Icon size={13} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="pointer-events-auto min-w-40">
        <DropdownMenuLabel className="text-[11px] font-normal text-muted-foreground">
          {menuLabel ?? label}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={next => onChange(next as TValue)}>
          {options.map(option => {
            const OptionIcon = option.icon
            return (
              <DropdownMenuRadioItem key={option.value} value={option.value} className="gap-2 text-xs">
                {OptionIcon ? (
                  <OptionIcon size={13} aria-hidden className="text-muted-foreground" />
                ) : null}
                <span className="truncate">{option.label}</span>
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
