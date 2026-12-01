import * as React from 'react'
import { TaskStatusBar, useFolioTasks } from '@folio/base-tasks-ui/client'
import { CheckCircle2, Radio, TriangleAlert } from 'lucide-react'
import { useMaterials } from '../context.js'

export function MaterialsStatus(): React.ReactElement {
  const {
    status,
    activeProject,
    projectFiles,
    visiblePages,
    viewLayer,
    selectedPageKeys,
    openDependencyCheck,
  } = useMaterials()

  const {
    tasks,
    activeTask,
    recentFinishedTask,
    pauseTask,
    resumeTask,
    stopTask,
    cancelTask,
    clearFinishedTasks,
  } = useFolioTasks({ scopes: ['materials'] })

  const layerLabel =
    viewLayer === 'pages'
      ? '第一层：页面管理与导出'
      : viewLayer === 'editor'
        ? '第二层：幻灯片式编辑'
        : '物料数据表格管理'

  const idleContent = (
    <>
      <span className="max-w-44 truncate font-medium text-foreground">
        {activeProject?.name ?? '物料工作区'}
      </span>

      <span>·</span>
      <span>{layerLabel}</span>

      <span>·</span>
      <span className="tabular-nums">
        {projectFiles.length} 文件 / {visiblePages.length} 页 (A3 横版)
      </span>

      {selectedPageKeys.size > 0 ? (
        <>
          <span>·</span>
          <span className="font-medium text-primary tabular-nums">
            已选 {selectedPageKeys.size} 页
          </span>
        </>
      ) : null}

      <span>·</span>
      {status?.liveConnected ? (
        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
          <Radio size={11} />
          <span>VectorCraft 前台实时联动 :{status.controlPort}</span>
        </span>
      ) : status?.cliFound ? (
        <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
          <CheckCircle2 size={11} />
          <span>{status.cliVersion || 'VectorCraft CLI 就绪'}</span>
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 text-amber-600">
          <TriangleAlert size={11} />
          {openDependencyCheck ? (
            <button
              type="button"
              className="underline-offset-2 hover:underline"
              title="在「本地依赖检测」面板中安装 VectorCraft"
              onClick={openDependencyCheck}
            >
              未检测到 VectorCraft CLI · 去检测安装
            </button>
          ) : (
            <span>未检测到 VectorCraft CLI</span>
          )}
        </span>
      )}
    </>
  )

  return (
    <div
      data-lf-materials-status=""
      className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden text-[11px] text-muted-foreground"
    >
      <TaskStatusBar
        tasks={tasks}
        activeTask={activeTask}
        recentFinishedTask={recentFinishedTask}
        onPause={pauseTask}
        onResume={resumeTask}
        onStop={stopTask}
        onCancel={cancelTask}
        onClearFinished={clearFinishedTasks}
        idleContent={idleContent}
      />
    </div>
  )
}
