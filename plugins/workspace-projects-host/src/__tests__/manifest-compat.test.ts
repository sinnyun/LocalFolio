import { describe, expect, it } from 'vitest'
import { parseProjectManifest, repairProjectManifest } from '../manifest-compat.js'
import type { ProjectManifest } from '@folio/base-contract'

/**
 * `.folio-meta/manifest.json` 是用户元数据的唯一副本，且不经过 base-storage-host 的
 * JSON Store。这组测试钉住「结构漂移不等于数据不存在」：缺字段可以补，
 * 但认不出项目或版本未知时必须返回 null，不能瞎猜。
 */
const fullManifest: ProjectManifest = {
  version: 1,
  projectId: 'prj_abc',
  name: '角色项目',
  createdAt: 100,
  updatedAt: 200,
  lastScannedAt: 200,
  coverRelPath: 'renders/hero.png',
  coverThumbFile: 'hero-封面.jpg',
  summary: '人手写的摘要',
  projectType: '角色设计',
  tags: ['人手标签'],
  aiExtractedAt: 150,
  aiLastTrace: null,
  archive: null,
  stats: { fileCount: 3, folderCount: 1, totalBytes: 1024, categories: { image: 3 } },
  fingerprintDigest: 'digest',
  groups: [],
}

describe('parseProjectManifest', () => {
  it('结构完整时走严格路径，不记修复', () => {
    const parsed = parseProjectManifest(fullManifest)
    expect(parsed).not.toBeNull()
    expect(parsed?.repaired).toBe(false)
    expect(parsed?.manifest.tags).toEqual(['人手标签'])
  })

  it('缺 stats / groups / fingerprintDigest 时补齐而不是丢弃整个清单', () => {
    const { stats, groups, fingerprintDigest, ...partial } = fullManifest
    void stats
    void groups
    void fingerprintDigest

    const parsed = parseProjectManifest(partial)
    expect(parsed?.repaired).toBe(true)
    // 关键：用户内容还在
    expect(parsed?.manifest.tags).toEqual(['人手标签'])
    expect(parsed?.manifest.summary).toBe('人手写的摘要')
    expect(parsed?.manifest.projectId).toBe('prj_abc')
    expect(parsed?.manifest.stats).toEqual({
      fileCount: 0,
      folderCount: 0,
      totalBytes: 0,
      categories: {},
    })
    expect(parsed?.manifest.groups).toEqual([])
  })

  it('保留分层与 AI 痕迹，不会被修复抹掉', () => {
    const withLayers = {
      ...fullManifest,
      layers: {
        manual: { tags: ['人手标签'], summary: '人手写的摘要', projectType: '角色设计', updatedAt: 200 },
        ai: {
          tags: ['ai标签'],
          summary: 'AI 摘要',
          projectType: '角色设计',
          updatedAt: 150,
          provider: 'openai',
          model: 'gpt-4',
        },
      },
    }
    const { stats, ...partial } = withLayers
    void stats
    const parsed = parseProjectManifest(partial)
    expect(parsed?.manifest.layers?.ai?.model).toBe('gpt-4')
    expect(parsed?.manifest.layers?.manual.tags).toEqual(['人手标签'])
  })

  it('严格读取和宽容修复都保留项目画布引用', () => {
    const projectCanvas = { path: 'project-canvas.json' as const, version: 1 as const }
    expect(parseProjectManifest({ ...fullManifest, projectCanvas })?.manifest.projectCanvas)
      .toEqual(projectCanvas)

    const { stats, ...incomplete } = { ...fullManifest, projectCanvas }
    void stats
    expect(repairProjectManifest(incomplete)?.manifest.projectCanvas).toEqual(projectCanvas)
  })

  it('缺少 projectId 时返回 null（认不出是哪个项目）', () => {
    const { projectId, ...noId } = fullManifest
    void projectId
    expect(parseProjectManifest(noId)).toBeNull()
  })

  it('未知版本返回 null，不把未来结构当 v1 解释', () => {
    expect(parseProjectManifest({ ...fullManifest, version: 2 })).toBeNull()
    expect(repairProjectManifest({ ...fullManifest, version: 2 })).toBeNull()
  })

  it('非对象或彻底损坏返回 null', () => {
    expect(parseProjectManifest(null)).toBeNull()
    expect(parseProjectManifest([])).toBeNull()
    expect(parseProjectManifest('nope')).toBeNull()
    expect(parseProjectManifest({ ...fullManifest, stats: 'broken', groups: 'broken' })).toBeNull()
  })

  it('未知字段被记录为 droppedKeys 而不是让整份失败', () => {
    const parsed = repairProjectManifest({
      ...fullManifest,
      futureField: { nested: true },
      stats: undefined,
    })
    expect(parsed?.manifest.tags).toEqual(['人手标签'])
    expect(parsed?.droppedKeys).toContain('futureField')
  })
})
