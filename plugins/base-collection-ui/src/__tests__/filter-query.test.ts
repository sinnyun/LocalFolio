import { describe, expect, it } from 'vitest'
import { filterAndSortItems, filterItems } from '../filter-sort.js'

interface Item {
  readonly id: string
  readonly name: string
  readonly tags: readonly string[]
  readonly path: string
  readonly category: string
}

const items: readonly Item[] = [
  { id: '1', name: 'hero_concept.png', tags: ['角色设计', '草稿'], path: 'Assets/角色', category: 'image' },
  { id: '2', name: 'poster_blue.png', tags: ['海报'], path: 'Assets/平面', category: 'image' },
  { id: '3', name: 'cover_final.jpg', tags: ['海报', '定稿'], path: 'Assets/平面', category: 'video' },
]

const filterByName = (query: string): readonly string[] =>
  filterItems(items, { query, getName: item => item.name }).map(item => item.id)

const filterByFields = (query: string): readonly string[] =>
  filterItems(items, {
    query,
    getName: item => item.name,
    getFields: item => ({
      filename: item.name,
      tags: item.tags,
      folder_path: item.path,
    }),
  }).map(item => item.id)

describe('filterItems · 查询表达式', () => {
  it('保留旧的子串匹配语义', () => {
    expect(filterByName('poster')).toEqual(['2'])
    expect(filterByName('POSTER')).toEqual(['2'])
    expect(filterByName('')).toEqual(['1', '2', '3'])
    expect(filterByName('nothing')).toEqual([])
  })

  it('`|` 是 OR', () => {
    expect(filterByName('poster | cover')).toEqual(['2', '3'])
  })

  it('空格是 AND，前缀 `-` 排除', () => {
    expect(filterByName('poster blue')).toEqual(['2'])
    expect(filterByName('poster blue -cover')).toEqual(['2'])
    expect(filterByName('poster -blue')).toEqual([])
  })

  it('引号短语作为一个词项', () => {
    expect(filterByName('"hero_concept"')).toEqual(['1'])
    expect(filterByName('"hero concept"')).toEqual([])
  })

  it('`tag=` 精确、`tag:` 包含，需要 getFields 提供标签', () => {
    expect(filterByFields('tag=海报')).toEqual(['2', '3'])
    expect(filterByFields('tag=角色')).toEqual([])
    expect(filterByFields('tag:角色')).toEqual(['1'])
    expect(filterByName('tag=海报')).toEqual([])
  })

  it('提供 getFields 时裸词项跨字段搜索', () => {
    expect(filterByName('角色')).toEqual([])
    expect(filterByFields('角色')).toEqual(['1'])
  })

  it('语法错误时回退为整串子串匹配，不清空列表', () => {
    // `(poster` 不是合法表达式，按字面量搜索，命中不到任何文件名
    expect(filterByName('(poster')).toEqual([])
    // 单独一个 `-` 既不是合法表达式也不是合法文件名前缀，仍按字面量处理
    expect(filterByName('-')).toEqual([])
    expect(filterByName('hero_concept.png')).toEqual(['1'])
  })

  it('类别与 predicate 仍然生效', () => {
    expect(
      filterItems(items, {
        query: '海报',
        getFields: item => ({ filename: item.name, tags: item.tags }),
        category: 'video',
        getCategory: item => item.category,
      }).map(item => item.id),
    ).toEqual(['3'])

    expect(
      filterItems(items, { predicate: item => item.tags.includes('草稿') }).map(item => item.id),
    ).toEqual(['1'])
  })

  it('重复调用命中解析缓存，结果稳定', () => {
    const first = filterByName('poster | cover')
    const second = filterByName('poster | cover')
    expect(second).toEqual(first)
  })

  it('filterAndSortItems 透传 getFields', () => {
    const result = filterAndSortItems(items, {
      query: 'tag=海报',
      getName: item => item.name,
      getFields: item => ({ filename: item.name, tags: item.tags }),
      direction: 'desc',
    })
    // 过滤命中 2、3；desc 按自然名倒序 => poster_blue 先于 cover_final
    expect(result.map(item => item.id)).toEqual(['2', '3'])
  })
})
