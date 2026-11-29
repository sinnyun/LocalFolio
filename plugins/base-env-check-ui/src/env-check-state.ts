import * as React from 'react'
import { rpcCall, useFolioInvalidate } from '@folio/base-contract/rpc'
import type {
  EnvCheckSettings,
  EnvCustomItem,
  EnvCustomItemInput,
  EnvImportResult,
  EnvInstallResult,
  EnvItemCategory,
  EnvItemState,
  EnvItemStatus,
  EnvScanResult,
} from '@folio/base-contract'

export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const cast = error as { message?: unknown; code?: unknown }
    if (typeof cast.message === 'string' && cast.message) return cast.message
    if (typeof cast.code === 'string') return cast.code
  }
  return String(error)
}

export const ENV_CATEGORY_LABELS: Record<EnvItemCategory, string> = {
  archive: '归档',
  search: '搜索',
  media: '媒体',
  material: '物料',
  system: '系统',
  custom: '自定义',
}

interface StateMeta {
  readonly label: string
  readonly color: string
  readonly background: string
  readonly border: string
}

/**
 * 状态色不走 Tailwind 的具名色阶：这份面板插件的 CSS 由 base-ui-kit 统一生成，
 * 新增色阶类会不会被扫描到取决于构建时机；用语义化的固定色值最稳。
 */
export const ENV_STATE_META: Record<EnvItemState, StateMeta> = {
  ok: { label: '可用', color: '#15803d', background: 'rgba(22, 163, 74, 0.10)', border: 'rgba(22, 163, 74, 0.30)' },
  outdated: { label: '版本过低', color: '#b45309', background: 'rgba(217, 119, 6, 0.10)', border: 'rgba(217, 119, 6, 0.30)' },
  missing: { label: '未安装', color: '#b91c1c', background: 'rgba(220, 38, 38, 0.10)', border: 'rgba(220, 38, 38, 0.28)' },
  unknown: { label: '版本未知', color: '#0369a1', background: 'rgba(2, 132, 199, 0.10)', border: 'rgba(2, 132, 199, 0.28)' },
  error: { label: '探测失败', color: '#52525b', background: 'rgba(113, 113, 122, 0.10)', border: 'rgba(113, 113, 122, 0.28)' },
}

export function stateNeedsAttention(state: EnvItemState): boolean {
  return state !== 'ok'
}

/** 版本对最低要求的一句话结论，直接放在行内。 */
export function versionLine(item: EnvItemStatus): string {
  if (!item.version) {
    const version = item.installed ? '版本未知' : '未检测到'
    return item.minimumVersion ? `${version}（需 ≥ ${item.minimumVersion}）` : version
  }
  // 只有纯语义版本才补 `v`；`2024-01-04-git-…` 这类构建串原样显示。
  const display = /^\d+(?:\.\d+)+(?:[a-z]\d*)?$/i.test(item.version)
    ? `v${item.version}`
    : item.version
  return item.minimumVersion ? `${display}（需 ≥ ${item.minimumVersion}）` : display
}

export interface EnvCustomDraft {
  readonly id?: string
  readonly name: string
  readonly command: string
  readonly versionArgsText: string
  readonly minimumVersion: string
  readonly homepage: string
}

export function emptyCustomDraft(): EnvCustomDraft {
  return { name: '', command: '', versionArgsText: '--version', minimumVersion: '', homepage: '' }
}

export function customDraftFrom(item: EnvCustomItem): EnvCustomDraft {
  return {
    id: item.id,
    name: item.name,
    command: item.command,
    versionArgsText: item.versionArgs.join(' '),
    minimumVersion: item.minimumVersion ?? '',
    homepage: item.homepage ?? '',
  }
}

export function customDraftToInput(draft: EnvCustomDraft): EnvCustomItemInput {
  const versionArgs = draft.versionArgsText
    .split(/\s+/)
    .map(part => part.trim())
    .filter(Boolean)
  return {
    ...(draft.id ? { id: draft.id } : {}),
    name: draft.name.trim(),
    command: draft.command.trim(),
    versionArgs,
    minimumVersion: draft.minimumVersion.trim() || null,
    homepage: draft.homepage.trim() || null,
  }
}

export interface EnvCheckData {
  readonly scan: EnvScanResult | null
  readonly customItems: readonly EnvCustomItem[]
  readonly loading: boolean
  readonly error: string | null
  reload(refresh?: boolean): Promise<void>
}

