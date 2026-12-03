import fsp from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type {
  LibraryIndex,
  ProjectCheckResult,
  ProjectDetailResult,
  TaskSnapshot,
} from '@folio/base-contract'
import { defineAction, executeActionWithConfirmation } from '@folio/base-contract'
import { createFolioFsService } from '../../../base-fs-host/src/host.js'
import { isZpaqfranzVersionAtLeast } from '../archive-tool.js'
import type { ArchiveToolStatus } from '../types.js'
import {
  cleanupHarnessState,
  createArchiveHarness,
  createFakeZpaqRunner,
  makeTempDir,
  waitForTasksDone,
} from './helpers/archive-host-harness.js'

afterEach(cleanupHarnessState)

describe('@folio/feature-archive-host', () => {
  it('packs a canvas through the existing queue, keeps the sources, and exports its metadata for recovery', async () => {
    const { runtime, tasks, projects, libRoot, nativeCalls } = await createArchiveHarness({
      runner: createFakeZpaqRunner(),
    })
    const projectPath = path.join(libRoot, 'Canvas Archive')
    await fsp.mkdir(projectPath)
    await fsp.writeFile(path.join(projectPath, 'final.txt'), 'retained final file')
    const toolDir = await makeTempDir()
    const fakeExe = path.join(toolDir, 'zpaqfranz.exe')
    await fsp.writeFile(fakeExe, Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.alloc(50 * 1024)]))
    await runtime.executeAction('archive.settings.update', { customBinaryPath: fakeExe })
    runtime.registerAction(defineAction({
      id: 'active.projects.list',
      title: 'List active test projects',
      tier: 'read',
      input: z.object({}),
      run: () => ({ projects: [{ path: projectPath, missing: false }] }),
    }))
    const { projectId } = await projects.service.readProjectCanvas(projectPath)
    const canvas = { version: 1, branches: [{ id: 'main', name: '原版' }] }
    await projects.service.writeProjectCanvas(projectPath, canvas)
    await runtime.executeAction('projects.libraries.add', { rootPath: libRoot })
    await waitForTasksDone(runtime, 'projects')
    const job = await runtime.executeAction<{ projectId: string; mode: string; task: TaskSnapshot }>(
      'archive.projectCanvas.queue', { rootPath: projectPath },
    )
    expect(job).toMatchObject({ projectId, mode: 'pack' })
    await waitForTasksDone(runtime, 'projects')
    expect(tasks.service.getTask(job.task.id)).toMatchObject({ status: 'completed' })
    expect(await fsp.readFile(path.join(projectPath, 'final.txt'), 'utf8')).toBe('retained final file')
    expect(nativeCalls.recycled).toEqual([])

    const portable = await runtime.executeAction<{
      exportedPath: string
      exportedMetaDirectory: string
    }>('archive.project.exportArchive', {
      projectId,
      destDir: await makeTempDir(),
      reveal: false,
    })
    const portableRoot = path.dirname(portable.exportedPath)
    expect(path.dirname(portable.exportedMetaDirectory)).toBe(portableRoot)
    const recovered = await projects.service.readProjectCanvas(portableRoot)
    expect(recovered).toMatchObject({ projectId, document: canvas, archived: true })
    expect(recovered.files).toEqual(expect.arrayContaining([expect.objectContaining({ relPath: 'final.txt' })]))

    const match = await projects.service.findProjectForPath(path.join(portableRoot, 'final.txt'))
    expect(match).toMatchObject({ project: { id: projectId }, relPath: 'final.txt' })
    const listing = await projects.service.listProjectDirectory(projectId, '')
    expect(listing?.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ relPath: 'final.txt', archiveOnly: true }),
    ]))
    const resolved = await projects.service.resolveProjectFile(projectId, 'final.txt', 'media')
    expect(resolved).toBeTruthy()
    expect(await fsp.readFile(resolved!.localPath, 'utf8')).toBe('retained final file')
  })

  it('queues unique unarchived projects in the requested order and continues after verification fails', async () => {
    const runner = createFakeZpaqRunner()
    const events: string[] = []
    const h = await createArchiveHarness({
      runner: {
        ...runner,
        async add(opts) {
          events.push(`add:${path.basename(opts.projectPath)}`)
          await runner.add(opts)
        },
        async test(opts) {
          const name = path.basename(opts.projectPath)
          events.push(`verify:${name}`)
          if (name === 'Fails') throw new Error('verification failed')
        },
      },
    })
    const { libRoot, runtime, tasks, projects } = h
    const fakeExe = path.join(h.dataDir, 'zpaqfranz.exe')
    await fsp.writeFile(fakeExe, Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.alloc(50 * 1024)]))
    for (const name of ['Archived', 'Fails', 'Succeeds']) {
      await fsp.mkdir(path.join(libRoot, name))
      await fsp.writeFile(path.join(libRoot, name, 'notes.txt'), name)
    }
    try {
      await runtime.executeAction('projects.libraries.add', { rootPath: libRoot })
      await waitForTasksDone(runtime, 'projects')
      await runtime.executeAction('archive.settings.update', { customBinaryPath: fakeExe })
      const ids = new Map((await projects.service.listProjects()).map(project => [project.name, project.id]))
      const archived = ids.get('Archived')!
      const fails = ids.get('Fails')!
      const succeeds = ids.get('Succeeds')!
      await runtime.executeAction('archive.project.pack', { projectId: archived, sourceDisposal: 'keep' })
      await waitForTasksDone(runtime, 'projects')
      events.length = 0
      await fsp.writeFile(path.join(libRoot, 'Succeeds', 'new.txt'), 'added since scan')

      const result = await runtime.executeAction<{ tasks: TaskSnapshot[]; skippedCount: number }>(
        'archive.projects.packBatch',
        { projectIds: [fails, archived, succeeds, fails], sourceDisposal: 'keep' },
      )
      expect(result.tasks.map(task => task.meta?.projectId)).toEqual([fails, succeeds])
      expect(result.skippedCount).toBe(1)
      await waitForTasksDone(runtime, 'projects')
      expect(events).toEqual(['add:Fails', 'verify:Fails', 'add:Succeeds', 'verify:Succeeds'])
      expect(result.tasks.map(task => tasks.service.getTask(task.id)?.status)).toEqual(['failed', 'completed'])
      expect((await projects.service.readProjectSnapshot(succeeds))?.files.map(file => file.name)).toContain('new.txt')
      await expect(fsp.readFile(path.join(libRoot, 'Fails', 'notes.txt'), 'utf8')).resolves.toBe('Fails')
    } finally {
      h.dispose()
    }
  })

  it('packs with thumb pre-warm, recycles sources cleanly, extracts seamlessly for open/media/export, and restores project', async () => {
    const h = await createArchiveHarness({
      fs: createFolioFsService(),
      runner: createFakeZpaqRunner(false),
    })
    const {
      dataDir,
      libRoot,
      runtime,
      tasks: tasksHost,
      projects: projectsHost,
      nativeCalls: calls,
    } = h
    const exportDir = await makeTempDir()
    const fakeToolDir = await makeTempDir()

    const fakeExe = path.join(fakeToolDir, 'zpaqfranz.exe')
    await fsp.writeFile(fakeExe, Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.alloc(50 * 1024)]))

    const projDir = path.join(libRoot, 'Archive Demo')
    await fsp.mkdir(path.join(projDir, 'renders'), { recursive: true })
    await fsp.writeFile(path.join(projDir, 'renders', 'hero.jpg'), Buffer.from('FAKE-HERO-IMAGE-CONTENT'))
    await fsp.writeFile(path.join(projDir, 'renders', 'alt.jpg'), Buffer.from('FAKE-ALT-IMAGE-CONTENT'))
    await fsp.writeFile(path.join(projDir, 'notes.txt'), 'Project archival notes')

    // 1. Add library
    await runtime.executeAction('projects.libraries.add', { rootPath: libRoot })
    await waitForTasksDone(runtime, 'projects')

    const idx = await runtime.executeAction<LibraryIndex>('projects.libraries.list', {})
    const project = idx.projects[0]!

    // Configure fake zpaqfranz.exe through the shared dependency settings action
    const configured = await runtime.executeAction<ArchiveToolStatus>('archive.settings.update', {
      customBinaryPath: fakeExe,
    })
    expect(configured.installed).toBe(true)

    // 2. Pack project (warms thumbs -> adds -> verifies -> recycles sources -> marks archived)
    await runtime.executeAction('archive.project.pack', {
      projectId: project.id,
      sourceDisposal: 'recycle',
    })
    await waitForTasksDone(runtime, 'projects')

    expect(calls.recycled.length).toBeGreaterThanOrEqual(2)
    await expect(fsp.stat(path.join(projDir, 'renders'))).rejects.toThrow()
    await expect(fsp.stat(path.join(projDir, 'Archive Demo.zpaq'))).resolves.toBeTruthy()
    await expect(fsp.stat(path.join(projDir, '.folio-meta', 'Archive Demo-封面.jpg'))).resolves.toBeTruthy()

    const idxArchived = await runtime.executeAction<LibraryIndex>('projects.libraries.list', {})
    expect(idxArchived.projects[0]?.archived).toBe(true)
    expect(idxArchived.projects[0]?.hasChanges).toBe(false)

    // 3. Change detection ignores archived removal & .zpaq file
    const check = await runtime.executeAction<ProjectCheckResult>('projects.checkChanges', {
      projectId: project.id,
    })
    expect(check.hasChanges).toBe(false)
    expect(check.missing).toBe(false)

    // 4. Transparent projects.file.open extracts single file preserving name and launches default app
    const openRes = await runtime.executeAction<{ openedPath: string; extractedFromArchive: boolean }>(
      'projects.file.open',
      { projectId: project.id, relPath: 'notes.txt' },
    )
    expect(openRes.extractedFromArchive).toBe(true)
    expect(path.basename(openRes.openedPath)).toBe('notes.txt')
    expect(await fsp.readFile(openRes.openedPath, 'utf8')).toBe('Project archival notes')

    // 5. Transparent /lf/projects/media streams archived image for Lightbox
    const mediaRes = await runtime.rpc.fetch(
      new Request(`http://127.0.0.1/lf/projects/media?projectId=${project.id}&relPath=${encodeURIComponent('renders/hero.jpg')}`),
    )
    expect(mediaRes.status).toBe(200)
    expect(await mediaRes.text()).toBe('FAKE-HERO-IMAGE-CONTENT')

    // Rebuild just one missing thumbnail directly from the archive.
    const thumbDir = path.join(projDir, '.folio-meta', 'thumbs', 'renders')
    const oldThumb = (await fsp.readdir(thumbDir)).find(name => name.startsWith('alt.jpg__'))
    expect(oldThumb).toBeTruthy()
    await fsp.unlink(path.join(thumbDir, oldThumb!))
    const entry = (await projectsHost.service.readProjectSnapshot(project.id))?.files
      .find(file => file.relPath === 'renders/alt.jpg')
    const thumbUrl = `http://127.0.0.1/lf/projects/thumb?projectId=${project.id}&relPath=renders%2Falt.jpg&tk=${entry!.thumbKey}`
    expect((await runtime.rpc.fetch(new Request(thumbUrl))).status).toBe(204)
    const rebuilder = await runtime.executeAction<{ task: TaskSnapshot }>('archive.project.rebuildThumbs', {
      projectId: project.id, relPaths: [entry!.relPath, entry!.relPath],
    })
    await waitForTasksDone(runtime, 'projects')
    expect(tasksHost.service.getTask(rebuilder.task.id)).toMatchObject({
      status: 'completed',
      progress: { current: 1, total: 1, detail: { succeeded: 1, failed: 0 } },
    })
    expect((await runtime.rpc.fetch(new Request(thumbUrl))).status).toBe(200)
    await expect(fsp.stat(path.join(projDir, entry!.relPath))).rejects.toThrow()
    await expect(fsp.readdir(path.join(dataDir, 'plugins', 'feature-archive-host', 'cache', 'thumb-sources')))
      .resolves.toEqual([])

    // 6. Swap cover while archived uses cached 360px thumb with zero decompression
    const metaSwapRes = await runtime.executeAction<ProjectDetailResult>('projects.meta.update', {
      projectId: project.id,
      coverRelPath: 'renders/alt.jpg',
    })
    expect(metaSwapRes.summary.coverRelPath).toBe('renders/alt.jpg')

    // 7. Extract single file to user-selected folder
    const extractToRes = await runtime.executeAction<{ cancelled: boolean; extractedPath: string }>(
      'archive.file.extractTo',
      {
        projectId: project.id,
        relPath: 'renders/alt.jpg',
        destDir: exportDir,
        reveal: false,
      },
    )
    expect(extractToRes.cancelled).toBe(false)
    expect(await fsp.readFile(extractToRes.extractedPath, 'utf8')).toBe('FAKE-ALT-IMAGE-CONTENT')

    // 8. Export whole .zpaq archive file to destination folder
    const exportArchiveRes = await runtime.executeAction<{ cancelled: boolean; exportedPath: string }>(
      'archive.project.exportArchive',
      {
        projectId: project.id,
        destDir: exportDir,
        reveal: false,
      },
    )
    expect(exportArchiveRes.cancelled).toBe(false)
    expect(path.basename(exportArchiveRes.exportedPath)).toBe('Archive Demo.zpaq')
    await expect(fsp.stat(exportArchiveRes.exportedPath)).resolves.toBeTruthy()

    // 9. Extract all while keeping archive -> records clean extracted & allows one-click cleanup
    await runtime.executeAction('archive.project.restore', {
      projectId: project.id,
      mode: 'extract_all_keep_archive',
    })
    await waitForTasksDone(runtime, 'projects')

    expect(await fsp.readFile(path.join(projDir, 'notes.txt'), 'utf8')).toBe('Project archival notes')
    await expect(fsp.stat(path.join(projDir, 'Archive Demo.zpaq'))).resolves.toBeTruthy()
    const checkAfterExtractAll = await runtime.executeAction<ProjectCheckResult>(
      'projects.checkChanges',
      { projectId: project.id },
    )
    expect(checkAfterExtractAll.hasChanges).toBe(false)
    expect(checkAfterExtractAll.extractedUnmodified).toBe(3)

    const cleanAllRes = await executeActionWithConfirmation<{ removedCount: number }>(
      runtime,
      'archive.project.cleanExtracted',
      { projectId: project.id },
    )
    expect(cleanAllRes.removedCount).toBe(3)
    await expect(fsp.stat(path.join(projDir, 'notes.txt'))).rejects.toThrow()

    // 10. Full restore (default mode) extracts all files AND recycles .zpaq so no duplicate remains
    await runtime.executeAction('archive.project.restore', {
      projectId: project.id,
    })
    await waitForTasksDone(runtime, 'projects')

    expect(await fsp.readFile(path.join(projDir, 'notes.txt'), 'utf8')).toBe('Project archival notes')
    await expect(fsp.stat(path.join(projDir, 'Archive Demo.zpaq'))).rejects.toThrow()
    const idxRestored = await runtime.executeAction<LibraryIndex>('projects.libraries.list', {})
    expect(idxRestored.projects[0]?.archived).toBe(false)

    // 11. Leftover .zpaq detection & cleanup in an unarchived project
    await fsp.writeFile(path.join(projDir, 'Archive Demo.zpaq'), Buffer.from('leftover-zpaq'))
    const leftoverInspect = await runtime.executeAction<{
      archived: boolean
      leftoverArchiveFiles: Array<{ name: string; size: number }>
    }>('archive.project.inspectLive', { projectId: project.id })
    expect(leftoverInspect.archived).toBe(false)
    expect(leftoverInspect.leftoverArchiveFiles.map(f => f.name)).toEqual(['Archive Demo.zpaq'])

    await runtime.executeAction('archive.project.removeLeftoverArchive', {
      projectId: project.id,
      archiveFileName: 'Archive Demo.zpaq',
    })
    await expect(fsp.stat(path.join(projDir, 'Archive Demo.zpaq'))).rejects.toThrow()

    h.dispose()
  })

  it('never touches source files if zpaqfranz integrity verification fails', async () => {
    const h = await createArchiveHarness({ runner: createFakeZpaqRunner(true) })
    const { libRoot, runtime, nativeCalls: calls } = h
    const fakeToolDir = await makeTempDir()
    const fakeExe = path.join(fakeToolDir, 'zpaqfranz.exe')
    await fsp.writeFile(fakeExe, Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.alloc(50 * 1024)]))

    const projDir = path.join(libRoot, 'Verify Fail Safe')
    await fsp.mkdir(projDir, { recursive: true })
    await fsp.writeFile(path.join(projDir, 'important.txt'), 'Must stay intact')

    await runtime.executeAction('projects.libraries.add', { rootPath: libRoot })
    await waitForTasksDone(runtime, 'projects')
    await runtime.executeAction('archive.settings.update', { customBinaryPath: fakeExe })

    const idx = await runtime.executeAction<LibraryIndex>('projects.libraries.list', {})
    const project = idx.projects[0]!

    await runtime.executeAction('archive.project.pack', {
      projectId: project.id,
      sourceDisposal: 'recycle',
    })
    await waitForTasksDone(runtime, 'projects')

    expect(calls.recycled).toHaveLength(0)
    expect(await fsp.readFile(path.join(projDir, 'important.txt'), 'utf8')).toBe('Must stay intact')
    const idxAfter = await runtime.executeAction<LibraryIndex>('projects.libraries.list', {})
    expect(idxAfter.projects[0]?.archived).toBe(false)

    h.dispose()
  })

  it('validates minimum version 65.11 for chunked backups', () => {
    expect(isZpaqfranzVersionAtLeast('65.10', 65, 11)).toBe(false)
    expect(isZpaqfranzVersionAtLeast('65.11', 65, 11)).toBe(true)
    expect(isZpaqfranzVersionAtLeast('65.22o', 65, 11)).toBe(true)
    expect(isZpaqfranzVersionAtLeast('installed', 65, 11)).toBe(true)
    expect(isZpaqfranzVersionAtLeast(null, 65, 11)).toBe(false)
  })
})
