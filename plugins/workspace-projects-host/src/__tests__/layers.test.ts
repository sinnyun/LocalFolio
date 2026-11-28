import { describe, expect, it } from 'vitest'
import {
  applyAiContent,
  applyManualContent,
  canClearAiContent,
  clearAiContent,
  emptyContentLayer,
  hasManualContent,
  projectContentProjection,
  removeTagsFromAllLayers,
  resolveProjectLayers,
} from '../layers.js'
import { ProjectManifestSchema, type ProjectManifest } from '@folio/base-contract'

function makeManifest(overrides: Partial<ProjectManifest> = {}): ProjectManifest {
  return {
    version: 1,
    projectId: 'prj_test',
    name: '测试项目',
    createdAt: 1,
    updatedAt: 1,
    lastScannedAt: 1,
    coverRelPath: null,
    coverThumbFile: null,
    summary: '',
    projectType: '',
    tags: [],
    aiExtractedAt: null,
    aiLastTrace: null,
    archive: null,
    stats: { fileCount: 0, folderCount: 0, totalBytes: 0, categories: {} },
    fingerprintDigest: 'digest',
    groups: [],
    ...overrides,
  }
}

const extracted = {
  projectType: '角色设计',
  tags: ['角色', '概念'],
  summary: 'AI 摘要',
}

describe('项目内容分层 · resolveProjectLayers', () => {
  it('旧版清单没有 layers 时，扁平字段整体视为人工内容', () => {
    const manifest = makeManifest({ tags: ['旧标签'], summary: '旧摘要', projectType: '旧类型' })
    const layers = resolveProjectLayers(manifest)
    expect(layers.ai).toBeNull()
    expect(layers.manual).toMatchObject({
      tags: ['旧标签'],
      summary: '旧摘要',
      projectType: '旧类型',
    })
  })

  it('逐字段投影：人工非空用人工，否则回落 AI', () => {
    const projection = projectContentProjection({
      manual: { tags: [], summary: '人工摘要', projectType: '', updatedAt: 1 },
      ai: {
        tags: ['ai'],
        summary: 'AI 摘要',
        projectType: 'AI 类型',
        updatedAt: 2,
        provider: 'p',
        model: 'm',
      },
    })
    expect(projection).toEqual({
      tags: ['ai'],
      summary: '人工摘要',
      projectType: 'AI 类型',
    })
  })
})

