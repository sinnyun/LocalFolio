import * as React from 'react'
import { Check, FolderSearch, Pencil, Pin, Plus, Trash2, X } from 'lucide-react'
import {
  Badge,
  Button,
  FolioDialog,
  FolioDialogContent,
  FolioDialogDescription,
  FolioDialogFooter,
  FolioDialogHeader,
  FolioDialogTitle,
  FolioInput,
  cn,
} from '@folio/base-ui-kit/client'
import { useFilesActions, useFilesDialogs, useFilesSidebarData } from '../context.js'
import type { QuickFolder } from '../types.js'

function folderBaseName(targetPath: string): string {
  const parts = targetPath.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] || targetPath
}

function folderSourceLabel(folder: QuickFolder): string {
  if (folder.id.startsWith('custom:')) return '自定义'
  if (folder.id.startsWith('pin:')) return '固定'
  return '系统'
}

interface QuickFolderRowProps {
  readonly folder: QuickFolder
  readonly editing: boolean
  readonly draftName: string
  readonly draftPath: string
  readonly saving: boolean
  readonly onDraftNameChange: (value: string) => void
  readonly onDraftPathChange: (value: string) => void
  readonly onStartEdit: () => void
  readonly onCancelEdit: () => void
  readonly onSave: () => void
  readonly onRemove: () => void
  readonly onBrowse: () => void
}

