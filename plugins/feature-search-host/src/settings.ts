import { z } from 'zod'
import type { SearchSettings } from '@folio/base-contract'

/**
 * 通道设置。`httpBaseUrl` 默认指向本机 80 端口：Everything 的 HTTP Server
 * 默认端口就是 80，配了别的端口（例如 8080）在设置里改即可。
 */
export const SearchSettingsSchema = z.object({
  esPath: z.string().default(''),
  httpBaseUrl: z.string().default('http://127.0.0.1/'),
  prefer: z.enum(['auto', 'everything-http', 'everything-es']).default('auto'),
  limit: z.number().int().min(1).max(1000).default(200),
})

export type SearchSettingsInput = z.infer<typeof SearchSettingsSchema>

export function createDefaultSearchSettings(): SearchSettings {
  return {
    esPath: '',
    httpBaseUrl: 'http://127.0.0.1/',
    prefer: 'auto',
    limit: 200,
  }
}
