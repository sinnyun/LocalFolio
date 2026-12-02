import * as React from 'react'
import type { FrameViewProps } from '@folio/base-contract'
import { rpcCall } from '@folio/base-contract/rpc'
import {
  CheckCircle2,
  Eraser,
  ExternalLink,
  Eye,
  FolderOpen,
  Image as ImageIcon,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-react'
import {
  Badge,
  Button,
  Input,
  Separator,
  StringTagChipsEditor,
  useFolioFileDrag,
} from '@folio/base-ui-kit/client'
import { useProjectFileThumbRevision, useProjects, useProjectsSelection } from '../context.js'
import { projectFileDragTarget } from '../drag.js'
import {
  buildProjectThumbUrl,
  categoryLabel,
  formatBytes,
  formatDateTime,
} from '../format.js'
import type { FileCategory } from '../types.js'
import { AiTraceDialog } from './AiTraceDialog.js'
import { LazyThumbImage } from './LazyThumbImage.js'
import { ProjectsOverviewInspector } from './ProjectsOverviewInspector.js'

export const ProjectsInspector = React.memo(function ProjectsInspector(props: FrameViewProps): React.ReactElement {
  const { selectedProject } = useProjects()
  return selectedProject ? (
    <ProjectDetailInspector {...props} />
  ) : (
    <ProjectsOverviewInspector />
  )
})

function ProjectDetailInspector(_props: FrameViewProps): React.ReactElement {
  const {
    aiStatus,
    aiApplyCover,
    extractingProjectId,
    selectedProject,
    projectManifest,
    syncingProjectId,
    checkingProjectId,
    extensions,
    extensionContext,
    setAiApplyCover,
    extractSelectedWithAi,
    clearSelectedAiContent,
    checkSelectedChanges,
    syncSelectedProject,
    updateProjectMeta,
    openFile,
    revealPath,
    interactions,
  } = useProjects()
  const { selectedFile } = useProjectsSelection()
  const selectedFileThumbRev = useProjectFileThumbRevision(selectedProject?.id, selectedFile?.relPath)
  const fileDrag = useFolioFileDrag(interactions)
  const selectedFileDragTarget = React.useMemo(
    () =>
      selectedProject && selectedFile
        ? projectFileDragTarget(selectedProject, selectedFile)
        : null,
    [selectedProject, selectedFile],
  )

  const [projectType, setProjectType] = React.useState('')
  const [summary, setSummary] = React.useState('')
  const [tags, setTags] = React.useState<string[]>([])
  const [saving, setSaving] = React.useState(false)
  const [traceOpen, setTraceOpen] = React.useState(false)
  const [promptEditing, setPromptEditing] = React.useState(false)
  const [fileTagsByPath, setFileTagsByPath] = React.useState<Record<string, string[]>>({})
  const [newFileTag, setNewFileTag] = React.useState('')
  const fileTags = selectedFile ? fileTagsByPath[selectedFile.relPath] ?? [] : []

  React.useEffect(() => {
    let cancelled = false
    setNewFileTag('')
    setFileTagsByPath({})
    void rpcCall<{ fileTags: Record<string, Record<string, string[]>> }>(
      'projects.organization.get', {},
    ).then(result => {
      if (!cancelled) setFileTagsByPath(result.fileTags[selectedProject?.id ?? ''] ?? {})
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [selectedProject?.id])

  const saveFileTags = async (nextTags: string[]): Promise<void> => {
    if (!selectedProject || !selectedFile) return
    const normalized = [...new Set(nextTags.map(tag => tag.trim()).filter(Boolean))]
    await rpcCall('projects.fileTags.update', {
      projectId: selectedProject.id, relPath: selectedFile.relPath, tags: normalized,
    })
    setFileTagsByPath(previous => ({ ...previous, [selectedFile.relPath]: normalized }))
    window.dispatchEvent(new CustomEvent('folio-project-file-tags-updated', {
      detail: { projectId: selectedProject.id, relPath: selectedFile.relPath, tags: normalized },
    }))
  }

  const manifestId = projectManifest?.projectId ?? null
  const manifestType = projectManifest?.projectType ?? ''
  const manifestSummary = projectManifest?.summary ?? ''
  const manifestTags = projectManifest?.tags
  const manifestTagsKey = manifestTags ? manifestTags.join('\0') : ''

  React.useEffect(() => {
    if (!manifestId) {
      setProjectType('')
      setSummary('')
      setTags([])
      return
    }
    setProjectType(manifestType)
    setSummary(manifestSummary)
    setTags(manifestTags ? [...manifestTags] : [])
  }, [manifestId, manifestType, manifestSummary, manifestTagsKey])

  if (!selectedProject || !projectManifest) {
    return (
      <div
        data-lf-projects-inspector=""
        className="flex h-full items-center justify-center p-4 text-xs text-muted-foreground"
      >
        正在加载项目详情…
      </div>
    )
  }

  const isChecking = checkingProjectId === selectedProject.id
  const isSyncing = syncingProjectId === selectedProject.id

  // 分层可见性：让人一眼看出哪些标签是 AI 贡献的，清空 AI 内容才不是盲操作。
  const layerSummary = (() => {
    const layers = projectManifest.layers
    if (!layers) return null
    const manualTags = layers.manual.tags
    const aiTags = layers.ai?.tags ?? []
    const aiOnlyTags = aiTags.filter(tag => !manualTags.includes(tag))
    return {
      manualTagCount: manualTags.length,
      aiTagCount: aiTags.length,
      aiOnlyTagCount: aiOnlyTags.length,
      model: layers.ai?.model ?? '',
      provider: layers.ai?.provider ?? '',
      hasAiLayer: layers.ai !== null,
    }
  })()

  const handleSaveMeta = async (): Promise<void> => {
    setSaving(true)
    const nextProjectType = projectType.trim()
    const nextSummary = summary.trim()
    const nextTags = Array.from(new Set(tags.map(t => t.trim()).filter(Boolean)))
    const layers = projectManifest.layers

    if (!layers) {
      await updateProjectMeta({
        projectType: nextProjectType,
        summary: nextSummary,
        tags: nextTags,
      })
      setSaving(false)
      return
    }

    // 分层保护：未改动的 AI 回退字段不复制进 manual 层；
    // 被用户在界面删掉的 AI 标签通过 removeTags 从两层同时移除，避免并集投影让它复现。
    const aiTags = layers.ai?.tags ?? []
    const manualTagSet = new Set(layers.manual.tags)
    const aiOnlyTagSet = new Set(aiTags.filter(tag => !manualTagSet.has(tag)))
    const nextTagSet = new Set(nextTags)

    const removedAiTags = aiTags.filter(tag => !nextTagSet.has(tag))
    const nextManualTags = nextTags.filter(tag => !aiOnlyTagSet.has(tag))
    const manualTagsChanged =
      nextManualTags.length !== layers.manual.tags.length ||
      nextManualTags.some((tag, idx) => tag !== layers.manual.tags[idx])

    await updateProjectMeta({
      ...(nextProjectType !== projectManifest.projectType || layers.manual.projectType.trim().length > 0
        ? { projectType: nextProjectType }
        : {}),
      ...(nextSummary !== projectManifest.summary || layers.manual.summary.trim().length > 0
        ? { summary: nextSummary }
        : {}),
      ...(manualTagsChanged ? { tags: nextManualTags } : {}),
      ...(removedAiTags.length > 0 ? { removeTags: removedAiTags } : {}),
    })
    setSaving(false)
  }

  const categoryEntries = Object.entries(projectManifest.stats.categories).sort(
    (a, b) => b[1] - a[1],
  )

  return (
    <div
      data-lf-projects-inspector=""
      className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-3 text-xs"
    >
      {/* Project overview */}
      <section className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold">{projectManifest.name}</h3>
            <p className="text-[11px] text-muted-foreground">
              最近扫描：{formatDateTime(projectManifest.lastScannedAt)}
            </p>
          </div>
          {!selectedProject.metaWritable ? (
            <Badge variant="outline" className="shrink-0 text-[10px]">
              只读目录缓存
            </Badge>
          ) : null}
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-md border border-border bg-muted/30 p-2 text-center">
          <div>
            <div className="text-[11px] text-muted-foreground">总体积</div>
            <div className="font-semibold tabular-nums">
              {formatBytes(projectManifest.stats.totalBytes)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">文件数</div>
            <div className="font-semibold tabular-nums">{projectManifest.stats.fileCount}</div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">子目录</div>
            <div className="font-semibold tabular-nums">{projectManifest.stats.folderCount}</div>
          </div>
        </div>

        {categoryEntries.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {categoryEntries.map(([cat, count]) => (
              <Badge key={cat} variant="secondary" className="text-[10px]">
                {categoryLabel(cat as FileCategory)} {count}
              </Badge>
            ))}
          </div>
        ) : null}
      </section>

      <Separator />

      {/* Change detection & sync */}
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="font-medium">文件变更状态</span>
          {selectedProject.hasChanges ? (
            <Badge className="bg-amber-500/20 text-amber-500 hover:bg-amber-500/20">待更新</Badge>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-500">
              <CheckCircle2 size={12} /> 已同步
            </span>
          )}
        </div>

        {selectedProject.hasChanges ? (
          <p className="text-[11px] text-muted-foreground">
            新增 {selectedProject.changeSummary.added} · 修改 {selectedProject.changeSummary.modified}{' '}
            · 删除 {selectedProject.changeSummary.removed}
          </p>
        ) : null}

        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-7 flex-1 text-xs"
            disabled={isChecking || isSyncing}
            onClick={() => void checkSelectedChanges()}
          >
            <RefreshCw size={12} className={isChecking ? 'mr-1 animate-spin' : 'mr-1'} />
            检测变更
          </Button>
          <Button
            size="sm"
            variant={selectedProject.hasChanges ? 'default' : 'secondary'}
            className="h-7 flex-1 text-xs"
            disabled={isSyncing}
            onClick={() => void syncSelectedProject()}
          >
            {isSyncing ? '更新中…' : '增量更新'}
          </Button>
        </div>
      </section>

      <Separator />

      {/* Editable project metadata */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <span className="font-medium">项目元数据（.folio-meta）</span>
          <Button
            size="sm"
            className="h-7 px-2.5 text-xs"
            disabled={saving}
            onClick={() => void handleSaveMeta()}
          >
            <Save size={12} className="mr-1" />
            {saving ? '保存中…' : '保存'}
          </Button>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[11px] text-muted-foreground">项目类型</label>
          <Input
            value={projectType}
            onChange={e => setProjectType(e.target.value)}
            placeholder="例如：品牌设计 / 宣传片 / 建筑渲染"
            className="h-7 text-xs"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[11px] text-muted-foreground">项目摘要</label>
          <textarea
            value={summary}
            onChange={e => setSummary(e.target.value)}
            rows={3}
            placeholder="填写项目简介、交付物说明…"
            className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-1.5 text-xs outline-none focus:ring-1 focus:ring-ring"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-[11px] text-muted-foreground">标签</label>
          <StringTagChipsEditor
            tags={tags}
            onChange={setTags}
            placeholder="输入新标签…"
          />
        </div>

        {/* AI Smart Extraction */}
        <div
          data-lf-projects-ai-panel=""
          className="flex flex-col gap-2 rounded-md border border-border bg-muted/20 p-2.5 text-[11px]"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <Sparkles size={13} className="text-sky-500" />
              AI 智能整理
            </div>
            {aiStatus?.available && aiStatus.defaultRoute ? (
              <Badge variant="secondary" className="max-w-[140px] truncate text-[10px]">
                {aiStatus.defaultRoute.model}
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[10px] text-muted-foreground">
                未连接模型
              </Badge>
            )}
          </div>

          <p className="leading-relaxed text-muted-foreground">
            {aiStatus?.available
              ? '自动采样目录树、说明文档前 2000 字与文件分布，生成项目类型、标签、摘要与推荐封面。'
              : aiStatus?.reason ?? '请先在 DSH 设置中配置可用模型。'}
          </p>

          {projectManifest.aiExtractedAt ? (
            <div className="text-[10px] text-muted-foreground">
              最近 AI 提取：{formatDateTime(projectManifest.aiExtractedAt)}
            </div>
          ) : null}

          {layerSummary ? (
            <div
              data-lf-projects-layers=""
              className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-muted-foreground"
            >
              <span>人工标签 {layerSummary.manualTagCount}</span>
              <span>
                AI 标签 {layerSummary.aiTagCount}
                {layerSummary.aiOnlyTagCount !== layerSummary.aiTagCount
                  ? `（仅 AI ${layerSummary.aiOnlyTagCount}）`
                  : ''}
              </span>
              {layerSummary.hasAiLayer && layerSummary.model ? (
                <span className="truncate">
                  {layerSummary.provider}/{layerSummary.model}
                </span>
              ) : null}
            </div>
          ) : null}

          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground select-none">
            <input
              type="checkbox"
              checked={aiApplyCover}
              onChange={e => setAiApplyCover(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-input accent-primary"
            />
            <span>采用 AI 推荐封面</span>
          </label>

          <div className="flex gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 flex-1 text-xs"
              disabled={!aiStatus?.available || extractingProjectId === selectedProject.id}
              onClick={() => void extractSelectedWithAi(aiApplyCover)}
            >
              <Sparkles
                size={12}
                className={
                  extractingProjectId === selectedProject.id
                    ? 'mr-1.5 animate-pulse text-sky-500'
                    : 'mr-1.5 text-sky-500'
                }
              />
              {extractingProjectId === selectedProject.id ? '正在 AI 提取…' : 'AI 提取当前项目'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={projectManifest.aiLastTrace?.status === 'error' ? 'destructive' : 'ghost'}
              className="h-7 px-2 text-xs"
              title="查看发给 AI 的采样信息与 AI 返回结果"
              onClick={() => setTraceOpen(true)}
            >
              <Eye size={12} className="mr-1" />
              查看输入/返回
            </Button>
          </div>

          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 justify-start px-2 text-[11px] text-muted-foreground"
            title="编辑发送给 AI 的系统指令与附加要求（对项目库所有项目生效）"
            onClick={() => {
              setPromptEditing(true)
              setTraceOpen(true)
            }}
          >
            <Pencil size={12} className="mr-1.5" />
            编辑 AI 提示词
          </Button>

          {/*
            只在真的有 AI 内容层时给入口：旧版清单没有分层信息，
            清空只会把旧内容整体留作人工内容，等于静默无效。
          */}
          {projectManifest.layers?.ai ? (
            <Button              type="button"
              size="sm"
              variant="ghost"
              className="h-7 justify-start px-2 text-[11px] text-muted-foreground"
              title="只移除 AI 生成的标签、摘要与类型；人工内容与技术元信息保持不动"
              onClick={() => void clearSelectedAiContent()}
            >
              <Eraser size={12} className="mr-1.5" />
              清空 AI 内容（保留人工内容）
            </Button>
          ) : projectManifest.aiExtractedAt !== null ? (
            <p
              data-lf-projects-layers-legacy=""
              className="text-[10px] leading-relaxed text-muted-foreground"
            >
              此项目由旧版本提取，尚未分层：清空 AI 内容不可用。重新执行一次「AI
              提取当前项目」即可建立分层，现有内容会按人工内容保留。
            </p>
          ) : null}
        </div>

        <AiTraceDialog
          open={traceOpen}
          onOpenChange={open => {
            setTraceOpen(open)
            if (!open) setPromptEditing(false)
          }}
          initialPromptEditing={promptEditing}
        />
      </section>

      {extensions.map(ext => {
        const panel = ext.renderInspectorSection?.(extensionContext)
        if (!panel) return null
        return (
          <React.Fragment key={ext.id}>
            <Separator />
            {panel}
          </React.Fragment>
        )
      })}

      {/* Selected file details */}
      {selectedFile ? (
        <>
          <Separator />
          <section data-lf-projects-selected-file="" className="flex flex-col gap-2">
            <span className="font-medium">选中文件</span>
            <div className="flex flex-col gap-1.5 rounded-md border border-border p-2.5 text-xs">
              <div className="font-medium">文件标签</div>
              <div className="flex flex-wrap gap-1">
                {fileTags.map(tag => (
                  <button key={tag} type="button" title={`移除标签 ${tag}`} onClick={() => void saveFileTags(fileTags.filter(item => item !== tag))}>
                    <Badge variant="secondary">{tag} ×</Badge>
                  </button>
                ))}
                {fileTags.length === 0 ? <span className="text-muted-foreground">尚无标签</span> : null}
              </div>
              <form className="flex gap-1" onSubmit={event => {
                event.preventDefault()
                const tag = newFileTag.trim()
                if (!tag || fileTags.includes(tag)) return
                void saveFileTags([...fileTags, tag]).then(() => setNewFileTag(''))
              }}>
                <Input value={newFileTag} onChange={event => setNewFileTag(event.target.value)} placeholder="输入文件标签" className="h-7 text-xs" />
                <Button type="submit" size="sm" className="h-7" disabled={!newFileTag.trim()}>添加</Button>
              </form>
            </div>
            <div
              data-lf-projects-selected-file-card=""
              draggable={Boolean(selectedFileDragTarget) && fileDrag.enabled}
              onPointerDown={event => {
                if (selectedFileDragTarget) fileDrag.onPointerDown(selectedFileDragTarget, event)
              }}
              onPointerEnter={() => {
                if (selectedFileDragTarget) fileDrag.onPointerEnter(selectedFileDragTarget)
              }}
              onPointerLeave={() => {
                if (selectedFileDragTarget) fileDrag.onPointerLeave(selectedFileDragTarget)
              }}
              onDragStart={event => {
                if (!selectedFileDragTarget) {
                  event.preventDefault()
                  return
                }
                fileDrag.onDragStart(selectedFileDragTarget, event)
              }}
              onDragEnd={() => {
                if (selectedFileDragTarget) fileDrag.onDragEnd(selectedFileDragTarget)
              }}
              className="flex items-center gap-2.5 rounded-md border border-border p-2"
            >
              <LazyThumbImage
                src={
                  selectedFile.thumbSupported
                    ? buildProjectThumbUrl(
                        selectedProject.id,
                        selectedFile.relPath,
                        selectedFile.thumbKey,
                        selectedFileThumbRev,
                      )
                    : null
                }
                alt={selectedFile.name}
                category={selectedFile.category}
                ext={selectedFile.ext}
                compact
                className="h-12 w-12 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{selectedFile.name}</div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {selectedFile.relPath}
                </div>
                <div className="text-[11px] text-muted-foreground tabular-nums">
                  {formatBytes(selectedFile.size)} · {formatDateTime(selectedFile.mtimeMs)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => void openFile(selectedFile)}
              >
                <ExternalLink size={12} className="mr-1" />
                打开原文件
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => void revealPath(selectedFile.relPath)}
              >
                <FolderOpen size={12} className="mr-1" />
                资源管理器定位
              </Button>
              {selectedFile.thumbSupported ? (
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 text-xs"
                  onClick={() => void updateProjectMeta({ coverRelPath: selectedFile.relPath })}
                >
                  <ImageIcon size={12} className="mr-1" />
                  设为项目封面
                </Button>
              ) : null}
              {extensions.map(ext => (
                <React.Fragment key={ext.id}>
                  {ext.renderFileActions?.(
                    { ...extensionContext, selectedFile },
                    selectedFile,
                  )}
                </React.Fragment>
              ))}
            </div>
          </section>
        </>
      ) : null}
    </div>
  )
}
