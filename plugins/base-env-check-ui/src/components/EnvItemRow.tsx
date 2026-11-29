import * as React from 'react'
import {
  Archive,
  Download,
  FileSearch,
  FolderOpen,
  Monitor,
  Palette,
  Pencil,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Wrench,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { FolioButton } from '@folio/base-ui-kit/client'
import type { EnvCustomItem, EnvItemCategory, EnvItemStatus } from '@folio/base-contract'
import {
  ENV_CATEGORY_LABELS,
  ENV_STATE_META,
  versionLine,
} from '../env-check-state.js'

const CATEGORY_ICONS: Record<EnvItemCategory, LucideIcon> = {
  archive: Archive,
  search: Search,
  media: FileSearch,
  material: Palette,
  system: Monitor,
  custom: Wrench,
}

function Badge({
  children,
  color,
  background,
  border,
}: {
  readonly children: React.ReactNode
  readonly color: string
  readonly background: string
  readonly border: string
}): React.ReactElement {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '1px 6px',
        borderRadius: 999,
        fontSize: 10,
        lineHeight: '16px',
        fontWeight: 600,
        color,
        background,
        border: `1px solid ${border}`,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  )
}

export interface EnvItemRowProps {
  readonly item: EnvItemStatus
  readonly busy: boolean
  readonly customRecord: EnvCustomItem | null
  readonly onInstall: (item: EnvItemStatus) => void
  readonly onImportLocal: (item: EnvItemStatus) => void
  readonly onConfigure: (item: EnvItemStatus) => void
  readonly onReveal: (item: EnvItemStatus) => void
  readonly onOpenHomepage: (item: EnvItemStatus) => void
  readonly onEditCustom: (item: EnvCustomItem) => void
  readonly onRemoveCustom: (item: EnvCustomItem) => void
}

export function EnvItemRow({
  item,
  busy,
  customRecord,
  onInstall,
  onImportLocal,
  onConfigure,
  onReveal,
  onOpenHomepage,
  onEditCustom,
  onRemoveCustom,
}: EnvItemRowProps): React.ReactElement {
  const meta = ENV_STATE_META[item.state]
  const Icon = CATEGORY_ICONS[item.category]
  const showInstall = item.canAutoInstall
  const installLabel =
    item.state === 'outdated' ? '一键升级' : item.state === 'ok' ? '重新安装' : '一键安装'

  return (
    <li
      data-lf-env-item={item.id}
      data-state={item.state}
      className="border-b border-border px-3 py-2.5 last:border-b-0"
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border text-muted-foreground"
        >
          <Icon size={14} />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[13px] font-semibold">{item.name}</span>
            <Badge color="var(--dsw-alias-label-secondary, #61666b)" background="transparent" border="var(--dsw-alias-border-l3, rgba(15,23,42,0.14))">
              {ENV_CATEGORY_LABELS[item.category]}
            </Badge>
            <span
              data-lf-env-state={item.state}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontSize: 10,
                fontWeight: 600,
                color: meta.color,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  background: meta.color,
                  boxShadow: `0 0 0 3px ${meta.background}`,
                }}
              />
              {meta.label}
            </span>
            {item.durationMs >= 800 ? (
              <span className="text-[10px] text-muted-foreground">{Math.round(item.durationMs)} ms</span>
            ) : null}
          </div>

          <div className="mt-0.5 truncate text-[11px] text-muted-foreground" title={item.description}>
            {item.description}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
            <span className="font-mono tabular-nums">{versionLine(item)}</span>
            {item.state === 'outdated' ? (
              <span style={{ color: ENV_STATE_META.outdated.color }}>建议升级</span>
            ) : null}
            {item.binaryPath ? (
              <button
                type="button"
                className="max-w-[280px] truncate text-left font-mono text-[10px] text-muted-foreground hover:underline"
                title={`${item.binaryPath}\n点击在资源管理器中定位`}
                onClick={() => onReveal(item)}
              >
                {item.binaryPath}
              </button>
            ) : null}
          </div>

          <div className="mt-1 text-[10px] leading-4 text-muted-foreground" title={item.detail}>
            {item.detail}
          </div>

          {item.requirements.length > 0 ? (
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <span className="text-[10px] text-muted-foreground">影响</span>
              {item.requirements.map(requirement => (
                <span
                  key={`${item.id}-${requirement.pluginId}-${requirement.label}`}
                  className="rounded border border-border px-1.5 py-px text-[10px] text-muted-foreground"
                  title={requirement.pluginId}
                >
                  {requirement.label}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
          {showInstall ? (
            <FolioButton
              size="sm"
              variant={item.state === 'ok' ? 'ghost' : 'primary'}
              disabled={busy}
              icon={busy ? <RefreshCw size={12} className="animate-spin" /> : <Download size={12} />}
              onClick={() => onInstall(item)}
            >
              {installLabel}
            </FolioButton>
          ) : null}
          {item.canImportLocal ? (
            <FolioButton
              size="sm"
              variant="ghost"
              disabled={busy}
              title="导入本地已下载的可执行文件"
              icon={<FolderOpen size={12} />}
              onClick={() => onImportLocal(item)}
            >
              导入
            </FolioButton>
          ) : null}
          {item.config && item.config.fields.length > 0 ? (
            <FolioButton
              size="sm"
              variant="ghost"
              disabled={busy}
              title="配置路径 / 通道 / 地址"
              icon={<Settings2 size={12} />}
              onClick={() => onConfigure(item)}
            >
              配置
            </FolioButton>
          ) : null}
          {item.homepage ? (
            <FolioButton
              size="sm"
              variant="ghost"
              disabled={busy}
              title={item.homepage}
              icon={<Download size={12} />}
              onClick={() => onOpenHomepage(item)}
            >
              下载页
            </FolioButton>
          ) : null}
          {item.custom && customRecord ? (
            <>
              <FolioButton
                size="icon"
                variant="ghost"
                aria-label="编辑自定义检测项"
                title="编辑"
                disabled={busy}
                icon={<Pencil size={12} />}
                onClick={() => onEditCustom(customRecord)}
              />
              <FolioButton
                size="icon"
                variant="ghost"
                aria-label="删除自定义检测项"
                title="删除"
                disabled={busy}
                icon={<Trash2 size={12} />}
                onClick={() => onRemoveCustom(customRecord)}
              />
            </>
          ) : null}
        </div>
      </div>
    </li>
  )
}
