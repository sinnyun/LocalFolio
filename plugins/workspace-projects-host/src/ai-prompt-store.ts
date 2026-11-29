import {
  AiPromptSettingsSchema,
  FolioError,
  type AiPromptConfig,
  type AiPromptSettings,
  type JsonStore,
  type PluginStorageNamespace,
} from '@folio/base-contract'
import { DEFAULT_AI_SYSTEM_PROMPT, type AiPromptOverrides } from './ai-sampler.js'

/** 与索引文件同级：挂在插件自己的 data 目录下，随插件隔离存储走。 */
const STORE_FILE = 'ai-prompts.json'
const MAX_SYSTEM_PROMPT_CHARS = 4000
const MAX_USER_PROMPT_EXTRA_CHARS = 1000

export interface AiPromptUpdatePatch {
  readonly systemPrompt?: string
  readonly userPromptExtra?: string
}

/**
 * 提示词覆盖的单一事实来源。
 *
 * 两个字段都是「全局」设置：项目库所有项目的 AI 提取共用一套系统指令，
 * 避免每个项目各存一份、用户改了却不知道哪些项目没有生效。
 */
export interface AiPromptStore {
  readSettings(): Promise<AiPromptSettings>
  readOverrides(): Promise<AiPromptOverrides>
  readConfig(): Promise<AiPromptConfig>
  toConfig(settings: AiPromptSettings): AiPromptConfig
  update(patch: AiPromptUpdatePatch): Promise<AiPromptSettings>
}

/** 空串/纯空白表示「回到默认」，超长直接拒绝而不是截断（截断会让提示词悄悄变味）。 */
function normalizePromptText(
  value: string,
  maxChars: number,
  label: string,
  code: string,
): string | null {
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  if (trimmed.length > maxChars) {
    throw new FolioError(code, `${label}过长：最多 ${maxChars} 个字符`, 400)
  }
  return trimmed
}

export function createAiPromptStore(namespace: PluginStorageNamespace): AiPromptStore {
  const store: JsonStore<AiPromptSettings> = namespace.jsonStore<AiPromptSettings>(
    STORE_FILE,
    AiPromptSettingsSchema,
    () => ({ systemPrompt: null, userPromptExtra: null, updatedAt: null }),
  )

  const readSettings = (): Promise<AiPromptSettings> => store.read()

  const toConfig = (settings: AiPromptSettings): AiPromptConfig => {
    const custom = settings.systemPrompt?.trim() ?? ''
    const extra = settings.userPromptExtra?.trim() ?? ''
    return {
      systemPrompt: custom.length > 0 ? custom : DEFAULT_AI_SYSTEM_PROMPT,
      defaultSystemPrompt: DEFAULT_AI_SYSTEM_PROMPT,
      systemPromptCustom: custom.length > 0,
      userPromptExtra: extra,
      updatedAt: settings.updatedAt,
    }
  }

  return {
    readSettings,
    toConfig,
    async readConfig() {
      return toConfig(await readSettings())
    },
    async readOverrides() {
      const settings = await readSettings()
      return {
        systemPrompt: settings.systemPrompt,
        userPromptExtra: settings.userPromptExtra,
      }
    },
    async update(patch) {
      const current = await readSettings()
      const next: AiPromptSettings = {
        systemPrompt:
          patch.systemPrompt === undefined
            ? current.systemPrompt
            : normalizePromptText(
                patch.systemPrompt,
                MAX_SYSTEM_PROMPT_CHARS,
                '系统指令',
                'ai_prompt_too_long',
              ),
        userPromptExtra:
          patch.userPromptExtra === undefined
            ? current.userPromptExtra
            : normalizePromptText(
                patch.userPromptExtra,
                MAX_USER_PROMPT_EXTRA_CHARS,
                '附加要求',
                'ai_prompt_too_long',
              ),
        updatedAt: Date.now(),
      }
      return store.write(next)
    },
  }
}
