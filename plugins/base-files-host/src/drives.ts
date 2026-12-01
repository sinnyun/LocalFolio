import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { FolioError, type FolioFsService } from '@folio/base-contract'
import { normalizeBrowsePath } from './classify.js'
import type { DriveInfo, QuickFolder } from './types.js'

export async function listDrives(fsService?: FolioFsService): Promise<DriveInfo[]> {
  if (!fsService) {
    throw new FolioError('fs_unavailable', '基础文件系统服务未就绪', 503)
  }
  const baseDrives = await fsService.listDrives()
  return baseDrives.map(d => ({
    id: d.id,
    name: d.name,
    path: d.path,
    label: d.label,
    kind: d.id === 'root' ? 'root' : d.kind,
    totalBytes: d.totalBytes,
    freeBytes: d.freeBytes,
    usedBytes: Math.max(0, d.totalBytes - d.freeBytes),
  }))
}

async function isAccessibleDir(dirPath: string): Promise<boolean> {
  try {
    const st = await fsp.stat(dirPath)
    return st.isDirectory()
  } catch {
    return false
  }
}

export interface QuickFolderPreferences {
  /** 以快捷文件夹 id 为键的名称 / 路径覆盖（系统项也可以改名换路径）。 */
  readonly overrides?: Readonly<Record<string, { readonly name?: string; readonly path?: string }>>
  /** 用户从侧栏移除的系统项 / 固定项 id，不再出现在快捷文件夹里。 */
  readonly hidden?: readonly string[]
  /** 用户新增的快捷文件夹，追加在系统项之后。 */
  readonly custom?: ReadonlyArray<{ readonly id: string; readonly name: string; readonly path: string }>
}

/** 应用用户覆盖、删除隐藏项，再追加自定义项；同名路径只保留第一次出现。 */
export function applyQuickFolderPreferences(
  folders: readonly QuickFolder[],
  preferences: QuickFolderPreferences,
): QuickFolder[] {
  const hidden = new Set(preferences.hidden ?? [])
  const overrides = preferences.overrides ?? {}
  const result: QuickFolder[] = []
  const seen = new Set<string>()

  const push = (folder: QuickFolder): void => {
    if (hidden.has(folder.id)) return
    const key = folder.path.toLowerCase()
    if (!key || seen.has(key)) return
    seen.add(key)
    result.push(folder)
  }

  for (const folder of folders) {
    const override = overrides[folder.id] ?? null
    const name = override?.name?.trim()
    const overridePath = override?.path?.trim()
    push({
      ...folder,
      name: name || folder.name,
      path: overridePath ? normalizeBrowsePath(overridePath) : folder.path,
    })
  }

  for (const custom of preferences.custom ?? []) {
    const normalized = normalizeBrowsePath(custom.path)
    if (!normalized) continue
    push({
      id: custom.id,
      name: custom.name.trim() || path.basename(normalized) || normalized,
      path: normalized,
      kind: 'pinned',
      pinned: true,
    })
  }

  return result
}

export async function listQuickFolders(
  pinnedPaths: readonly string[],
  fsService?: FolioFsService,
  preferences: QuickFolderPreferences = {},
): Promise<QuickFolder[]> {
  const home = normalizeBrowsePath(os.homedir())
  const baseFolders = fsService ? await fsService.listQuickFolders() : []
  const result: QuickFolder[] = []
  const seen = new Set<string>()

  for (const item of baseFolders) {
    const normalized = normalizeBrowsePath(item.path)
    seen.add(normalized.toLowerCase())
    result.push({
      id: item.id,
      name: item.name,
      path: normalized,
      kind: item.kind,
      pinned: false,
    })
  }

  const extraCandidates: Array<{
    id: string
    name: string
    path: string
    kind: QuickFolder['kind']
  }> = [
    ...(baseFolders.length === 0
      ? [
          { id: 'home', name: '主目录', path: home, kind: 'home' as const },
          { id: 'desktop', name: '桌面', path: path.join(home, 'Desktop'), kind: 'desktop' as const },
          { id: 'documents', name: '文档', path: path.join(home, 'Documents'), kind: 'documents' as const },
          { id: 'downloads', name: '下载', path: path.join(home, 'Downloads'), kind: 'downloads' as const },
          { id: 'pictures', name: '图片', path: path.join(home, 'Pictures'), kind: 'pictures' as const },
        ]
      : []),
    { id: 'videos', name: '视频', path: path.join(home, 'Videos'), kind: 'videos' },
    { id: 'music', name: '音乐', path: path.join(home, 'Music'), kind: 'music' },
  ]

  const extraChecks = await Promise.all(
    extraCandidates.map(async item => ({
      item,
      ok: await isAccessibleDir(item.path),
    })),
  )

  for (const { item, ok } of extraChecks) {
    if (!ok) continue
    const normalized = normalizeBrowsePath(item.path)
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push({
      id: item.id,
      name: item.name,
      path: normalized,
      kind: item.kind,
      pinned: false,
    })
  }

  for (const rawPin of pinnedPaths) {
    const normalized = normalizeBrowsePath(rawPin)
    if (!normalized) continue
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    if (!(await isAccessibleDir(normalized))) continue
    seen.add(key)
    const parsed = path.parse(normalized)
    const baseName = path.basename(normalized) || parsed.root || normalized
    result.push({
      id: `pin:${normalized}`,
      name: baseName,
      path: normalized,
      kind: 'pinned',
      pinned: true,
    })
  }

  return applyQuickFolderPreferences(result, preferences)
}
