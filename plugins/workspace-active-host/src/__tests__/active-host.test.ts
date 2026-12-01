import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFolioRuntimeService, type ManagedFolioRuntime } from '../../../base-runtime-host/src/host.js'
import { createFolioStorageService } from '../../../base-storage-host/src/host.js'
import { LIVENESS_TOTAL_BUDGET_MS, probeDirectories } from '../liveness.js'
import { normalizeProjectPath } from '../paths.js'
import { registerWorkspaceActiveHost } from '../host.js'
import type { ActiveProjectRecord, ActiveProjectsListResult } from '../types.js'

describe('@folio/workspace-active-host', () => {
  let tmpDir: string
  let dataDir: string
  let projectA: string
  let projectB: string
  let runtime: ManagedFolioRuntime
  let dispose: () => void

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'folio-active-host-'))
    dataDir = path.join(tmpDir, 'appdata')
    projectA = path.join(tmpDir, '2024-客户A')
    projectB = path.join(tmpDir, '2024-客户B')
    await fsp.mkdir(projectA, { recursive: true })
    await fsp.mkdir(projectB, { recursive: true })

    const storage = createFolioStorageService({ dataDir })
    runtime = createFolioRuntimeService({ storage, admit: () => true })
    dispose = registerWorkspaceActiveHost({ runtime, storage })
  })

  afterEach(async () => {
    dispose()
    await fsp.rm(tmpDir, { recursive: true, force: true })
  })

  it('adds, renames, relinks, selects and removes a project through its whole life cycle', async () => {
    const added = await runtime.executeAction<ActiveProjectRecord>('active.projects.add', {
      path: projectA,
    })
    expect(added.displayName).toBe('2024-客户A')
    expect(added.path).toBe(normalizeProjectPath(projectA))

    const renamed = await runtime.executeAction<ActiveProjectRecord>('active.projects.rename', {
      path: projectA,
      displayName: '客户A',
    })
    expect(renamed.displayName).toBe('客户A')
    // 只改标签，不动磁盘。
    await expect(fsp.stat(projectA)).resolves.toBeTruthy()

    const moved = path.join(tmpDir, '2024-客户A-改名')
    await fsp.rename(projectA, moved)
    const relinked = await runtime.executeAction<ActiveProjectRecord>('active.projects.relink', {
      path: projectA,
      newPath: moved,
    })
    expect(relinked.path).toBe(normalizeProjectPath(moved))
    expect(relinked.displayName).toBe('客户A')

    const selected = await runtime.executeAction<{ lastSelectedPath: string | null }>(
      'active.projects.select',
      { path: moved },
    )
    expect(selected.lastSelectedPath).toBe(normalizeProjectPath(moved))

    const list = await runtime.executeAction<ActiveProjectsListResult>('active.projects.list', {})
    expect(list.projects).toHaveLength(1)
    expect(list.projects[0]?.missing).toBe(false)
    expect(list.lastSelectedPath).toBe(normalizeProjectPath(moved))

    await runtime.executeAction('active.projects.remove', { path: moved })
    const afterRemove = await runtime.executeAction<ActiveProjectsListResult>(
      'active.projects.list',
      {},
    )
    expect(afterRemove.projects).toHaveLength(0)
    expect(afterRemove.lastSelectedPath).toBeNull()
    // 移除记录不碰磁盘。
    await expect(fsp.stat(moved)).resolves.toBeTruthy()
  })

  it('is idempotent when adding the same folder twice', async () => {
    const first = await runtime.executeAction<ActiveProjectRecord>('active.projects.add', {
      path: projectA,
    })
    const second = await runtime.executeAction<ActiveProjectRecord>('active.projects.add', {
      path: projectA,
      displayName: '不该生效的名字',
    })
    expect(second.path).toBe(first.path)
    expect(second.displayName).toBe(first.displayName)

    const list = await runtime.executeAction<ActiveProjectsListResult>('active.projects.list', {})
    expect(list.projects).toHaveLength(1)
  })

  it('rejects relative paths and files', async () => {
    await expect(
      runtime.executeAction('active.projects.add', { path: 'relative/folder' }),
    ).rejects.toMatchObject({ code: 'invalid_path' })

    const filePath = path.join(tmpDir, 'not-a-folder.txt')
    await fsp.writeFile(filePath, 'x', 'utf8')
    await expect(
      runtime.executeAction('active.projects.add', { path: filePath }),
    ).rejects.toMatchObject({ code: 'not_a_directory' })
  })

  it('reports a deleted folder as missing instead of throwing', async () => {
    await runtime.executeAction('active.projects.add', { path: projectA })
    await runtime.executeAction('active.projects.add', { path: projectB })
    await fsp.rm(projectA, { recursive: true, force: true })

    const list = await runtime.executeAction<ActiveProjectsListResult>('active.projects.list', {})
    const missing = list.projects.find(project => project.path === normalizeProjectPath(projectA))
    const alive = list.projects.find(project => project.path === normalizeProjectPath(projectB))

    expect(missing?.missing).toBe(true)
    expect(missing?.missingReason).toBe('not-found')
    expect(alive?.missing).toBe(false)
  })

  it('refuses to relink onto a folder that is already marked', async () => {
    await runtime.executeAction('active.projects.add', { path: projectA })
    await runtime.executeAction('active.projects.add', { path: projectB })

    await expect(
      runtime.executeAction('active.projects.relink', { path: projectA, newPath: projectB }),
    ).rejects.toMatchObject({ code: 'duplicate_project' })
  })
})

describe('normalizeProjectPath', () => {
  // 存储键按平台规则归一：Windows 上小写（文件系统不区分大小写），POSIX 上原样保留
  // （`/tmp/x` 若被改写成 `\tmp\x`，这台机器上就打不开了）。
  it.runIf(process.platform === 'win32')('lowercases and unifies separators on Windows', () => {
    expect(normalizeProjectPath('D:/Work/客户A/')).toBe('d:\\work\\客户a')
  })

  it.runIf(process.platform !== 'win32')('keeps the path usable on disk outside Windows', () => {
    expect(normalizeProjectPath('/tmp/folio/2024-客户A')).toBe('/tmp/folio/2024-客户A')
  })
})

describe('probeDirectories', () => {
  it('returns a timed-out entry instead of hanging on a stat that never settles', async () => {
    vi.useFakeTimers()
    try {
      const pending = probeDirectories(['D:\\slow\\a', 'D:\\slow\\b'], {
        stat: () => new Promise(() => {}),
        statTimeoutMs: 200,
        concurrency: 2,
        totalBudgetMs: 1000,
      })
      await vi.advanceTimersByTimeAsync(1200)
      const results = await pending

      expect(results.get('D:\\slow\\a')).toEqual({ missing: false, timedOut: true })
      expect(results.get('D:\\slow\\b')).toEqual({ missing: false, timedOut: true })
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the whole batch inside its total budget', async () => {
    const startedAt = Date.now()
    const targets = Array.from({ length: 40 }, (_, index) => `D:\\slow\\${index}`)
    const results = await probeDirectories(targets, {
      stat: () => new Promise(() => {}),
      statTimeoutMs: LIVENESS_TOTAL_BUDGET_MS,
      concurrency: 8,
      totalBudgetMs: 150,
    })
    const elapsed = Date.now() - startedAt

    expect(elapsed).toBeLessThan(1500)
    expect(results.size).toBe(targets.length)
    for (const value of results.values()) {
      expect(value.timedOut).toBe(true)
    }
  })
})