describe('项目内容分层 · 写入路径', () => {
  it('AI 分析不覆盖人工内容，扁平字段仍指向人工值', () => {
    const initial = makeManifest({
      tags: ['人手标签'],
      summary: '人手摘要',
      projectType: '人手类型',
    })
    const next = applyAiContent(initial, extracted, { provider: 'openai', model: 'gpt' }, 100)

    // 标签是集合并集：AI 标签在前，人工补充在后
    expect(next.tags).toEqual(['角色', '概念', '人手标签'])
    expect(next.summary).toBe('人手摘要')
    expect(next.projectType).toBe('人手类型')
    expect(next.aiExtractedAt).toBe(100)
    expect(next.layers?.ai).toMatchObject({
      tags: ['角色', '概念'],
      summary: 'AI 摘要',
      provider: 'openai',
      model: 'gpt',
    })
    expect(next.layers?.manual.tags).toEqual(['人手标签'])
  })

  it('人工层为空时投影落到 AI 内容', () => {
    const next = applyAiContent(makeManifest(), extracted, { provider: 'p', model: 'm' }, 100)
    expect(next.tags).toEqual(['角色', '概念'])
    expect(next.summary).toBe('AI 摘要')
    expect(next.projectType).toBe('角色设计')
  })

  it('重新分析原子替换 AI 层，不叠加旧 AI 标签', () => {
    const first = applyAiContent(makeManifest(), extracted, { provider: 'p', model: 'm' }, 100)
    const second = applyAiContent(
      first,
      { projectType: '新类型', tags: ['新标签'], summary: '新摘要' },
      { provider: 'p', model: 'm' },
      200,
    )
    expect(second.layers?.ai?.tags).toEqual(['新标签'])
    expect(second.tags).toEqual(['新标签'])
  })

  it('人工编辑只动 manual 层，AI 层保持不变', () => {
    const withAi = applyAiContent(makeManifest(), extracted, { provider: 'p', model: 'm' }, 100)
    const edited = applyManualContent(withAi, { tags: ['手写'], summary: '手写摘要' }, 300)
    expect(edited.layers?.manual).toMatchObject({ tags: ['手写'], summary: '手写摘要' })
    expect(edited.layers?.ai?.tags).toEqual(['角色', '概念'])
    expect(edited.tags).toEqual(['角色', '概念', '手写'])
    expect(edited.summary).toBe('手写摘要')
    // 未提供的人工字段保持原值，不被清空
    expect(edited.layers?.manual.projectType).toBe('')
  })

  it('清空 AI 内容保留人工内容与技术元信息', () => {
    const withAi = applyAiContent(
      makeManifest({ tags: ['人手'], stats: { fileCount: 3, folderCount: 1, totalBytes: 9, categories: {} } }),
      extracted,
      { provider: 'p', model: 'm' },
      100,
    )
    const cleared = clearAiContent(withAi, 400)

    expect(cleared.layers?.ai).toBeNull()
    expect(cleared.aiExtractedAt).toBeNull()
    expect(cleared.aiLastTrace).toBeNull()
    expect(cleared.tags).toEqual(['人手'])
    expect(cleared.stats.fileCount).toBe(3)
  })

  it('没有 AI 内容时清空是幂等的', () => {
    const manifest = makeManifest({ tags: ['人手'] })
    expect(clearAiContent(manifest, 500)).toBe(manifest)
  })

  it('仅有失败的 aiLastTrace 时也能清空', () => {
    const manifest = makeManifest({
      aiLastTrace: {
        extractedAt: 100,
        provider: 'p',
        model: 'm',
        status: 'error',
        error: 'timeout',
        systemPrompt: 'sys',
        userPrompt: 'usr',
        sampledFiles: [],
        coverCandidates: [],
        rawResponse: '',
        parsedOutput: null,
      },
    })
    const cleared = clearAiContent(manifest, 500)
    expect(cleared).not.toBe(manifest)
    expect(cleared.aiLastTrace).toBeNull()
  })

  it('移除标签同时作用于人工层与 AI 层', () => {
    const withAi = applyAiContent(
      makeManifest({ tags: ['共现', '仅人工'] }),
      { projectType: '', tags: ['共现', '仅AI'], summary: '' },
      { provider: 'p', model: 'm' },
      100,
    )
    const pruned = removeTagsFromAllLayers(withAi, new Set(['共现']), 200)

    expect(pruned.layers?.manual.tags).toEqual(['仅人工'])
    expect(pruned.layers?.ai?.tags).toEqual(['仅AI'])
    expect(pruned.tags).toEqual(['仅AI', '仅人工'])
    expect(removeTagsFromAllLayers(pruned, new Set(), 300)).toBe(pruned)
  })

  it('hasManualContent 只在人工层真的有内容时为真', () => {
    expect(hasManualContent({ manual: emptyContentLayer(1), ai: null })).toBe(false)
    expect(
      hasManualContent({
        manual: { tags: ['x'], summary: '', projectType: '', updatedAt: 1 },
        ai: null,
      }),
    ).toBe(true)
  })

  it('旧清单与没有 AI 层时不允许清空 AI 内容', () => {
    // 旧清单：没有分层信息，清空只会把旧内容整体留作人工内容
    expect(canClearAiContent(makeManifest({ aiExtractedAt: 100 }))).toBe(false)
    // 有分层但没有 AI 层
    const manualOnly = applyManualContent(makeManifest(), { tags: ['x'] }, 1)
    expect(canClearAiContent(manualOnly)).toBe(false)
    // 有 AI 层才允许
    const withAi = applyAiContent(makeManifest(), extracted, { provider: 'p', model: 'm' }, 1)
    expect(canClearAiContent(withAi)).toBe(true)
  })
})

describe('项目内容分层 · 清单契约', () => {
  it('写出的清单能通过 schema 校验并往返', () => {
    const next = applyAiContent(
      applyManualContent(makeManifest(), { tags: ['人手'], summary: '摘要' }, 10),
      extracted,
      { provider: 'openai', model: 'gpt-4' },
      20,
    )
    const parsed = ProjectManifestSchema.parse(JSON.parse(JSON.stringify(next)))
    expect(parsed.layers?.manual.tags).toEqual(['人手'])
    expect(parsed.layers?.ai?.model).toBe('gpt-4')
    expect(parsed.tags).toEqual(['角色', '概念', '人手'])
  })

  it('旧版清单（无 layers）仍能通过 schema 校验', () => {
    const legacy = makeManifest({ tags: ['老数据'], aiExtractedAt: 5 })
    const parsed = ProjectManifestSchema.parse(JSON.parse(JSON.stringify(legacy)))
    expect(parsed.layers).toBeUndefined()
    expect(parsed.tags).toEqual(['老数据'])
  })
})
