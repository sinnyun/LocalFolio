/**
 * 统一查询表达式引擎。
 *
 * 三个入口（工具栏字符串、Host 动作、将来的 Agent/MCP 调用）共用这一份解析与匹配实现：
 * 界面只负责把用户输入变成表达式树，跨进程只传树，不再让每个消费方各自写一套字符串匹配。
 *
 * 语法：
 *   - 空格          AND（隐式连接）
 *   - `|`           OR
 *   - 前缀 `-`      NOT（作用于紧随的一个词项或一对括号）
 *   - `"..."`       引号短语，支持 `\"` 与 `\\` 转义
 *   - `(...)`       分组
 *   - `字段:值`     在指定字段做包含匹配
 *   - `字段=值`     完整匹配，仅标签允许（避免「精确匹配」语义扩散到路径、文件名）
 *
 * 优先级：`-` > AND > OR。解析预算默认 512 字符 / 32 个词项 / 8 层括号，
 * 超出即报错而不是让长输入把布局与查询拖垮。
 */

export type QueryField =
  | 'filename'
  | 'tags'
  | 'description'
  | 'source_url'
  | 'author'
  | 'folder_path'
  | 'metadata_text'

export const QUERY_FIELDS: readonly QueryField[] = [
  'filename',
  'tags',
  'description',
  'source_url',
  'author',
  'folder_path',
  'metadata_text',
]

const FIELD_ALIASES: Readonly<Record<string, QueryField>> = {
  name: 'filename',
  filename: 'filename',
  tag: 'tags',
  tags: 'tags',
  desc: 'description',
  description: 'description',
  source: 'source_url',
  url: 'source_url',
  link: 'source_url',
  source_url: 'source_url',
  author: 'author',
  path: 'folder_path',
  folder: 'folder_path',
  folder_path: 'folder_path',
  meta: 'metadata_text',
  metadata: 'metadata_text',
  metadata_text: 'metadata_text',
}

/** 允许使用 `字段=值` 精确匹配的字段。标签名可能互相包含（「角色」与「角色设计」），所以需要这一档。 */
export const DEFAULT_EXACT_MATCH_FIELDS: readonly QueryField[] = ['tags']

export type QueryTermMatch = 'contains' | 'exact'

export interface QueryTermNode {
  readonly kind: 'TERM'
  /** null 表示在所有可搜索字段里找。 */
  readonly field: QueryField | null
  readonly match: QueryTermMatch
  readonly value: string
}

export interface QueryAndNode {
  readonly kind: 'AND'
  readonly children: readonly QueryNode[]
}

export interface QueryOrNode {
  readonly kind: 'OR'
  readonly children: readonly QueryNode[]
}

export interface QueryNotNode {
  readonly kind: 'NOT'
  readonly child: QueryNode
}

export type QueryNode = QueryTermNode | QueryAndNode | QueryOrNode | QueryNotNode

export type QueryErrorCode =
  | 'query_too_long'
  | 'query_too_many_terms'
  | 'query_too_deep'
  | 'query_unbalanced_paren'
  | 'query_dangling_operator'
  | 'query_empty_term'
  | 'query_unterminated_quote'
  | 'query_unsupported_exact_field'

export class QuerySyntaxError extends Error {
  readonly code: QueryErrorCode
  /** 出错位置在原始字符串中的下标，供界面定位光标。 */
  readonly position: number

  constructor(code: QueryErrorCode, message: string, position: number) {
    super(message)
    this.name = 'QuerySyntaxError'
    this.code = code
    this.position = position
  }
}

export interface QueryParseOptions {
  readonly maxLength?: number
  readonly maxTerms?: number
  readonly maxDepth?: number
  readonly exactFields?: readonly QueryField[]
}

const DEFAULT_MAX_LENGTH = 512
const DEFAULT_MAX_TERMS = 32
const DEFAULT_MAX_DEPTH = 8