function QuickFolderRow({
  folder,
  editing,
  draftName,
  draftPath,
  saving,
  onDraftNameChange,
  onDraftPathChange,
  onStartEdit,
  onCancelEdit,
  onSave,
  onRemove,
  onBrowse,
}: QuickFolderRowProps): React.ReactElement {
  if (editing) {
    return (
      <div
        data-lf-quick-folder-row={folder.id}
        className="space-y-2 rounded-lg border border-primary/30 bg-accent/30 p-2.5"
      >
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <FolioInput
            size="sm"
            value={draftName}
            placeholder="显示名称"
            aria-label="快捷文件夹名称"
            data-lf-quick-folder-edit-name={folder.id}
            onChange={event => onDraftNameChange(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') onSave()
              if (event.key === 'Escape') onCancelEdit()
            }}
          />
          <div className="flex items-center gap-1">
            <FolioInput
              size="sm"
              value={draftPath}
              placeholder="文件夹路径"
              aria-label="快捷文件夹路径"
              data-lf-quick-folder-edit-path={folder.id}
              onChange={event => onDraftPathChange(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') onSave()
                if (event.key === 'Escape') onCancelEdit()
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="选择文件夹"
              aria-label="选择文件夹"
              onClick={onBrowse}
            >
              <FolderSearch size={13} />
            </Button>
          </div>
        </div>
        <div className="flex items-center justify-end gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onCancelEdit}
            disabled={saving}
          >
            <X size={12} />
            取消
          </Button>
          <Button
            type="button"
            variant="default"
            size="xs"
            data-lf-quick-folder-save={folder.id}
            onClick={onSave}
            disabled={saving || !draftPath.trim()}
          >
            <Check size={12} />
            保存
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div
      data-lf-quick-folder-row={folder.id}
      className="group flex items-center gap-2.5 rounded-lg border border-border bg-background px-2.5 py-2"
    >
      <Pin size={14} className={cn('shrink-0', folder.pinned ? 'text-sky-500' : 'text-muted-foreground')} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-xs font-medium">{folder.name}</span>
          <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px]">
            {folderSourceLabel(folder)}
          </Badge>
        </div>
        <div className="truncate text-[10px] text-muted-foreground" title={folder.path}>
          {folder.path}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          title="编辑名称或路径"
          aria-label={`编辑快捷文件夹 ${folder.name}`}
          data-lf-quick-folder-edit={folder.id}
          onClick={onStartEdit}
        >
          <Pencil size={12} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          title="从快捷文件夹移除"
          aria-label={`移除快捷文件夹 ${folder.name}`}
          data-lf-quick-folder-remove={folder.id}
          onClick={onRemove}
          className="hover:text-destructive"
        >
          <Trash2 size={12} />
        </Button>
      </div>
    </div>
  )
}

export function QuickFoldersManagerDialog(): React.ReactElement {
  const { roots } = useFilesSidebarData()
  const { quickFoldersManagerOpen } = useFilesDialogs()
  const {
    setQuickFoldersManagerOpen,
    addQuickFolder,
    updateQuickFolder,
    removeQuickFolder,
    pickFolder,
  } = useFilesActions()

  const folders = roots?.quickFolders ?? []

  const [addName, setAddName] = React.useState('')
  const [addPath, setAddPath] = React.useState('')
  const [adding, setAdding] = React.useState(false)

  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [draftName, setDraftName] = React.useState('')
  const [draftPath, setDraftPath] = React.useState('')
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => {
    if (!quickFoldersManagerOpen) {
      setEditingId(null)
      setAddName('')
      setAddPath('')
    }
  }, [quickFoldersManagerOpen])

  const startEdit = (folder: QuickFolder): void => {
    setEditingId(folder.id)
    setDraftName(folder.name)
    setDraftPath(folder.path)
  }

  const browseInto = async (
    initialDir: string,
    apply: (folderPath: string) => void,
  ): Promise<void> => {
    const picked = await pickFolder({ title: '选择快捷文件夹', initialDir })
    if (picked) apply(picked)
  }

  const handleAdd = async (): Promise<void> => {
    const targetPath = addPath.trim()
    if (!targetPath || adding) return
    setAdding(true)
    try {
      const ok = await addQuickFolder({
        path: targetPath,
        name: addName.trim() || undefined,
      })
      if (ok) {
        setAddName('')
        setAddPath('')
      }
    } finally {
      setAdding(false)
    }
  }

  const handleSave = async (id: string): Promise<void> => {
    if (saving) return
    setSaving(true)
    try {
      const ok = await updateQuickFolder({
        id,
        name: draftName.trim() || undefined,
        path: draftPath.trim() || undefined,
      })
      if (ok) setEditingId(null)
    } finally {
      setSaving(false)
    }
  }

  return (
    <FolioDialog open={quickFoldersManagerOpen} onOpenChange={setQuickFoldersManagerOpen}>
      <FolioDialogContent
        data-lf-quick-folders-dialog=""
        className="w-[min(720px,calc(100vw-32px))] max-w-none"
      >
        <FolioDialogHeader>
          <FolioDialogTitle>管理快捷文件夹</FolioDialogTitle>
          <FolioDialogDescription>
            添加常用目录、修改显示名称或目标路径，也可以移除系统默认项。修改只影响左侧快捷入口，不会移动磁盘上的文件。
          </FolioDialogDescription>
        </FolioDialogHeader>

        <div className="space-y-3">
          <div className="rounded-xl border border-dashed border-border bg-muted/20 p-3">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <Plus size={13} />
              添加快捷文件夹
            </div>
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
              <FolioInput
                size="sm"
                placeholder="显示名称（可选）"
                aria-label="新快捷文件夹名称"
                data-lf-quick-folder-add-name=""
                value={addName}
                onChange={event => setAddName(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Enter') void handleAdd()
                }}
              />
              <div className="flex items-center gap-1">
                <FolioInput
                  size="sm"
                  placeholder="例如 D:\\素材库"
                  aria-label="新快捷文件夹路径"
                  data-lf-quick-folder-add-path=""
                  value={addPath}
                  onChange={event => setAddPath(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter') void handleAdd()
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  title="选择文件夹"
                  aria-label="选择文件夹"
                  onClick={() =>
                    void browseInto(addPath.trim(), picked => {
                      setAddPath(picked)
                      if (!addName.trim()) setAddName(folderBaseName(picked))
                    })
                  }
                >
                  <FolderSearch size={13} />
                </Button>
              </div>
              <Button
                type="button"
                variant="default"
                size="sm"
                data-lf-quick-folder-add=""
                disabled={adding || !addPath.trim()}
                onClick={() => void handleAdd()}
              >
                <Plus size={13} />
                添加
              </Button>
            </div>
          </div>

          <div className="max-h-[52vh] space-y-1.5 overflow-y-auto pr-0.5">
            {folders.length === 0 ? (
              <div className="rounded-lg border border-border bg-muted/20 px-3 py-8 text-center text-xs text-muted-foreground">
                暂无快捷文件夹，从上方添加一个常用目录。
              </div>
            ) : (
              folders.map(folder => (
                <QuickFolderRow
                  key={folder.id}
                  folder={folder}
                  editing={editingId === folder.id}
                  draftName={draftName}
                  draftPath={draftPath}
                  saving={saving}
                  onDraftNameChange={setDraftName}
                  onDraftPathChange={setDraftPath}
                  onStartEdit={() => startEdit(folder)}
                  onCancelEdit={() => setEditingId(null)}
                  onSave={() => void handleSave(folder.id)}
                  onRemove={() => {
                    if (editingId === folder.id) setEditingId(null)
                    void removeQuickFolder(folder.id)
                  }}
                  onBrowse={() =>
                    void browseInto(draftPath || folder.path, picked => setDraftPath(picked))
                  }
                />
              ))
            )}
          </div>
        </div>

        <FolioDialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setQuickFoldersManagerOpen(false)}
          >
            完成
          </Button>
        </FolioDialogFooter>
      </FolioDialogContent>
    </FolioDialog>
  )
}

