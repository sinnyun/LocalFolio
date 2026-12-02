import * as React from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
} from 'lucide-react'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  copyTextToClipboard,
} from '@folio/base-ui-kit/client'
import { useProjects } from '../context.js'
import { formatDateTime } from '../format.js'
import type { AiPromptConfig, ProjectAiSamplePreview } from '../types.js'

export interface AiTraceDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  /** 打开时直接展开提示词编辑面板（Inspector 的「编辑 AI 提示词」入口使用）。 */
  readonly initialPromptEditing?: boolean
}

export function AiTraceDialog({
  open,
  onOpenChange,
  initialPromptEditing = false,
}: AiTraceDialogProps): React.ReactElement {
  const { projectManifest, previewSelectedAiSample, getAiPrompts, saveAiPrompts } = useProjects()
  const trace = projectManifest?.aiLastTrace ?? null

  const [tab, setTab] = React.useState<'input' | 'output'>('input')
  const [inputMode, setInputMode] = React.useState<'trace' | 'live'>(trace ? 'trace' : 'live')
  const [livePreview, setLivePreview] = React.useState<ProjectAiSamplePreview | null>(null)
  const [loadingLive, setLoadingLive] = React.useState(false)
  const [showSystemPrompt, setShowSystemPrompt] = React.useState(false)
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null)

  const [promptConfig, setPromptConfig] = React.useState<AiPromptConfig | null>(null)
  const [loadingPrompts, setLoadingPrompts] = React.useState(false)
  const [editingPrompts, setEditingPrompts] = React.useState(false)
  const [savingPrompts, setSavingPrompts] = React.useState(false)
  const [savedPromptsHint, setSavedPromptsHint] = React.useState(false)
  const [draftSystemPrompt, setDraftSystemPrompt] = React.useState('')
  const [draftUserPromptExtra, setDraftUserPromptExtra] = React.useState('')

  const loadLivePreview = React.useCallback(async () => {
    setLoadingLive(true)
    const res = await previewSelectedAiSample()
    setLivePreview(res)
    setLoadingLive(false)
  }, [previewSelectedAiSample])

  const activeSystemPrompt =
    inputMode === 'trace' && trace ? trace.systemPrompt : livePreview?.systemPrompt ?? ''
  const activeUserPrompt =
    inputMode === 'trace' && trace ? trace.userPrompt : livePreview?.userPrompt ?? ''
  const activeSampledFiles =
    inputMode === 'trace' && trace
      ? trace.sampledFiles
      : livePreview?.sample.textSnippets.map(s => s.relPath) ?? []
  const activeCoverCandidates =
    inputMode === 'trace' && trace
      ? trace.coverCandidates
      : livePreview?.sample.coverCandidates ?? []

  const loadPromptConfig = React.useCallback(async (): Promise<AiPromptConfig | null> => {
    setLoadingPrompts(true)
    const config = await getAiPrompts()
    setLoadingPrompts(false)
    if (config) setPromptConfig(config)
    return config
  }, [getAiPrompts])

  const openPromptEditor = React.useCallback(async (): Promise<void> => {
    setSavedPromptsHint(false)
    const config = promptConfig ?? (await loadPromptConfig())
    if (!config) {
      // 读不到配置时至少让用户看到本次实际发送的指令，而不是一片空白。
      setDraftSystemPrompt(activeSystemPrompt)
      setDraftUserPromptExtra('')
      setEditingPrompts(true)
      return
    }
    setPromptConfig(config)
    setDraftSystemPrompt(config.systemPrompt)
    setDraftUserPromptExtra(config.userPromptExtra)
    setEditingPrompts(true)
  }, [promptConfig, loadPromptConfig, activeSystemPrompt])

  // Inspector 请求「打开即编辑」时，等对话框可见后再读配置，避免隐藏状态下拉数据。
  const initialEditingRef = React.useRef(initialPromptEditing)
  initialEditingRef.current = initialPromptEditing
  const openPromptEditorRef = React.useRef(openPromptEditor)
  openPromptEditorRef.current = openPromptEditor

  React.useEffect(() => {
    if (!open) return
    setInputMode(trace ? 'trace' : 'live')
    setTab('input')
    setSavedPromptsHint(false)
    if (!trace) {
      void loadLivePreview()
    }
    if (initialEditingRef.current) {
      initialEditingRef.current = false
      void openPromptEditorRef.current()
    } else {
      // 提示词配置很便宜（插件内 JSON），每次打开都读一次，避免显示过期的「自定义」状态。
      void loadPromptConfig()
    }
  }, [open, trace, loadLivePreview, loadPromptConfig])

  // 关闭即收敛编辑态：下次用「查看输入/返回」打开时不应莫名停在编辑面板。
  React.useEffect(() => {
    if (open) return
    setEditingPrompts(false)
    setSavedPromptsHint(false)
  }, [open])

  // 打开时把草稿对齐到已保存的配置；保存后会先关闭编辑面板，不会覆盖正在输入的内容。
  React.useEffect(() => {
    if (!editingPrompts || !promptConfig) return
    setDraftSystemPrompt(promptConfig.systemPrompt)
    setDraftUserPromptExtra(promptConfig.userPromptExtra)
  }, [editingPrompts, promptConfig])

  const handleSwitchInputMode = (mode: 'trace' | 'live'): void => {
    setInputMode(mode)
    if (mode === 'live' && !livePreview && !loadingLive) {
      void loadLivePreview()
    }
  }

  const handleCopy = async (key: string, text: string): Promise<void> => {
    const ok = await copyTextToClipboard(text)
    if (!ok) return
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(curr => (curr === key ? null : curr)), 1500)
  }

  const handleRestoreDefaultPrompts = (): void => {
    setDraftSystemPrompt(promptConfig?.defaultSystemPrompt ?? '')
    setDraftUserPromptExtra('')
  }

  const handleSavePrompts = async (): Promise<void> => {
    setSavingPrompts(true)
    // 内容与默认值一致时按「空串 = 恢复默认」提交，避免存下一份和默认相同的自定义副本。
    const defaultSystemPrompt = promptConfig?.defaultSystemPrompt ?? ''
    const equalsDefault = draftSystemPrompt.trim() === defaultSystemPrompt.trim()
    const saved = await saveAiPrompts({
      systemPrompt: equalsDefault ? '' : draftSystemPrompt,
      userPromptExtra: draftUserPromptExtra,
    })
    setSavingPrompts(false)
    if (!saved) return
    setPromptConfig(saved)
    setEditingPrompts(false)
    setSavedPromptsHint(true)
    // 切到实时预览，让用户立刻看到保存后的系统指令与用户消息。
    setInputMode('live')
    await loadLivePreview()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[84vh] max-w-3xl flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>AI 输入采样与返回详情</DialogTitle>
          <DialogDescription>
            查看提交给 DSH 模型的目录采样/提示词上下文，以及模型返回的原始响应与结构化解析结果。
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={tab}
          onValueChange={v => setTab(v as 'input' | 'output')}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <TabsList className="grid w-full shrink-0 grid-cols-2">
            <TabsTrigger value="input">发给 AI 的信息</TabsTrigger>
            <TabsTrigger value="output">
              AI 返回的信息
              {trace ? (
                <Badge
                  variant={trace.status === 'success' ? 'secondary' : 'destructive'}
                  className="ml-1.5 px-1.5 py-0 text-[10px]"
                >
                  {trace.status === 'success' ? '成功' : '失败'}
                </Badge>
              ) : null}
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: Input sent / to be sent to AI */}
          <TabsContent
            value="input"
            className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {trace ? (
                  <Button
                    type="button"
                    size="sm"
                    variant={inputMode === 'trace' ? 'default' : 'outline'}
                    className="h-7 text-xs"
                    onClick={() => handleSwitchInputMode('trace')}
                  >
                    上次提取实际发送
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant={inputMode === 'live' ? 'default' : 'outline'}
                  className="h-7 text-xs"
                  onClick={() => handleSwitchInputMode('live')}
                >
                  实时采样预览
                </Button>
              </div>

              {inputMode === 'live' ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs"
                  disabled={loadingLive}
                  onClick={() => void loadLivePreview()}
                >
                  <RefreshCw size={12} className={loadingLive ? 'mr-1 animate-spin' : 'mr-1'} />
                  重新采样
                </Button>
              ) : trace ? (
                <span className="text-[11px] text-muted-foreground">
                  发送时间：{formatDateTime(trace.extractedAt)} · {trace.provider} / {trace.model}
                </span>
              ) : null}
            </div>

            {savedPromptsHint ? (
              <div
                data-lf-ai-prompt-saved=""
                className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-600"
              >
                提示词已保存，下一次 AI 提取会使用新的系统指令与附加要求。
              </div>
            ) : null}

            {inputMode === 'live' && loadingLive ? (
              <div className="rounded-md border border-border p-4 text-center text-muted-foreground">
                正在读取目录采样…
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2 rounded-md border border-border bg-muted/20 p-2.5 sm:grid-cols-2">
                  <div>
                    <div className="text-[11px] font-medium text-muted-foreground">
                      读取正文的文件（最多 2 份 / 2000 字）
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {activeSampledFiles.length > 0 ? (
                        activeSampledFiles.map(f => (
                          <Badge key={f} variant="secondary" className="text-[10px]">
                            {f}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-[11px] text-muted-foreground">未命中关键文本文件</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-muted-foreground">
                      提供的封面候选（{activeCoverCandidates.length}）
                    </div>
                    <div className="mt-1 max-h-16 overflow-y-auto text-[11px] text-muted-foreground">
                      {activeCoverCandidates.length > 0
                        ? activeCoverCandidates.join('、')
                        : '无可用封面候选'}
                    </div>
                  </div>
                </div>

                <div className="rounded-md border border-border" data-lf-ai-prompt-panel="">
                  <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/30 px-2.5 py-1.5">
                    <button
                      type="button"
                      className="flex items-center gap-1 text-[11px] font-medium"
                      onClick={() => setShowSystemPrompt(v => !v)}
                    >
                      {showSystemPrompt || editingPrompts ? (
                        <ChevronDown size={13} />
                      ) : (
                        <ChevronRight size={13} />
                      )}
                      系统指令（System Prompt）
                      {promptConfig &&
                      (promptConfig.systemPromptCustom || promptConfig.userPromptExtra.length > 0) ? (
                        <Badge variant="secondary" className="ml-1 px-1.5 py-0 text-[10px]">
                          自定义
                        </Badge>
                      ) : null}
                    </button>
                    <div className="flex items-center gap-1">
                      {editingPrompts ? null : (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px]"
                          disabled={loadingPrompts || savingPrompts}
                          onClick={() => void openPromptEditor()}
                        >
                          <Pencil size={11} className="mr-1" />
                          编辑提示词
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => void handleCopy('sys', activeSystemPrompt)}
                      >
                        <Copy size={11} className="mr-1" />
                        {copiedKey === 'sys' ? '已复制' : '复制'}
                      </Button>
                    </div>
                  </div>

                  {editingPrompts ? (
                    <div
                      data-lf-ai-prompt-editor=""
                      className="flex flex-col gap-2 p-2.5 text-[11px]"
                    >
                      <div className="flex flex-col gap-1">
                        <label htmlFor="lf-ai-prompt-system" className="font-medium">
                          系统指令
                        </label>
                        <textarea
                          id="lf-ai-prompt-system"
                          data-lf-ai-prompt-system=""
                          rows={8}
                          value={draftSystemPrompt}
                          onChange={e => setDraftSystemPrompt(e.target.value)}
                          spellCheck={false}
                          className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-[11px] leading-relaxed outline-none focus:ring-1 focus:ring-ring"
                        />
                        <p className="text-[10px] leading-relaxed text-muted-foreground">
                          必须保留 JSON 输出格式约定（projectType / tags / summary /
                          recommendedCoverRelPath），否则模型返回无法解析。
                        </p>
                      </div>

                      <div className="flex flex-col gap-1">
                        <label htmlFor="lf-ai-prompt-extra" className="font-medium">
                          附加要求（追加在项目采样内容之后）
                        </label>
                        <textarea
                          id="lf-ai-prompt-extra"
                          data-lf-ai-prompt-extra=""
                          rows={3}
                          value={draftUserPromptExtra}
                          onChange={e => setDraftUserPromptExtra(e.target.value)}
                          spellCheck={false}
                          placeholder="例如：标签优先使用中文；摘要控制在 60 字以内。"
                          className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-[11px] leading-relaxed outline-none focus:ring-1 focus:ring-ring"
                        />
                      </div>

                      <p className="text-[10px] leading-relaxed text-muted-foreground">
                        提示词是项目库的全局设置，对全部项目生效；保存后从下一次 AI 提取开始使用。
                        系统指令留空即恢复默认。
                      </p>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-[11px]"
                          disabled={savingPrompts}
                          onClick={handleRestoreDefaultPrompts}
                        >
                          <RotateCcw size={11} className="mr-1" />
                          恢复默认
                        </Button>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px]"
                            disabled={savingPrompts}
                            onClick={() => setEditingPrompts(false)}
                          >
                            取消
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            className="h-7 px-2 text-[11px]"
                            disabled={savingPrompts}
                            onClick={() => void handleSavePrompts()}
                          >
                            <Save size={11} className="mr-1" />
                            {savingPrompts ? '保存中…' : '保存提示词'}
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : showSystemPrompt ? (
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words p-2.5 font-mono text-[11px] leading-relaxed">
                      {activeSystemPrompt || '（空）'}
                    </pre>
                  ) : null}
                </div>

                <div className="flex min-h-0 flex-1 flex-col rounded-md border border-border">
                  <div className="flex items-center justify-between border-b border-border bg-muted/30 px-2.5 py-1.5">
                    <span className="text-[11px] font-medium">
                      发送给 AI 的项目内容（User Prompt · {activeUserPrompt.length} 字符）
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => void handleCopy('user', activeUserPrompt)}
                    >
                      <Copy size={11} className="mr-1" />
                      {copiedKey === 'user' ? '已复制' : '复制'}
                    </Button>
                  </div>
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words p-2.5 font-mono text-[11px] leading-relaxed">
                    {activeUserPrompt || '（暂无内容）'}
                  </pre>
                </div>
              </>
            )}
          </TabsContent>

          {/* Tab 2: AI Output */}
          <TabsContent
            value="output"
            className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1 text-xs"
          >
            {!trace ? (
              <div className="rounded-md border border-dashed border-border p-6 text-center text-muted-foreground">
                该项目尚未执行过 AI 提取。可先在左侧查看「实时采样预览」，再点击面板上的「AI 提取当前项目」。
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/20 px-3 py-2">
                  <div className="flex items-center gap-2">
                    {trace.status === 'success' ? (
                      <CheckCircle2 size={14} className="text-emerald-500" />
                    ) : (
                      <AlertCircle size={14} className="text-destructive" />
                    )}
                    <span className="font-medium">
                      {trace.status === 'success' ? '提取成功' : '提取失败'}
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      {trace.provider} / {trace.model}
                    </Badge>
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    {formatDateTime(trace.extractedAt)}
                  </span>
                </div>

                {trace.error ? (
                  <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-[11px] text-destructive">
                    错误原因：{trace.error}
                  </div>
                ) : null}

                {trace.parsedOutput ? (
                  <div className="flex flex-col gap-1.5 rounded-md border border-border p-2.5">
                    <div className="text-[11px] font-medium text-muted-foreground">
                      结构化解析结果
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 text-[11px] sm:grid-cols-2">
                      <div>
                        <span className="text-muted-foreground">项目类型：</span>
                        <span className="font-medium">{trace.parsedOutput.projectType}</span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">推荐封面：</span>
                        <span className="font-mono">
                          {trace.parsedOutput.recommendedCoverRelPath ?? '无'}
                        </span>
                      </div>
                    </div>
                    <div className="text-[11px]">
                      <span className="text-muted-foreground">标签：</span>
                      <span className="inline-flex flex-wrap gap-1">
                        {trace.parsedOutput.tags.map(t => (
                          <Badge key={t} variant="secondary" className="text-[10px]">
                            #{t}
                          </Badge>
                        ))}
                      </span>
                    </div>
                    <div className="text-[11px]">
                      <span className="text-muted-foreground">一句话简介：</span>
                      <span>{trace.parsedOutput.summary}</span>
                    </div>
                  </div>
                ) : null}

                <div className="flex min-h-0 flex-1 flex-col rounded-md border border-border">
                  <div className="flex items-center justify-between border-b border-border bg-muted/30 px-2.5 py-1.5">
                    <span className="text-[11px] font-medium">
                      模型原始返回文本（Raw Response）
                      <span className="ml-1.5 font-normal text-muted-foreground">
                        {trace.rawResponse.length.toLocaleString()} 字符
                      </span>
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => void handleCopy('raw', trace.rawResponse)}
                    >
                      <Copy size={11} className="mr-1" />
                      {copiedKey === 'raw' ? '已复制' : '复制'}
                    </Button>
                  </div>
                  <pre className="min-h-40 max-h-[50vh] flex-1 overflow-auto whitespace-pre-wrap break-words p-2.5 font-mono text-[11px] leading-relaxed select-text">
                    {trace.rawResponse || '（模型未返回文本内容）'}
                  </pre>
                </div>
              </>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
