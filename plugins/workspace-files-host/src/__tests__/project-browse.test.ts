import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createFolioFsService } from '../../../base-fs-host/src/host.js'
import { createFolioRuntimeService, type ManagedFolioRuntime } from '../../../base-runtime-host/src/host.js'
import { createFolioStorageService } from '../../../base-storage-host/src/host.js'
import { registerWorkspaceFilesHost, type ShellThumbProvider } from '../host.js'
import type { FilesProjectProvider } from '../project-browse.js'
import type { FileInspectResult, ListDirectoryResult } from '../types.js'

const PROJECT_ID = 'prj_test'

interface FakeProjectFile {
  readonly relPath: string
  readonly name: string
  readonly size: number
  readonly mtimeMs: number
  readonly thumbKey: string | null
  readonly archiveOnly: boolean
  /** 归档内文件「提取」后的实体路径；非归档条目为空。 */
  readonly materializedPath?: string
}

function posixRelative(root: string, target: string): string | null {
  const rel = path.relative(root, target)
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join('/')
}

describe('@folio/workspace-files-host project browsing', () => {
  let tmpDir: string
  let projectDir: string
  let cacheDir: string
  let runtime: ManagedFolioRuntime
  let disposeFiles: () => void
  let project: FakeProjectFile[]
  let nativeCalls: { previewed: string[]; opened: string[]; revealed: string[] }

  const projectRecord = (): {
    readonly id: string
    readonly libraryId: string
    readonly name: string
    readonly path: string
    readonly fileCount: number
    readonly totalBytes: number
    readonly archived: boolean
    readonly archiveBytes: number | null
    readonly archiveFileName: string | null
  } => ({
    id: PROJECT_ID,
    libraryId: 'lib_test',
    name: 'Archive Demo',
    path: projectDir,
    fileCount: project.length,
    totalBytes: project.reduce((acc, item) => acc + item.size, 0),
    archived: true,
    archiveBytes: 1024,
    archiveFileName: 'Archive Demo.zpaq',
  })

  const createProvider = (): FilesProjectProvider => ({
    async findProjectForPath(targetPath) {
      const relPath = posixRelative(projectDir, targetPath)
      if (relPath === null) return null
      return { project: projectRecord(), relPath }
    },
    async listProjectDirectory(_projectId, relDir) {
      const dir = relDir.replace(/\\/g, '/')
      const prefix = dir ? `${dir}/` : ''
      const seenDirs = new Set<string>()
      const entries: Array<{
        relPath: string
        name: string
        isDir: boolean
        size: number
        mtimeMs: number
        thumbKey: string | null
        archiveOnly: boolean
      }> = []
      for (const file of project) {
        if (!file.relPath.startsWith(prefix)) continue
        const rest = file.relPath.slice(prefix.length)
        const slash = rest.indexOf('/')
        if (slash >= 0) {
          const name = rest.slice(0, slash)
          if (seenDirs.has(name)) continue
          seenDirs.add(name)
          entries.push({
            relPath: `${prefix}${name}`,
            name,
            isDir: true,
            size: 0,
            mtimeMs: 0,
            thumbKey: null,
            archiveOnly: true,
          })
          continue
        }
        entries.push({
          relPath: file.relPath,
          name: file.name,
          isDir: false,
          size: file.size,
          mtimeMs: file.mtimeMs,
          thumbKey: file.thumbKey,
          archiveOnly: file.archiveOnly,
        })
      }
      return { project: projectRecord(), relDir: dir, entries }
    },
    async resolveProjectFile(_projectId, relPath, purpose) {
      const file = project.find(item => item.relPath === relPath)
      if (!file?.materializedPath) return null
      return {
        localPath: file.materializedPath,
        extractedFromArchive: purpose !== 'reveal',
        thumbKey: file.thumbKey,
      }
    },
  })

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'folio-files-project-'))
    projectDir = path.join(tmpDir, 'library', 'Archive Demo')
    cacheDir = path.join(tmpDir, 'cache')
    await fsp.mkdir(path.join(projectDir, 'renders'), { recursive: true })
    await fsp.mkdir(cacheDir, { recursive: true })
    await fsp.writeFile(path.join(projectDir, 'Archive Demo.zpaq'), 'volume')
    await fsp.writeFile(path.join(projectDir, 'live.txt'), 'live on disk', 'utf8')

    // 归档内文件的「提取结果」：真实存在的缓存文件，供预览 / 打开 / 复制使用。
    const extractedPsd = path.join(cacheDir, 'inside.psd')
    await fsp.writeFile(extractedPsd, 'psd-bytes')
    const extractedNote = path.join(cacheDir, 'note.md')
    await fsp.writeFile(extractedNote, '# 归档内的说明\n第二行', 'utf8')

    project = [
      {
        relPath: 'live.txt',
        name: 'live.txt',
        size: 12,
        mtimeMs: 1700000000000,
        thumbKey: 'tk_live',
        archiveOnly: false,
      },
      {
        relPath: 'inside.psd',
        name: 'inside.psd',
        size: 4096,
        mtimeMs: 1700000001000,
        thumbKey: 'tk_psd',
        archiveOnly: true,
        materializedPath: extractedPsd,
      },
      {
        relPath: 'notes/note.md',
        name: 'note.md',
        size: 128,
        mtimeMs: 1700000002000,
        thumbKey: 'tk_note',
        archiveOnly: true,
        materializedPath: extractedNote,
      },
    ]

    nativeCalls = { previewed: [], opened: [], revealed: [] }
    const storage = createFolioStorageService({ dataDir: path.join(tmpDir, 'appdata') })
    runtime = createFolioRuntimeService({ storage, admit: () => true, trustedOrigins: [] })
    const thumbProvider: ShellThumbProvider = {
      async getThumbnail() {
        return null
      },
      dispose() {},
    }
    disposeFiles = registerWorkspaceFilesHost({
      runtime,
      storage,
      fs: createFolioFsService(),
      thumbProvider,
      projects: () => createProvider(),
      native: {
        async getThumbnail() {
          return null
        },
        async renderImageProxy() {
          return null
        },
        async pickFolder() {
          return { supported: true, cancelled: true, folderPath: null }
        },
        async pickFiles() {
          return { supported: true, cancelled: true, paths: [] }
        },
        async revealPath(targetPath) {
          nativeCalls.revealed.push(targetPath)
          return { revealedPath: targetPath }
        },
        async openPath(targetPath) {
          nativeCalls.opened.push(targetPath)
          return { openedPath: targetPath }
        },
        async setHiddenAttribute() {
          return true
        },
        async previewPath(targetPath) {
          nativeCalls.previewed.push(targetPath)
          return { supported: true, reason: 'ok' as const, previewedPath: targetPath }
        },
      },
    })
  })

  afterEach(async () => {
    disposeFiles()
    runtime.dispose()
    await fsp.rm(tmpDir, { recursive: true, force: true })
  })

  it('merges manifest entries into the directory listing and hides archive volumes', async () => {
    const listing = await runtime.executeAction<ListDirectoryResult>('files.list', {
      path: projectDir,
    })

    const names = listing.entries.map(entry => entry.name)
    expect(names).not.toContain('Archive Demo.zpaq')
    expect(names).toContain('live.txt')
    expect(listing.project).toMatchObject({ id: PROJECT_ID, archived: true })
    expect(listing.archiveOnly).toBe(false)

    const live = listing.entries.find(entry => entry.name === 'live.txt')!
    expect(live.archiveOnly).toBe(false)
    expect(live.projectId).toBe(PROJECT_ID)
    expect(live.projectRelPath).toBe('live.txt')

    const archived = listing.entries.find(entry => entry.name === 'inside.psd')!
    expect(archived.archiveOnly).toBe(true)
    expect(archived.category).toBe('image')
    expect(archived.projectThumbKey).toBe('tk_psd')
    expect(archived.size).toBe(4096)

    const folder = listing.entries.find(entry => entry.name === 'notes')!
    expect(folder.isDir).toBe(true)
    expect(folder.archiveOnly).toBe(true)
  })

  it('reads archive-only directories from the manifest even when they are missing on disk', async () => {
    const listing = await runtime.executeAction<ListDirectoryResult>('files.list', {
      path: path.join(projectDir, 'notes'),
    })
    expect(listing.archiveOnly).toBe(true)
    expect(listing.entries.map(entry => entry.name)).toContain('note.md')
  })

  it('resolves archive-only files through the project resolver for preview, open, and reveal', async () => {
    const virtualPath = path.join(projectDir, 'inside.psd')

    const preview = await runtime.executeAction<{ extractedFromArchive: boolean }>('files.preview', {
      path: virtualPath,
    })
    expect(preview.extractedFromArchive).toBe(true)
    expect(nativeCalls.previewed[0]).toContain('inside.psd')

    const open = await runtime.executeAction<{ extractedFromArchive: boolean }>('files.ops.open', {
      path: virtualPath,
    })
    expect(open.extractedFromArchive).toBe(true)
    expect(nativeCalls.opened[0]).toContain('inside.psd')

    await runtime.executeAction('files.reveal', { path: path.join(projectDir, 'notes', 'note.md') })
    expect(nativeCalls.revealed[0]).toContain('note.md')

    const materialized = await runtime.executeAction<{
      results: Array<{ path: string; localPath: string | null; archiveOnly: boolean }>
    }>('files.project.materialize', {
      paths: [virtualPath, path.join(projectDir, 'live.txt')],
    })
    expect(materialized.results[0]).toMatchObject({
      path: virtualPath,
      archiveOnly: true,
    })
    expect(materialized.results[0]?.localPath).toContain('inside.psd')
    expect(materialized.results[1]).toMatchObject({
      path: path.join(projectDir, 'live.txt'),
      archiveOnly: false,
    })
    expect(materialized.results[1]?.localPath).toBe(path.join(projectDir, 'live.txt'))
  })

  it('inspects archive-only files against the extracted copy but keeps project routes', async () => {
    const notePath = path.join(projectDir, 'notes', 'note.md')
    const note = await runtime.executeAction<FileInspectResult>('files.inspect', {
      path: notePath,
    })

    expect(note.readonly).toBe(true)
    expect(note.entry.archiveOnly).toBe(true)
    expect(note.entry.projectId).toBe(PROJECT_ID)
    expect(note.textPreview).toContain('归档内的说明')
    expect(note.resolvedPath).toContain('note.md')
    expect(note.mediaUrl).toBeNull()
    // Markdown 在文件浏览器里不生成缩略图，因此没有缩略图地址。
    expect(note.thumbUrl).toBeNull()

    const psdPath = path.join(projectDir, 'inside.psd')
    const psd = await runtime.executeAction<FileInspectResult>('files.inspect', {
      path: psdPath,
    })
    expect(psd.entry.category).toBe('image')
    expect(psd.thumbUrl).toContain('/lf/projects/thumb?')
    expect(psd.thumbUrl).toContain('projectId=prj_test')
    expect(psd.thumbUrl).toContain('tk=tk_psd')
  })
})
