import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import {
  executeActionWithConfirmation,
  type FolioNativeService,
} from '@folio/base-contract'
import { createFolioFsService } from '../../../base-fs-host/src/host.js'
import { createFolioRuntimeService, type ManagedFolioRuntime } from '../../../base-runtime-host/src/host.js'
import { createFolioStorageService } from '../../../base-storage-host/src/host.js'
import { registerWorkspaceFilesHost } from '../host.js'
import { copyEntry } from '../copy.js'
import { executeTransfer, planTransfer } from '../transfer.js'
import { searchFiles } from '../search.js'
import type { FileEntry, ListDirectoryResult } from '../types.js'

function createNativeStub(recycled: string[]): FolioNativeService {
  return {
    getThumbnail: async () => null,
    renderImageProxy: async () => null,
    pickFolder: async () => ({ supported: false, cancelled: true, folderPath: null }),
    pickFiles: async () => ({ supported: false, cancelled: true, paths: [] }),
    revealPath: async targetPath => ({ revealedPath: targetPath }),
    openPath: async targetPath => ({ openedPath: targetPath }),
    setHiddenAttribute: async () => true,
    recyclePaths: async paths => {
      for (const target of paths) {
        await fsp.rm(target, { recursive: true, force: true })
        recycled.push(target)
      }
      return { recycled: paths.length }
    },
  }
}

