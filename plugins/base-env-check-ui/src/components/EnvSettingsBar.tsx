import * as React from 'react'
import { FolioButton, FolioInput } from '@folio/base-ui-kit/client'
import type { EnvCheckSettings } from '@folio/base-contract'

export interface EnvSettingsBarProps {
  readonly settings: EnvCheckSettings
  readonly saving: boolean
  readonly onSave: (patch: Partial<EnvCheckSettings>) => void
}

const TIMEOUT_OPTIONS = [1500, 3000, 4000, 6000, 10_000]

export function EnvSettingsBar({ settings, saving, onSave }: EnvSettingsBarProps): React.ReactElement {
  const [mirror, setMirror] = React.useState(settings.mirrorPrefix)
  const [timeout, setTimeoutMs] = React.useState(settings.probeTimeoutMs)
  const [showOptional, setShowOptional] = React.useState(settings.showOptional)

  React.useEffect(() => {
    setMirror(settings.mirrorPrefix)
    setTimeoutMs(settings.probeTimeoutMs)
    setShowOptional(settings.showOptional)
  }, [settings.mirrorPrefix, settings.probeTimeoutMs, settings.showOptional])

  return (
    <div className="grid gap-2 border-b border-border bg-muted/40 px-3 py-2.5 text-xs">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">
            下载镜像前缀（留空直连；同时用于 GitHub API 与资产地址）
          </span>
          <FolioInput
            size="sm"
            value={mirror}
            placeholder="https://ghproxy.example/"
            onChange={event => setMirror(event.target.value)}
            spellCheck={false}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground">单项探测超时</span>
          <select
            className="h-8 rounded-md border border-border bg-background px-2 text-xs"
            value={timeout}
            onChange={event => setTimeoutMs(Number(event.target.value))}
          >
            {TIMEOUT_OPTIONS.map(value => (
              <option key={value} value={value}>
                {value >= 1000 ? `${value / 1000} 秒` : `${value} 毫秒`}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={showOptional}
          onChange={event => setShowOptional(event.target.checked)}
        />
        <span className="text-muted-foreground">
          显示可选依赖（例如与 HTTP 通道二选一的 es.exe）
        </span>
      </label>

      <div className="flex justify-end">
        <FolioButton
          size="sm"
          variant="primary"
          disabled={saving}
          onClick={() => onSave({ mirrorPrefix: mirror, probeTimeoutMs: timeout, showOptional })}
        >
          {saving ? '保存中…' : '保存设置'}
        </FolioButton>
      </div>
    </div>
  )
}
