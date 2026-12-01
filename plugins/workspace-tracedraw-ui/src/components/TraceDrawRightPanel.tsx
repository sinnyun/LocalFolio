import * as React from 'react'
import type { FrameViewProps } from '@folio/base-contract'
import { Badge } from '@folio/base-ui-kit/client'
import { useTraceDrawContext } from '../context.js'
import { QUICK_TEXT_TAB_ID } from '../types.js'

export function TraceDrawRightPanel(_props: FrameViewProps): React.ReactElement {
  const { activeTab, activeStyle, categories, status, windowStatus } = useTraceDrawContext()
  const isQuickText = activeTab === QUICK_TEXT_TAB_ID
  const catMeta = categories.find(c => c.id === activeTab)
  const ready = status.connection.state === 'connected'
  const doc = windowStatus.doc
  const stats = activeStyle?.staticSummary

  return (
    <div className="space-y-5 p-4 text-xs" data-lf-tracedraw-right="">
      <section className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{isQuickText ? '右键添加文本' : catMeta?.label ?? activeTab}</h3>
          <Badge variant="outline">{isQuickText ? 'TPL_TEXT_*' : `TPL_${activeTab}_*`}</Badge>
        </div>
        <p className="leading-relaxed text-muted-foreground">
          {isQuickText
            ? '在定位画布任意位置右键点击，按所选文本样式向 TraceDraw 空白页对应毫米坐标追加独立文本分组。'
            : '所有样式组均采用 .tdraw 无损克隆写入：对齐方式、垂直居中、图片、曲线与自定义小元素 100% 保留。'}
        </p>
      </section>

      <section className="space-y-2 border-t pt-3">
        <h4 className="font-medium text-foreground">当前样式组结构</h4>
        {activeStyle ? (
          <div className="space-y-2 rounded-md border p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{activeStyle.label}</span>
              <span className="text-[11px] text-muted-foreground">{activeStyle.childCount} 个子对象</span>
            </div>
            <div className="text-[11px] text-muted-foreground">
              组名：<code className="rounded bg-muted px-1">{activeStyle.id}</code>
            </div>
            {activeStyle.previewColors.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground">色板：</span>
                {activeStyle.previewColors.map(hex => (
                  <span
                    key={hex}
                    title={hex}
                    className="inline-block size-3.5 rounded border border-black/15"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            ) : null}
            {stats ? (
              <div className="rounded bg-muted/40 p-2 text-[11px] text-muted-foreground">
                静态元素（100% 无损保留）：矩形 {stats.rects}、椭圆 {stats.ellipses}、图片 {stats.images}、曲线 {stats.curves}、固定文本 {stats.texts}
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-muted-foreground">未选择样式组。</p>
        )}
      </section>

      <section className="space-y-2 border-t pt-3">
        <h4 className="font-medium text-foreground">识别到的变量图层</h4>
        {activeStyle && activeStyle.variables.length > 0 ? (
          <ul className="space-y-1.5">
            {activeStyle.variables.map(v => (
              <li key={v.key} className="rounded border bg-muted/20 px-2 py-1.5 space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{v.label}</span>
                  <code className="rounded bg-muted px-1 font-mono text-[10px]">{v.key}</code>
                </div>
                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>
                    {v.fontFamily} · {v.sizePt}pt · {v.align}/{v.verticalAlign}
                  </span>
                  {v.catalogCategory ? <Badge variant="secondary" className="text-[9px]">关联词库</Badge> : null}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">组内暂无 <code>$变量</code> 文本图层。</p>
        )}
      </section>

      <section className="space-y-1.5 border-t pt-3">
        <h4 className="font-medium text-foreground">自由扩展命名规则</h4>
        <ul className="list-disc space-y-1 pl-4 text-[11px] text-muted-foreground">
          <li>
            <strong>建分类/样式</strong>：在样式库中将整套图形编组并命名为 <code className="rounded bg-muted px-1">TPL_分类_样式名</code>（如 <code>TPL_工作证_访客横版</code>），左侧栏自动新增该分类。
          </li>
          <li>
            <strong>加变量</strong>：组内任意文本对象命名为 <code className="rounded bg-muted px-1">$变量名</code>（如 <code>$标题</code>、<code>$姓名</code>），界面自动生成对应输入框；命名命中 <code>$标题</code>/<code>$材质</code>/<code>$工艺</code>/<code>$尺寸</code>/<code>$数量</code>/<code>$备注</code> 时自动接入词库筛选。
          </li>
          <li>
            <strong>加静态元素</strong>：其余矩形、图片、曲线、Logo 保持不带 <code>$</code> 即可 100% 原样带入。
          </li>
        </ul>
      </section>

      <section className="space-y-1.5 border-t pt-3">
        <h4 className="font-medium text-foreground">未来规划标注</h4>
        <p className="rounded-md border border-dashed bg-muted/30 p-2 text-[11px] text-muted-foreground">
          <strong>动态图片变量替换</strong>（如工作证批量换照片）将在后续阶段单独实现；当前版本已支持将样式组内的静态 Logo/图片 100% 无损保留写入。
        </p>
      </section>

      <section className="space-y-1.5 border-t pt-3">
        <h4 className="font-medium text-foreground">窗口安全保护</h4>
        <div className="flex items-center gap-2">
          <Badge variant={ready ? 'default' : 'secondary'}>{ready ? '窗口已连接' : '窗口未连接'}</Badge>
          {doc ? (
            <Badge variant={doc.isSafeScratch ? 'default' : 'secondary'}>
              {doc.isSafeScratch ? '空白草稿页' : '已保存/自绘保护'}
            </Badge>
          ) : null}
        </div>
      </section>
    </div>
  )
}