type Token =
  | { readonly kind: 'term'; readonly node: QueryTermNode; readonly at: number }
  | { readonly kind: 'or'; readonly at: number }
  | { readonly kind: 'lparen'; readonly at: number }
  | { readonly kind: 'rparen'; readonly at: number }
  | { readonly kind: 'not'; readonly at: number }

function resolveFieldName(raw: string): QueryField | null {
  return FIELD_ALIASES[raw.toLowerCase()] ?? null
}

function isDelimiter(char: string): boolean {
  return char === '(' || char === ')' || char === '|' || char === '"' || /\s/.test(char)
}

class Tokenizer {
  private index = 0
  private readonly tokens: Token[] = []
  private termCount = 0
  private readonly source: string
  private readonly options: Required<Pick<QueryParseOptions, 'maxTerms'>> &
    Pick<QueryParseOptions, 'exactFields'>

  constructor(
    source: string,
    options: Required<Pick<QueryParseOptions, 'maxTerms'>> & Pick<QueryParseOptions, 'exactFields'>,
  ) {
    this.source = source
    this.options = options
  }

  tokenize(): readonly Token[] {
    while (this.index < this.source.length) {
      const char = this.source[this.index]!
      if (/\s/.test(char)) {
        this.index += 1
        continue
      }
      if (char === '|') {
        this.push({ kind: 'or', at: this.index })
        this.index += 1
        continue
      }
      if (char === '(') {
        this.push({ kind: 'lparen', at: this.index })
        this.index += 1
        continue
      }
      if (char === ')') {
        this.push({ kind: 'rparen', at: this.index })
        this.index += 1
        continue
      }
      if (char === '-') {
        this.push({ kind: 'not', at: this.index })
        this.index += 1
        continue
      }
      const at = this.index
      const node = this.readTerm()
      this.push({ kind: 'term', node, at })
    }
    return this.tokens
  }

  private push(token: Token): void {
    this.tokens.push(token)
  }

  private countTerm(at: number): void {
    this.termCount += 1
    if (this.termCount > this.options.maxTerms) {
      throw new QuerySyntaxError(
        'query_too_many_terms',
        `查询词项超过上限 ${this.options.maxTerms}`,
        at,
      )
    }
  }

  private readTerm(): QueryTermNode {
    const start = this.index
    let field: QueryField | null = null
    let match: QueryTermMatch = 'contains'

    // 先判断是否存在可识别的「字段前缀」。不认识的 `xxx:` 不当字段处理，
    // 这样搜索 `https://example.com` 或 `C:\art` 不会被误判成语法错误。
    const prefixMatch = /^([A-Za-z_][A-Za-z0-9_]*)([:=])/.exec(this.source.slice(start))
    if (prefixMatch) {
      const candidate = resolveFieldName(prefixMatch[1]!)
      if (candidate) {
        field = candidate
        const operator = prefixMatch[2]
        if (operator === '=') {
          const exactFields = this.options.exactFields ?? DEFAULT_EXACT_MATCH_FIELDS
          if (!exactFields.includes(candidate)) {
            throw new QuerySyntaxError(
              'query_unsupported_exact_field',
              `字段 ${prefixMatch[1]} 不支持精确匹配，请改用「:」`,
              start + prefixMatch[1]!.length,
            )
          }
          match = 'exact'
        }
        this.index += prefixMatch[0].length
      }
    }

    if (this.source[this.index] === '"') {
      const value = this.readQuoted()
      if (!value.trim()) {
        throw new QuerySyntaxError('query_empty_term', '查询词项不能为空', start)
      }
      this.countTerm(start)
      return { kind: 'TERM', field, match, value }
    }

    const valueStart = this.index
    while (this.index < this.source.length && !isDelimiter(this.source[this.index]!)) {
      this.index += 1
    }
    const value = this.source.slice(valueStart, this.index)
    if (!value) {
      throw new QuerySyntaxError('query_empty_term', '查询词项不能为空', valueStart)
    }
    this.countTerm(start)
    return { kind: 'TERM', field, match, value }
  }

