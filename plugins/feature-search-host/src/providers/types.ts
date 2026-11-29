/** 通道返回的原始命中；`category` 由 Host 侧统一补齐，通道不关心分类规则。 */
export interface RawSearchHit {
  readonly path: string
  readonly name: string
  readonly isDirectory: boolean
  readonly sizeBytes: number | null
  readonly modifiedAt: number | null
}
