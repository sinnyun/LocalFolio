export interface LlmModelOption {
  readonly provider: string
  readonly model: string
  readonly name: string
}

export interface LlmRoute {
  readonly provider: string
  readonly model: string
}

export interface LlmStatusResult {
  readonly available: boolean
  readonly defaultRoute: LlmRoute | null
  readonly models: readonly LlmModelOption[]
  readonly reason?: string
}

export interface LlmTextMessage {
  readonly role: 'user' | 'assistant'
  readonly text: string
}

export interface LlmTextRequest {
  readonly provider?: string
  readonly model?: string
  readonly system?: string
  readonly messages: readonly LlmTextMessage[]
  readonly temperature?: number
  readonly maxTokens?: number
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

export interface LlmTextResponse {
  readonly text: string
  readonly route: LlmRoute
}

export interface FolioLlmService {
  getStatus(): Promise<LlmStatusResult>
  resolveRoute(explicit?: { readonly provider?: string; readonly model?: string }): Promise<LlmRoute>
  completeText(request: LlmTextRequest): Promise<LlmTextResponse>
}