  private readQuoted(): string {
    const quoteStart = this.index
    this.index += 1
    let value = ''
    while (this.index < this.source.length) {
      const char = this.source[this.index]!
      if (char === '\\') {
        const next = this.source[this.index + 1]
        if (next === '"' || next === '\\') {
          value += next
          this.index += 2
          continue
        }
        value += char
        this.index += 1
        continue
      }
      if (char === '"') {
        this.index += 1
        return value
      }
      value += char
      this.index += 1
    }
    throw new QuerySyntaxError('query_unterminated_quote', '引号未闭合', quoteStart)
  }
}

class Parser {
  private cursor = 0
  private depth = 0
  private readonly tokens: readonly Token[]
  private readonly maxDepth: number

  constructor(tokens: readonly Token[], maxDepth: number) {
    this.tokens = tokens
    this.maxDepth = maxDepth
  }

  parse(): QueryNode | null {
    if (this.tokens.length === 0) return null
    const node = this.parseOr()
    if (this.cursor < this.tokens.length) {
      const token = this.tokens[this.cursor]!
      throw new QuerySyntaxError(
        token.kind === 'rparen' ? 'query_unbalanced_paren' : 'query_dangling_operator',
        token.kind === 'rparen' ? '多余的右括号' : '运算符缺少条件',
        token.at,
      )
    }
    return node
  }

  private peek(): Token | undefined {
    return this.tokens[this.cursor]
  }

  private parseOr(): QueryNode {
    const children: QueryNode[] = [this.parseAnd()]
    while (this.peek()?.kind === 'or') {
      this.cursor += 1
      children.push(this.parseAnd())
    }
    return children.length === 1 ? children[0]! : { kind: 'OR', children }
  }

  private parseAnd(): QueryNode {
    const children: QueryNode[] = [this.parseUnary()]
    for (;;) {
      const token = this.peek()
      if (!token) break
      if (token.kind === 'or' || token.kind === 'rparen') break
      children.push(this.parseUnary())
    }
    return children.length === 1 ? children[0]! : { kind: 'AND', children }
  }

  private parseUnary(): QueryNode {
    const token = this.peek()
    if (!token) {
      throw new QuerySyntaxError('query_dangling_operator', '运算符缺少条件', this.lastPosition())
    }
    if (token.kind === 'not') {
      this.cursor += 1
      return { kind: 'NOT', child: this.parseUnary() }
    }
    return this.parsePrimary()
  }

  private parsePrimary(): QueryNode {
    const token = this.peek()
    if (!token) {
      throw new QuerySyntaxError('query_dangling_operator', '运算符缺少条件', this.lastPosition())
    }
    if (token.kind === 'term') {
      this.cursor += 1
      return token.node
    }
    if (token.kind === 'lparen') {
      this.cursor += 1
      this.depth += 1
      if (this.depth > this.maxDepth) {
        throw new QuerySyntaxError(
          'query_too_deep',
          `括号嵌套超过上限 ${this.maxDepth}`,
          token.at,
        )
      }
      const node = this.parseOr()
      this.depth -= 1
      const closing = this.peek()
      if (!closing || closing.kind !== 'rparen') {
        throw new QuerySyntaxError('query_unbalanced_paren', '括号未闭合', token.at)
      }
      this.cursor += 1
      return node
    }
    if (token.kind === 'or') {
      throw new QuerySyntaxError('query_dangling_operator', '运算符缺少条件', token.at)
    }
    throw new QuerySyntaxError('query_unbalanced_paren', '多余的右括号', token.at)
  }

  private lastPosition(): number {
    return this.tokens.length > 0 ? this.tokens[this.tokens.length - 1]!.at : 0
  }
}

/**
 * 解析查询字符串。空表达式返回 `null`（表示"无文本条件"）。
 * 语法错误抛 `QuerySyntaxError`，调用方可以据此保留上一次有效结果。
 */
