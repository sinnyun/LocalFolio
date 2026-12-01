import { z } from 'zod'
import { DEFAULT_EAGLE_API_BASE } from './client.js'

/**
 * Eagle 本地 Web API 的宿主设置。
 *
 * 只暴露真正会变的那个值：端口/地址。Eagle 允许多开或在设置里改 API 端口，
 * 写死 41595 会让这些场景直接不可用。空串表示回到内置默认地址。
 */
export const EagleSettingsSchema = z.object({
  baseUrl: z.string().default(''),
})

export type EagleSettings = z.infer<typeof EagleSettingsSchema>

export const EAGLE_SETTINGS_DEFAULTS: EagleSettings = { baseUrl: '' }

export function eagleEffectiveBaseUrl(settings: EagleSettings): string {
  const raw = settings.baseUrl.trim()
  return raw.length > 0 ? raw : DEFAULT_EAGLE_API_BASE
}

export function isValidEagleBaseUrl(raw: string): boolean {
  const value = raw.trim()
  if (value.length === 0) return true
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}
