import { describe, expect, it } from 'vitest'
import {
  collectQueryTerms,
  formatQueryNode,
  isSinglePlainTerm,
  matchQuery,
  parseQueryExpression,
  QuerySyntaxError,
  tryParseQueryExpression,
} from '../query.js'

const errorCodeOf = (run: () => unknown): string => {
  try {
    run()
  } catch (error) {
    if (error instanceof QuerySyntaxError) return error.code
    throw error
  }
  throw new Error('期望抛出 QuerySyntaxError')
}

describe('parseQueryExpression', () => {
  it('把空表达式解析为 null', () => {
    expect(parseQueryExpression('')).toBeNull()
    expect(parseQueryExpression('   ')).toBeNull()
  })

  it('单个裸词项等价于旧的子串过滤', () => {
    const node = parseQueryExpression('poster')
    expect(node).toEqual({ kind: 'TERM', field: null, match: 'contains', value: 'poster' })
    expect(isSinglePlainTerm(node)).toBe(true)
  })

  it('空格是 AND，`|` 是 OR', () => {
    expect(parseQueryExpression('poster blue')).toEqual({
      kind: 'AND',
      children: [
        { kind: 'TERM', field: null, match: 'contains', value: 'poster' },
        { kind: 'TERM', field: null, match: 'contains', value: 'blue' },
      ],
    })
    expect(parseQueryExpression('poster | cover')).toEqual({
      kind: 'OR',
      children: [
        { kind: 'TERM', field: null, match: 'contains', value: 'poster' },
        { kind: 'TERM', field: null, match: 'contains', value: 'cover' },
      ],
    })
  })

  it('前缀 `-` 是 NOT，且优先级高于 AND', () => {
    const node = parseQueryExpression('poster -draft')
    expect(node).toEqual({
      kind: 'AND',
      children: [
        { kind: 'TERM', field: null, match: 'contains', value: 'poster' },
        {
          kind: 'NOT',
          child: { kind: 'TERM', field: null, match: 'contains', value: 'draft' },
        },
      ],
    })
  })

  it('括号改变组合顺序', () => {
    const node = parseQueryExpression('(tag=角色 | tag=生物) name:英雄')
    expect(node).toEqual({
      kind: 'AND',
      children: [
        {
          kind: 'OR',
          children: [
            { kind: 'TERM', field: 'tags', match: 'exact', value: '角色' },
            { kind: 'TERM', field: 'tags', match: 'exact', value: '生物' },
          ],
        },
        { kind: 'TERM', field: 'filename', match: 'contains', value: '英雄' },
      ],
    })
  })

  it('引号保留空格与运算符，支持转义', () => {
    expect(parseQueryExpression('name:"hero concept"')).toEqual({
      kind: 'TERM',
      field: 'filename',
      match: 'contains',
      value: 'hero concept',
    })
    expect(parseQueryExpression('"a | b"')).toEqual({
      kind: 'TERM',
      field: null,
      match: 'contains',
      value: 'a | b',
    })
    expect(parseQueryExpression('"say \\"hi\\""')).toEqual({
      kind: 'TERM',
      field: null,
      match: 'contains',
      value: 'say "hi"',
    })
  })

  it('不认识的字段前缀按普通文本处理（URL、盘符不会被误判）', () => {
    expect(parseQueryExpression('https://example.com/a.png')).toEqual({
      kind: 'TERM',
      field: null,
      match: 'contains',
      value: 'https://example.com/a.png',
    })
    expect(parseQueryExpression('C:\\art')).toMatchObject({ field: null, value: 'C:\\art' })
  })

  it('`字段=值` 只允许标签', () => {
    expect(errorCodeOf(() => parseQueryExpression('name=hero'))).toBe('query_unsupported_exact_field')
    expect(parseQueryExpression('tag=角色')).toEqual({
      kind: 'TERM',
      field: 'tags',
      match: 'exact',
      value: '角色',
    })
  })

  it('报出可定位的语法错误', () => {
    expect(errorCodeOf(() => parseQueryExpression('(poster'))).toBe('query_unbalanced_paren')
    expect(errorCodeOf(() => parseQueryExpression('poster)'))).toBe('query_unbalanced_paren')
    expect(errorCodeOf(() => parseQueryExpression('| poster'))).toBe('query_dangling_operator')
    expect(errorCodeOf(() => parseQueryExpression('poster |'))).toBe('query_dangling_operator')
    expect(errorCodeOf(() => parseQueryExpression('-'))).toBe('query_dangling_operator')
    expect(errorCodeOf(() => parseQueryExpression('"unclosed'))).toBe('query_unterminated_quote')
  })

  it('执行解析预算', () => {
    expect(errorCodeOf(() => parseQueryExpression('a'.repeat(513)))).toBe('query_too_long')
    expect(errorCodeOf(() => parseQueryExpression(Array.from({ length: 33 }, (_, i) => `t${i}`).join(' ')))).toBe(
      'query_too_many_terms',
    )
    expect(
      errorCodeOf(() => parseQueryExpression(`${'('.repeat(9)}poster${')'.repeat(9)}`)),
    ).toBe('query_too_deep')
  })

  it('tryParse 把错误变成结果而不是抛出', () => {
    const ok = tryParseQueryExpression('poster')
    expect(ok.error).toBeNull()
    expect(ok.expression).not.toBeNull()

    const bad = tryParseQueryExpression('(poster')
    expect(bad.expression).toBeNull()
    expect(bad.error?.code).toBe('query_unbalanced_paren')
    expect(bad.error?.position).toBe(0)
  })
})

