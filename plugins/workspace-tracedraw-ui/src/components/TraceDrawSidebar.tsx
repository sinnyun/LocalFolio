import * as React from 'react'
import type { FrameViewProps } from '@folio/base-contract'
import {
  BadgeCheck,
  ExternalLink,
  FolderOpen,
  LayoutTemplate,
  MousePointerClick,
  RefreshCw,
  RotateCcw,
} from 'lucide-react'
import {
  Badge,
  Button,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@folio/base-ui-kit/client'
import { useTraceDrawContext } from '../context.js'
import { QUICK_TEXT_TAB_ID } from '../types.js'

export function TraceDrawSidebar({ frame }: FrameViewProps): React.ReactElement {
  const {
    activeTab,
    setActiveTab,
    categories,
    styles,
    busy,
    fire,
    openStyleLibrary,
    refreshStyles,
    pickStyleLibrary,
    resetStyleLibrary,
  } = useTraceDrawContext()

  const collapsed = frame.layout.leftCollapsed
  const textStyleCount = styles.groups.filter(g => g.categoryId === 'text').length

  return (
    <>
      <SidebarContent data-lf-tracedraw-sidebar="">
        <SidebarGroup>
          <SidebarGroupLabel>模板插件（样式库驱动）</SidebarGroupLabel>
          <SidebarMenu>
            {categories.map(cat => {
              const Icon = cat.id === 'material' ? LayoutTemplate : BadgeCheck
              const active = activeTab === cat.id
              return (
                <SidebarMenuItem key={cat.id}>
                  <SidebarMenuButton
                    isActive={active}
                    tooltip={cat.label}
                    onClick={() => setActiveTab(cat.id)}
                  >
                    <Icon size={16} />
                    <span className="flex-1 truncate">{cat.label}</span>
                    {!collapsed ? (
                      <Badge variant={active ? 'default' : 'secondary'} className="ml-auto text-[10px]">
                        {cat.styleCount}
                      </Badge>
                    ) : null}
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )
            })}
          </SidebarMenu>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>交互工具</SidebarGroupLabel>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={activeTab === QUICK_TEXT_TAB_ID}
                tooltip="右键添加文本"
                onClick={() => setActiveTab(QUICK_TEXT_TAB_ID)}
              >
                <MousePointerClick size={16} />
                <span className="flex-1 truncate">右键添加文本</span>
                {!collapsed ? (
                  <Badge variant={activeTab === QUICK_TEXT_TAB_ID ? 'default' : 'secondary'} className="ml-auto text-[10px]">
                    {textStyleCount}
                  </Badge>
                ) : null}
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>

      {!collapsed ? (
        <SidebarFooter className="space-y-2 border-t p-3">
          <div className="flex items-center justify-between text-xs font-medium">
            <span>全局样式库</span>
            <Badge variant="outline" className="text-[10px]">
              {styles.isCustomPath ? '自定义' : '内置默认'}
            </Badge>
          </div>
          {styles.libraryPath ? (
            <p className="truncate text-[11px] text-muted-foreground" title={styles.libraryPath}>
              {styles.libraryPath}
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-1.5">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => fire(openStyleLibrary)}>
              <ExternalLink size={12} className="mr-1" />
              编辑库
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => fire(refreshStyles)}>
              <RefreshCw size={12} className="mr-1" />
              刷新
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => fire(pickStyleLibrary)}>
              <FolderOpen size={12} className="mr-1" />
              选择文件
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => fire(resetStyleLibrary)}>
              <RotateCcw size={12} className="mr-1" />
              恢复默认
            </Button>
          </div>
        </SidebarFooter>
      ) : null}
    </>
  )
}