describe('@folio/base-files-host file operations', () => {
  let tmpDir: string
  let sampleRoot: string
  let runtime: ManagedFolioRuntime
  let disposeFiles: () => void
  let recycled: string[]

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'folio-file-ops-'))
    sampleRoot = path.join(tmpDir, 'sample')
    await fsp.mkdir(path.join(sampleRoot, 'docs'), { recursive: true })
    await fsp.writeFile(path.join(sampleRoot, 'alpha.txt'), 'alpha', 'utf8')
    await fsp.writeFile(path.join(sampleRoot, 'docs', 'beta.md'), 'beta', 'utf8')

    recycled = []
    const storage = createFolioStorageService({ dataDir: path.join(tmpDir, 'appdata') })
    runtime = createFolioRuntimeService({ storage })
    disposeFiles = registerWorkspaceFilesHost({
      runtime,
      storage,
      fs: createFolioFsService(),
      native: createNativeStub(recycled),
    })
  })

  afterEach(async () => {
    disposeFiles()
    runtime.dispose()
    await fsp.rm(tmpDir, { recursive: true, force: true })
  })

  it('creates folders and files, renames, and creates unique duplicates', async () => {
    const folder = await runtime.executeAction<{ entry: FileEntry }>(
      'files.ops.createFolder',
      { dirPath: sampleRoot, name: 'New Folder' },
    )
    expect(folder.entry.isDir).toBe(true)
    expect(await fsp.stat(path.join(sampleRoot, 'New Folder'))).toBeTruthy()

    const file = await runtime.executeAction<{ entry: FileEntry }>('files.ops.createFile', {
      dirPath: sampleRoot,
      name: 'note.txt',
      content: 'hello',
    })
    expect(file.entry.size).toBe(5)
    expect(await fsp.readFile(path.join(sampleRoot, 'note.txt'), 'utf8')).toBe('hello')

    await expect(
      runtime.executeAction('files.ops.createFolder', { dirPath: sampleRoot, name: 'New Folder' }),
    ).rejects.toMatchObject({ code: 'name_exists' })

    const renamed = await runtime.executeAction<{ entry: FileEntry; oldPath: string }>(
      'files.ops.rename',
      { path: path.join(sampleRoot, 'alpha.txt'), newName: 'alpha-renamed.txt' },
    )
    expect(renamed.entry.name).toBe('alpha-renamed.txt')
    expect(await fsp.stat(path.join(sampleRoot, 'alpha.txt')).catch(() => null)).toBeNull()

    const duplicated = await runtime.executeAction<{
      created: FileEntry[]
      failed: unknown[]
    }>('files.ops.duplicate', { paths: [path.join(sampleRoot, 'alpha-renamed.txt')] })
    expect(duplicated.failed).toEqual([])
    expect(duplicated.created).toHaveLength(1)
    expect(duplicated.created[0]?.name).toContain('副本')

    await expect(
      runtime.executeAction('files.ops.rename', {
        path: path.join(sampleRoot, 'docs'),
        newName: 'bad/name',
      }),
    ).rejects.toMatchObject({ code: 'invalid_name' })
  })

  it('recycles paths through the native service and permanently deletes behind confirmation', async () => {
    const alpha = path.join(sampleRoot, 'alpha.txt')
    const result = await runtime.executeAction<{ recycled: number; failed: string[] }>(
      'files.ops.recycle',
      { paths: [alpha] },
    )
    expect(result.recycled).toBe(1)
    expect(recycled).toEqual([path.resolve(alpha)])
    expect(await fsp.stat(alpha).catch(() => null)).toBeNull()

    const docs = path.join(sampleRoot, 'docs')
    const permanent = await executeActionWithConfirmation<{ deleted: number }>(
      runtime,
      'files.ops.deletePermanent',
      { paths: [docs] },
      { idempotencyKey: 'test-delete-docs' },
    )
    expect(permanent.deleted).toBe(1)
    expect(await fsp.stat(docs).catch(() => null)).toBeNull()

    await expect(
      runtime.executeAction(
        'files.ops.deletePermanent',
        { paths: [os.homedir()] },
        { idempotencyKey: 'test-delete-home' },
      ),
    ).rejects.toMatchObject({ code: 'confirmation_required' })
  })

  it('batch renames with a template and rejects duplicate results', async () => {
    await fsp.writeFile(path.join(sampleRoot, 'one.txt'), '1', 'utf8')
    await fsp.writeFile(path.join(sampleRoot, 'two.txt'), '2', 'utf8')

    const renamed = await runtime.executeAction<{
      renamed: Array<{ oldPath: string; newPath: string }>
    }>('files.ops.batchRename', {
      paths: [path.join(sampleRoot, 'one.txt'), path.join(sampleRoot, 'two.txt')],
      pattern: 'item-{nn}.{ext}',
      startIndex: 1,
    })
    expect(renamed.renamed.map(item => path.basename(item.newPath))).toEqual([
      'item-01.txt',
      'item-02.txt',
    ])

    await expect(
      runtime.executeAction('files.ops.batchRename', {
        paths: [path.join(sampleRoot, 'one.txt')],
        pattern: '{name}/{ext}',
      }),
    ).rejects.toMatchObject({ code: 'invalid_name' })

    await expect(
      runtime.executeAction('files.ops.batchRename', {
        paths: [path.join(sampleRoot, 'item-01.txt'), path.join(sampleRoot, 'item-02.txt')],
        pattern: 'same-name{ext}',
      }),
    ).rejects.toMatchObject({ code: 'name_conflict' })
  })

  it('reports folder usage, hashes files, and searches recursively', async () => {
    const properties = await runtime.executeAction<{
      folderStats: { files: number; folders: number; bytes: number; truncated: boolean } | null
    }>('files.ops.properties', { path: sampleRoot, includeFolderStats: true })
    expect(properties.folderStats?.files).toBeGreaterThanOrEqual(2)
    expect(properties.folderStats?.truncated).toBe(false)

    const hash = await runtime.executeAction<{ algorithm: string; hash: string }>(
      'files.ops.hash',
      { path: path.join(sampleRoot, 'alpha.txt') },
    )
    expect(hash.hash).toBe(createHash('sha256').update('alpha').digest('hex'))

    const found = await runtime.executeAction<{
      entries: FileEntry[]
      truncated: boolean
    }>('files.search', { rootPath: sampleRoot, query: '*.md' })
    expect(found.entries.map(entry => entry.name)).toEqual(['beta.md'])
    expect(found.truncated).toBe(false)

    const negative = await searchFiles({ rootPath: sampleRoot, query: 'b -alpha' })
    expect(negative.entries.some(entry => entry.name === 'beta.md')).toBe(true)
  })

  it('reports the full count with a partial name-sorted snapshot and propagates cancellation', async () => {
    const first = await runtime.executeAction<ListDirectoryResult>('files.list', {
      path: sampleRoot,
      entryLimit: 1,
      nameSortDir: 'asc',
    })
    expect(first.entries.map(entry => entry.name)).toEqual(['docs'])
    expect(first).toMatchObject({ partial: true, totalEntries: 2, truncated: false })

    const controller = new AbortController()
    controller.abort()
    await expect(runtime.executeAction('files.list', { path: sampleRoot }, {
      signal: controller.signal,
    })).rejects.toThrow()
  })

  it('checks transfer collisions before recursively counting directory contents', async () => {
    const destDir = path.join(tmpDir, 'destination')
    await fsp.mkdir(path.join(destDir, 'docs'), { recursive: true })
    const sources = [path.join(sampleRoot, 'docs')]
    const plan = await planTransfer({ sources, destDir, mode: 'copy', measureDirectories: false })
    expect(plan.collisions).toHaveLength(1)
    expect(plan).toMatchObject({ complete: false, totalFiles: 0 })
    const measured = await planTransfer({ sources, destDir, mode: 'copy' })
    expect(measured).toMatchObject({ complete: true, totalFiles: 1 })
  })

  it('plans and executes copy/move transfers with conflict policies', async () => {
    const dest = path.join(sampleRoot, 'dest')
    await fsp.mkdir(dest)

    const plan = await planTransfer({
      sources: [path.join(sampleRoot, 'alpha.txt'), path.join(sampleRoot, 'docs')],
      destDir: dest,
      mode: 'copy',
    })
    expect(plan.blocked).toEqual([])
    expect(plan.items).toHaveLength(2)
    expect(plan.totalFiles).toBeGreaterThanOrEqual(2)

    const copied = await executeTransfer({
      sources: [path.join(sampleRoot, 'alpha.txt')],
      destDir: dest,
      mode: 'copy',
      conflict: 'rename',
    })
    expect(copied.items[0]?.status).toBe('succeeded')
    expect(await fsp.readFile(path.join(dest, 'alpha.txt'), 'utf8')).toBe('alpha')

    // Copy again with rename keeps both files.
    const copiedAgain = await executeTransfer({
      sources: [path.join(sampleRoot, 'alpha.txt')],
      destDir: dest,
      mode: 'copy',
      conflict: 'rename',
    })
    expect(copiedAgain.items[0]?.targetPath).not.toBe(path.join(dest, 'alpha.txt'))

    // Move uses rename in place and removes the source.
    const moveSource = path.join(sampleRoot, 'move-me.txt')
    await fsp.writeFile(moveSource, 'move', 'utf8')
    const moved = await executeTransfer({
      sources: [moveSource],
      destDir: dest,
      mode: 'move',
      conflict: 'rename',
    })
    expect(moved.items[0]?.status).toBe('succeeded')
    expect(await fsp.stat(moveSource).catch(() => null)).toBeNull()
    expect(await fsp.readFile(path.join(dest, 'move-me.txt'), 'utf8')).toBe('move')

    // Copying a file into its own folder is a collision; rename keeps both files.
    const selfPlan = await planTransfer({
      sources: [path.join(sampleRoot, 'alpha.txt')],
      destDir: sampleRoot,
      mode: 'copy',
    })
    expect(selfPlan.collisions).toHaveLength(1)
    const selfCopy = await executeTransfer({
      sources: [path.join(sampleRoot, 'alpha.txt')],
      destDir: sampleRoot,
      mode: 'copy',
      conflict: 'rename',
    })
    expect(selfCopy.items[0]?.targetPath).not.toBe(path.join(sampleRoot, 'alpha.txt'))
    expect(await fsp.readFile(path.join(sampleRoot, 'alpha.txt'), 'utf8')).toBe('alpha')

    const selfOverwrite = await executeTransfer({
      sources: [path.join(sampleRoot, 'alpha.txt')],
      destDir: sampleRoot,
      mode: 'copy',
      conflict: 'overwrite',
    })
    expect(selfOverwrite.items[0]?.status).toBe('failed')
    expect(await fsp.readFile(path.join(sampleRoot, 'alpha.txt'), 'utf8')).toBe('alpha')

    // Direct engine copy handles nested directories.
    const nestedTarget = path.join(dest, 'docs-copy')
    const stats = await copyEntry(path.join(sampleRoot, 'docs'), nestedTarget)
    expect(stats.folders).toBe(1)
    expect(await fsp.readFile(path.join(nestedTarget, 'beta.md'), 'utf8')).toBe('beta')
  })

  it('refuses to move a folder into itself and blocks drive roots', async () => {
    await fsp.mkdir(path.join(sampleRoot, 'docs', 'nested'))
    const plan = await planTransfer({
      sources: [path.join(sampleRoot, 'docs')],
      destDir: path.join(sampleRoot, 'docs', 'nested'),
      mode: 'move',
    })
    expect(plan.blocked).toHaveLength(1)
    expect(plan.blocked[0]?.reason).toContain('自身')

    await expect(
      runtime.executeAction('files.ops.rename', {
        path: path.parse(sampleRoot).root,
        newName: 'root-renamed',
      }),
    ).rejects.toMatchObject({ code: 'protected_path' })
  })
})
