import { z } from 'zod'
import {
  defineAction,
  type AiPromptConfig,
  type FolioRuntimeService,
} from '@folio/base-contract'
import type { AiPromptStore } from './ai-prompt-store.js'

export interface AiPromptActionDeps {
  readonly runtime: FolioRuntimeService
  readonly aiPromptStore: AiPromptStore
}

/**
 * `projects.ai.prompts.get` / `projects.ai.prompts.update` 两个动作。
 *
 * 提示词是插件级全局设置，不写在项目清单里：改一次对全库生效，
 * 也避免「某个项目改了提示词、下次重扫又丢」这种不一致。
 */
export function registerProjectAiPromptActions(deps: AiPromptActionDeps): (() => void)[] {
  const { runtime, aiPromptStore } = deps

  return [
    runtime.registerAction(
      defineAction({
        id: 'projects.ai.prompts.get',
        title: '读取 AI 提取的系统指令与附加要求',
        tier: 'read',
        input: z.object({}).default({}),
        run: async (): Promise<AiPromptConfig> => aiPromptStore.readConfig(),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'projects.ai.prompts.update',
        title: '修改 AI 提取的系统指令与附加要求',
        tier: 'modify',
        input: z.object({
          /** 传空串表示恢复内置默认系统指令。 */
          systemPrompt: z.string().max(4000).optional(),
          /** 传空串表示清空附加要求。 */
          userPromptExtra: z.string().max(1000).optional(),
        }),
        run: async (input): Promise<AiPromptConfig> => {
          const settings = await aiPromptStore.update(input)
          return aiPromptStore.toConfig(settings)
        },
      }),
    ),
  ]
}