export function parseQueryExpression(
  source: string,
  options: QueryParseOptions = {},
): QueryNode | null {
  const maxLength = options.maxLength ?? DEFAULT_MAX_LENGTH
  if (source.length > maxLength) {
    throw new QuerySyntaxError(
      'query_too_long',
      `查询长度超过上限 ${maxLength} 字符`,
      maxLength,
    )
  }
  const tokenizer = new Tokenizer(source, {
    maxTerms: options.maxTerms ?? DEFAULT_MAX_TERMS,
    exactFields: options.exactFields,
  })
  const tokens = tokenizer.tokenize()
  return new Parser(tokens, options.maxDepth ?? DEFAULT_MAX_DEPTH).parse()
}

export function tryParseQueryExpression(
  source: string,
  options: QueryParseOptions = {},
): { readonly expression: QueryNode | null; readonly error: QuerySyntaxError | null } {
  try {
    return { expression: parseQueryExpression(source, options), error: null }
  } catch (error) {
    if (error instanceof QuerySyntaxError) return { expression: null, error }
    throw error
  }
}

export type QueryFieldValue = string | readonly string[] | null | undefined
export type QueryFieldValues = Partial<Record<QueryField, QueryFieldValue>>

export interface QueryMatchOptions {
  /** 未限定字段时依次尝试的字段；默认全部可搜索字段。 */
  readonly searchFields?: readonly QueryField[]
}

function fieldTexts(value: QueryFieldValue): readonly string[] {
  if (value === null || value === undefined) return []
  if (typeof value === 'string') return value.trim() ? [value] : []
  return value.filter(text => typeof text === 'string' && text.trim().length > 0)
}

function termMatches(term: QueryTermNode, values: QueryFieldValues, options: QueryMatchOptions): boolean {
  const needle = term.value.toLowerCase()
  const fields = term.field ? [term.field] : options.searchFields ?? QUERY_FIELDS
  for (const field of fields) {
    for (const text of fieldTexts(values[field])) {
      if (term.match === 'exact') {
        if (text.toLowerCase() === needle) return true
      } else if (text.toLowerCase().includes(needle)) {
        return true
      }
    }
  }
  return false
}

/** 在给定字段值上求值。词项是大小写不敏感的；`exact` 要求整串相等。 */
export function matchQuery(
  node: QueryNode | null,
  values: QueryFieldValues,
  options: QueryMatchOptions = {},
): boolean {
  if (!node) return true
  switch (node.kind) {
    case 'TERM':
      return termMatches(node, values, options)
    case 'AND':
      return node.children.every(child => matchQuery(child, values, options))
    case 'OR':
      return node.children.some(child => matchQuery(child, values, options))
    case 'NOT':
      return !matchQuery(node.child, values, options)
    default: {
      const exhaustive: never = node
      return Boolean(exhaustive)
    }
  }
}

/** 收集表达式里的全部词项，供高亮与诊断复用。 */
export function collectQueryTerms(node: QueryNode | null): readonly QueryTermNode[] {
  if (!node) return []
  switch (node.kind) {
    case 'TERM':
      return [node]
    case 'AND':
    case 'OR':
      return node.children.flatMap(child => collectQueryTerms(child))
    case 'NOT':
      return collectQueryTerms(node.child)
    default:
      return []
  }
}

/** 表达式是否等价于"单个裸词项"，用于判断能否沿用旧的子串过滤路径。 */
export function isSinglePlainTerm(node: QueryNode | null): boolean {
  return Boolean(node && node.kind === 'TERM' && node.field === null && node.match === 'contains')
}

export function formatQueryNode(node: QueryNode | null): string {
  if (!node) return ''
  switch (node.kind) {
    case 'TERM': {
      const prefix = node.field ? `${node.field}${node.match === 'exact' ? '=' : ':'}` : ''
      const value = /[\s()|"]/.test(node.value) ? `"${node.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : node.value
      return `${prefix}${value}`
    }
    case 'AND':
      return node.children.map(formatQueryNode).join(' ')
    case 'OR':
      return `(${node.children.map(formatQueryNode).join(' | ')})`
    case 'NOT':
      return `-${formatQueryNode(node.child)}`
    default:
      return ''
  }
}
