import type { MaterialFieldCategory, MaterialFields } from '@folio/base-contract/materials'

export interface TraceDrawStatus {
  readonly executable: string
  readonly styleLibraryPath?: string
  readonly connection: { readonly state: string; readonly lastError?: string }
}

export type WindowWriteMode = 'new' | 'update'

export interface ActiveDocSummary {
  readonly file: string | null
  readonly title: string
  readonly isUnsaved: boolean
  readonly totalObjects: number
  readonly hasMaterialFrame: boolean
  readonly hasAnyFolioGroup: boolean
  readonly groupNames?: readonly string[]
  readonly isSafeScratch: boolean
  readonly pageSizeMm: { readonly width: number; readonly height: number } | null
}

export interface WindowSessionStatus {
  readonly connected: boolean
  readonly doc: ActiveDocSummary | null
  readonly lastFields: MaterialFields
  readonly lastNumber: string
  readonly lastStyleId?: string | null
  readonly lastHiddenKeys?: readonly string[]
  readonly lastValues?: Readonly<Record<string, string>>
  readonly updatedAt: number | null
}

export interface WindowWriteResult {
  readonly createdNewTab: boolean
  readonly method?: 'lossless-clone' | 'in-place' | 'script'
  readonly status: WindowSessionStatus
}

export interface StyleVariableDef {
  readonly key: string
  readonly label: string
  readonly defaultValue: string
  readonly catalogCategory: MaterialFieldCategory | null
  readonly align: string
  readonly verticalAlign: string
  readonly fontFamily: string
  readonly sizePt: number
  readonly colorHex: string
}

export interface StyleStaticSummary {
  readonly rects: number
  readonly ellipses: number
  readonly images: number
  readonly curves: number
  readonly texts: number
  readonly others: number
}

export interface StyleGroupSummary {
  readonly id: string
  readonly category: 'material' | 'text' | 'other'
  readonly categoryId: string
  readonly categoryLabel: string
  readonly label: string
  readonly pageName: string
  readonly pageSizeMm: { readonly width: number; readonly height: number } | null
  readonly childCount: number
  readonly placeholders: readonly string[]
  readonly variables: readonly StyleVariableDef[]
  readonly staticSummary: StyleStaticSummary
  readonly previewColors: readonly string[]
  readonly sampleText: string
}

export interface StyleLibraryState {
  readonly libraryPath: string
  readonly isCustomPath: boolean
  readonly groups: readonly StyleGroupSummary[]
}

export const QUICK_TEXT_TAB_ID = '__quick_text__'

export interface SidebarCategoryItem {
  readonly id: string
  readonly label: string
  readonly shortDesc: string
  readonly styleCount: number
}