/** 扫描结果只在面板打开时读一次；`envcheck` scope 的失效事件触发重扫。 */
export function useEnvCheckData(): EnvCheckData {
  const [scan, setScan] = React.useState<EnvScanResult | null>(null)
  const [customItems, setCustomItems] = React.useState<readonly EnvCustomItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const seq = React.useRef(0)

  const reload = React.useCallback(async (refresh = false) => {
    const current = ++seq.current
    setLoading(true)
    try {
      const [nextScan, nextCustom] = await Promise.all([
        rpcCall<EnvScanResult>('envcheck.scan', { refresh }),
        rpcCall<{ items: readonly EnvCustomItem[] }>('envcheck.custom.list', {}),
      ])
      if (current !== seq.current) return
      setScan(nextScan)
      setCustomItems(nextCustom.items)
      setError(null)
    } catch (error_) {
      if (current !== seq.current) return
      setError(errorMessage(error_))
    } finally {
      if (current === seq.current) setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void reload(false)
  }, [reload])

  useFolioInvalidate(event => {
    if (event.scope === 'envcheck' || event.scope === '*' || event.scope === 'all') {
      void reload(true)
    }
  }, true)

  return { scan, customItems, loading, error, reload }
}

export interface EnvCheckOps {
  readonly busyId: string | null
  readonly notice: string | null
  clearNotice(): void
  install(item: EnvItemStatus): Promise<void>
  importLocal(item: EnvItemStatus): Promise<void>
  reveal(item: EnvItemStatus): Promise<void>
  openHomepage(item: EnvItemStatus): Promise<void>
  /** 保存该软件的具体配置，成功后返回是否关闭对话框由调用方决定。 */
  configure(item: EnvItemStatus, values: Readonly<Record<string, string>>): Promise<boolean>
  saveCustom(draft: EnvCustomDraft): Promise<boolean>
  removeCustom(id: string): Promise<void>
  saveSettings(patch: Partial<EnvCheckSettings>): Promise<void>
}

export function useEnvCheckOps(reload: (refresh?: boolean) => Promise<void>): EnvCheckOps {
  const [busyId, setBusyId] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)

  const run = React.useCallback(
    async (id: string, action: () => Promise<string | null>) => {
      setBusyId(id)
      setNotice(null)
      try {
        const message = await action()
        if (message) setNotice(message)
      } catch (error) {
        setNotice(errorMessage(error))
      } finally {
        setBusyId(null)
      }
    },
    [],
  )

  return React.useMemo(
    () => ({
      busyId,
      notice,
      clearNotice: () => setNotice(null),

      install: item =>
        run(item.id, async () => {
          const result = await rpcCall<EnvInstallResult>('envcheck.install', { id: item.id })
          await reload(true)
          return result.task
            ? `${item.name}：${result.message}，进度见面板底部`
            : `${item.name}：${result.message}`
        }),

      importLocal: item =>
        run(item.id, async () => {
          const result = await rpcCall<EnvImportResult>('envcheck.importLocal', { id: item.id })
          await reload(true)
          if (result.cancelled) return '已取消导入'
          return result.status.installed
            ? `${item.name} 已导入：${result.status.binaryPath ?? ''}`
            : `${item.name} 导入后仍未检测到，请检查文件`
        }),

      reveal: item =>
        run(item.id, async () => {
          await rpcCall('envcheck.reveal', { id: item.id })
          return null
        }),

      openHomepage: item =>
        run(item.id, async () => {
          await rpcCall('envcheck.openHomepage', { id: item.id })
          return `已用默认浏览器打开 ${item.name} 的下载页`
        }),

      configure: async (item, values) => {
        setBusyId(item.id)
        setNotice(null)
        try {
          await rpcCall('envcheck.configure', { id: item.id, values })
          await reload(true)
          setNotice(`${item.name} 的配置已保存`)
          return true
        } catch (error) {
          setNotice(errorMessage(error))
          return false
        } finally {
          setBusyId(null)
        }
      },

      saveCustom: async draft => {
        setBusyId(draft.id ?? 'custom:new')
        setNotice(null)
        try {
          await rpcCall('envcheck.custom.upsert', customDraftToInput(draft))
          await reload(true)
          setNotice(draft.id ? '自定义检测项已更新' : '自定义检测项已添加')
          return true
        } catch (error) {
          setNotice(errorMessage(error))
          return false
        } finally {
          setBusyId(null)
        }
      },

      removeCustom: async id => {
        setBusyId(id)
        setNotice(null)
        try {
          await rpcCall('envcheck.custom.remove', { id })
          await reload(true)
          setNotice('自定义检测项已删除')
        } catch (error) {
          setNotice(errorMessage(error))
        } finally {
          setBusyId(null)
        }
      },

      saveSettings: async patch => {
        setBusyId('settings')
        setNotice(null)
        try {
          await rpcCall('envcheck.settings.update', { ...patch })
          await reload(true)
          setNotice('面板设置已保存')
        } catch (error) {
          setNotice(errorMessage(error))
        } finally {
          setBusyId(null)
        }
      },
    }),
    [busyId, notice, reload, run],
  )
}