describe('matchQuery', () => {
  const values = {
    filename: 'hero_concept_v3.png',
    tags: ['角色设计', '草稿'],
    description: '初始概念草图',
    folder_path: 'Assets/角色/hero',
    author: 'Jane',
  }

  it('无表达式时全部通过', () => {
    expect(matchQuery(null, values)).toBe(true)
  })

  it('裸词项跨字段包含匹配，大小写不敏感', () => {
    expect(matchQuery(parseQueryExpression('HERO'), values)).toBe(true)
    expect(matchQuery(parseQueryExpression('jane'), values)).toBe(true)
    expect(matchQuery(parseQueryExpression('nope'), values)).toBe(false)
  })

  it('字段限定只查该字段', () => {
    expect(matchQuery(parseQueryExpression('name:hero'), values)).toBe(true)
    expect(matchQuery(parseQueryExpression('name:角色'), values)).toBe(false)
    expect(matchQuery(parseQueryExpression('author:jane'), values)).toBe(true)
  })

  it('`tag:` 是包含匹配，`tag=` 是完整标签名匹配', () => {
    expect(matchQuery(parseQueryExpression('tag:角色'), values)).toBe(true)
    expect(matchQuery(parseQueryExpression('tag=角色'), values)).toBe(false)
    expect(matchQuery(parseQueryExpression('tag=角色设计'), values)).toBe(true)
  })

  it('AND / OR / NOT 与括号组合', () => {
    expect(matchQuery(parseQueryExpression('hero 草稿'), values)).toBe(true)
    expect(matchQuery(parseQueryExpression('hero missing'), values)).toBe(false)
    expect(matchQuery(parseQueryExpression('missing | hero'), values)).toBe(true)
    expect(matchQuery(parseQueryExpression('-tag=草稿'), values)).toBe(false)
    expect(matchQuery(parseQueryExpression('hero -tag=草稿'), values)).toBe(false)
    expect(matchQuery(parseQueryExpression('(tag=角色设计 | tag=生物) name:hero'), values)).toBe(true)
  })

  it('不存在的字段值不会命中，也不会抛错', () => {
    expect(matchQuery(parseQueryExpression('meta:anything'), {})).toBe(false)
    expect(matchQuery(parseQueryExpression('-meta:anything'), {})).toBe(true)
  })

  it('searchFields 可以收窄裸词项的检查范围', () => {
    const node = parseQueryExpression('角色')
    expect(matchQuery(node, values)).toBe(true)
    expect(matchQuery(node, values, { searchFields: ['filename'] })).toBe(false)
  })
})

describe('查询表达式工具', () => {
  it('收集词项', () => {
    const terms = collectQueryTerms(parseQueryExpression('(tag=角色 | tag=生物) name:英雄 -草稿'))
    expect(terms.map(term => term.value)).toEqual(['角色', '生物', '英雄', '草稿'])
  })

  it('格式化后能再解析回等价结构', () => {
    const source = '(tag=角色 | tag=生物) name:"hero concept" -草稿'
    const node = parseQueryExpression(source)
    expect(formatQueryNode(node)).toBe('(tags=角色 | tags=生物) filename:"hero concept" -草稿')
    expect(parseQueryExpression(formatQueryNode(node))).toEqual(node)
  })
})
