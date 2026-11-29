import fsp from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LibraryIndex, ProjectCheckResult, ProjectDetailResult } from '@folio/base-contract'
import { executeActionWithConfirmation } from '@folio/base-contract'
import { resolveArchiveReadFileName, type ArchiveCliRunner } from '../archive-service.js'
import type { ArchiveToolStatus } from '../types.js'
import {
  cleanupHarnessState,
  createArchiveHarness,
  makeTempDir,
  waitForTasksDone,
} from './helpers/archive-host-harness.js'

afterEach(cleanupHarnessState)

describe('@folio/feature-archive-host', () => {
  it('extracts in-place without false change alerts, cleans unmodified extracted files, and appends new/edited files cleanly', async () => {
    // Append-aware runner mock: preserves previously archived keys while adding/updating delta entries
    const appendRunner: ArchiveCliRunner = {
      async add({ projectPath, archiveFileName, entries }) {
        const archiveAbs = path.join(projectPath, archiveFileName)
        let existing: Record<string, string> = {}
        try {
          existing = JSON.parse(await fsp.readFile(archiveAbs, 'utf8')) as Record<string, string>
        } catch {
          existing = {}
        }
        const collect = async (rel: string): Promise<void> => {
          const abs = path.join(projectPath, rel)
          const st = await fsp.stat(abs)
          if (st.isDirectory()) {
            for (const name of await fsp.readdir(abs)) {
              await collect(path.join(rel, name))
            }
          } else if (st.isFile()) {
            const posix = rel.split(path.sep).join('/')
            existing[posix] = (await fsp.readFile(abs)).toString('base64')
          }
        }
        for (const entry of entries) {
          await collect(entry)
        }
        await fsp.writeFile(archiveAbs, JSON.stringify(existing), 'utf8')
      },
      async test() {},
      async extractFile({ archiveAbsPath, relPath, destFilePath }) {
        const map = JSON.parse(await fsp.readFile(archiveAbsPath, 'utf8')) as Record<string, string>
        const b64 = map[relPath]
        if (!b64) throw new Error(`missing: ${relPath}`)
        await fsp.mkdir(path.dirname(destFilePath), { recursive: true })
        await fsp.writeFile(destFilePath, Buffer.from(b64, 'base64'))
      },
      async extractAll({ projectPath, archiveFileName }) {
        const map = JSON.parse(
          await fsp.readFile(path.join(projectPath, archiveFileName), 'utf8'),
        ) as Record<string, string>
        for (const [relPath, b64] of Object.entries(map)) {
          const target = path.join(projectPath, ...relPath.split('/'))
          await fsp.mkdir(path.dirname(target), { recursive: true })
          await fsp.writeFile(target, Buffer.from(b64, 'base64'))
        }
      },
    }

    const h = await createArchiveHarness({ runner: appendRunner })
    const { libRoot, runtime } = h
    const fakeToolDir = await makeTempDir()
    const fakeExe = path.join(fakeToolDir, 'zpaqfranz.exe')
    await fsp.writeFile(fakeExe, Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.alloc(50 * 1024)]))

    const projDir = path.join(libRoot, 'Append Workflow')
    await fsp.mkdir(path.join(projDir, 'renders'), { recursive: true })
    await fsp.writeFile(path.join(projDir, 'renders', 'hero.jpg'), Buffer.from('HERO-V1'))
    await fsp.writeFile(path.join(projDir, 'notes.txt'), 'Initial notes v1')

    await runtime.executeAction('projects.libraries.add', { rootPath: libRoot })
    await waitForTasksDone(runtime, 'projects')
    await runtime.executeAction('archive.settings.update', { customBinaryPath: fakeExe })

    const idx = await runtime.executeAction<LibraryIndex>('projects.libraries.list', {})
    const project = idx.projects[0]!

    // Initial pack
    await runtime.executeAction('archive.project.pack', {
      projectId: project.id,
      sourceDisposal: 'recycle',
    })
    await waitForTasksDone(runtime, 'projects')

    // 1. Extract renders/hero.jpg directly back to its original in-project location
    const inPlaceRes = await runtime.executeAction<{
      extractedPath: string
      alreadyOnDisk: boolean
    }>('archive.file.extractInPlace', {
      projectId: project.id,
      relPath: 'renders/hero.jpg',
      reveal: false,
    })
    expect(inPlaceRes.alreadyOnDisk).toBe(false)
    expect(path.normalize(inPlaceRes.extractedPath)).toBe(
      path.normalize(path.join(projDir, 'renders', 'hero.jpg')),
    )
    expect(await fsp.readFile(inPlaceRes.extractedPath, 'utf8')).toBe('HERO-V1')

    // 2. checkChanges MUST treat unmodified extracted file as clean (NOT incremental change!)
    const checkAfterExtract = await runtime.executeAction<ProjectCheckResult>(
      'projects.checkChanges',
      { projectId: project.id },
    )
    expect(checkAfterExtract.hasChanges).toBe(false)
    expect(checkAfterExtract.changeSummary).toEqual({ added: 0, modified: 0, removed: 0 })
    expect(checkAfterExtract.extractedUnmodified).toBe(1)

    const inspect1 = await runtime.executeAction<{
      cleanExtracted: Array<{ relPath: string }>
      modifiedExtracted: Array<{ relPath: string }>
      addedFiles: Array<{ relPath: string }>
    }>('archive.project.inspectLive', { projectId: project.id })
    expect(inspect1.cleanExtracted.map(f => f.relPath)).toEqual(['renders/hero.jpg'])
    expect(inspect1.modifiedExtracted).toEqual([])
    expect(inspect1.addedFiles).toEqual([])

    // 3. One-click clean removes unmodified extracted file AND prunes empty renders/ dir
    const cleanRes = await executeActionWithConfirmation<{
      removedCount: number
      removedRelPaths: string[]
    }>(runtime, 'archive.project.cleanExtracted', { projectId: project.id })
    expect(cleanRes.removedCount).toBe(1)
    await expect(fsp.stat(path.join(projDir, 'renders', 'hero.jpg'))).rejects.toThrow()
    await expect(fsp.stat(path.join(projDir, 'renders'))).rejects.toThrow()

    // 4. Extract notes.txt in-place, modify it on disk, AND add a brand-new docs/new-spec.md
    await runtime.executeAction('archive.file.extractInPlace', {
      projectId: project.id,
      relPath: 'notes.txt',
      reveal: false,
    })
    await fsp.writeFile(path.join(projDir, 'notes.txt'), 'Initial notes v2 - EDITED')
    await fsp.mkdir(path.join(projDir, 'docs'), { recursive: true })
    await fsp.writeFile(path.join(projDir, 'docs', 'new-spec.md'), '# Incremental Spec')

    const checkDelta = await runtime.executeAction<ProjectCheckResult>('projects.checkChanges', {
      projectId: project.id,
    })
    expect(checkDelta.hasChanges).toBe(true)
    expect(checkDelta.changeSummary).toEqual({ added: 1, modified: 1, removed: 0 })
    expect(checkDelta.extractedUnmodified).toBe(0)

    // cleanExtracted refuses to delete modified notes.txt
    const cleanSafeRes = await executeActionWithConfirmation<{
      removedCount: number
      skippedModifiedCount: number
    }>(runtime, 'archive.project.cleanExtracted', { projectId: project.id })
    expect(cleanSafeRes.removedCount).toBe(0)
    expect(cleanSafeRes.skippedModifiedCount).toBe(1)
    await expect(fsp.stat(path.join(projDir, 'notes.txt'))).resolves.toBeTruthy()

    // 5. Incremental append archives delta into .zpaq v2, preserves previously archived hero.jpg, and cleans live delta
    await runtime.executeAction('archive.project.append', {
      projectId: project.id,
      sourceDisposal: 'recycle',
    })
    await waitForTasksDone(runtime, 'projects')

    await expect(fsp.stat(path.join(projDir, 'notes.txt'))).rejects.toThrow()
    await expect(fsp.stat(path.join(projDir, 'docs'))).rejects.toThrow()

    const detailV2 = await runtime.executeAction<ProjectDetailResult>('projects.detail.get', {
      projectId: project.id,
    })
    expect(detailV2.manifest.archive?.versions).toBe(2)
    const allRelPaths = detailV2.manifest.groups.flatMap(g => g.files).map(f => f.relPath)
    expect(allRelPaths).toContain('renders/hero.jpg')
    expect(allRelPaths).toContain('notes.txt')
    expect(allRelPaths).toContain('docs/new-spec.md')

    // Opening updated & newly appended files seamlessly extracts their v2 content
    const openNew = await runtime.executeAction<{ openedPath: string }>('projects.file.open', {
      projectId: project.id,
      relPath: 'docs/new-spec.md',
    })
    expect(await fsp.readFile(openNew.openedPath, 'utf8')).toBe('# Incremental Spec')

    const openUpdated = await runtime.executeAction<{ openedPath: string }>('projects.file.open', {
      projectId: project.id,
      relPath: 'notes.txt',
    })
    expect(await fsp.readFile(openUpdated.openedPath, 'utf8')).toBe('Initial notes v2 - EDITED')

    h.dispose()
  })

  it('packs using backup-chunk multi-volume layout, ignores all volume artifacts in scanner, supports export/recover/mount/unmount and cleans all volumes on restore', async () => {
    const observedAddCalls: Array<{
      layout?: string
      chunkSizeGb?: number
      compressionMethod?: string
    }> = []
    const observedExtractAllCalls: Array<{ sequential?: boolean; recover?: boolean }> = []
    let unmountedCount = 0
    const bundles = new Map<string, Record<string, string>>()

    const chunkRunner: ArchiveCliRunner = {
      async add({ projectPath, archiveFileName, entries, layout, chunkSizeGb, compressionMethod }) {
        observedAddCalls.push({ layout, chunkSizeGb, compressionMethod })
        const stem = archiveFileName.replace(/\.zpaq$/i, '')
        const map: Record<string, string> = { ...(bundles.get(path.join(projectPath, archiveFileName)) ?? {}) }
        const walk = async (dir: string): Promise<void> => {
          const items = await fsp.readdir(dir, { withFileTypes: true })
          for (const item of items) {
            const full = path.join(dir, item.name)
            const rel = path.relative(projectPath, full).split(path.sep).join('/')
            if (!entries.includes(rel.split('/')[0]!) && !entries.includes(rel)) continue
            if (item.isDirectory()) await walk(full)
            else if (item.isFile()) map[rel] = (await fsp.readFile(full)).toString('base64')
          }
        }
        await walk(projectPath)
        bundles.set(path.join(projectPath, archiveFileName), map)
        // Simulate real zpaqfranz backup -chunk files: 2 numbered volumes + _00000000_backup.index + _00000000_backup.txt
        await fsp.writeFile(path.join(projectPath, `${stem}_00000001.zpaq`), 'vol1-bytes', 'utf8')
        await fsp.writeFile(path.join(projectPath, `${stem}_00000002.zpaq`), 'vol2-bytes-longer', 'utf8')
        await fsp.writeFile(path.join(projectPath, `${stem}_00000000_backup.index`), 'idx', 'utf8')
        await fsp.writeFile(path.join(projectPath, `${stem}_00000000_backup.txt`), 'hashes\n', 'utf8')
      },
      async test() {},
      async extractFile({ archiveAbsPath, relPath, destFilePath }) {
        const raw = bundles.get(archiveAbsPath)
        if (!raw?.[relPath]) throw new Error(`missing ${relPath}`)
        await fsp.mkdir(path.dirname(destFilePath), { recursive: true })
        await fsp.writeFile(destFilePath, Buffer.from(raw[relPath]!, 'base64'))
      },
      async extractAll({ projectPath, archiveFileName, sequential, recover }) {
        observedExtractAllCalls.push({ sequential, recover })
        const raw = bundles.get(path.join(projectPath, archiveFileName)) ?? {}
        for (const [relPath, b64] of Object.entries(raw)) {
          const target = path.join(projectPath, ...relPath.split('/'))
          await fsp.mkdir(path.dirname(target), { recursive: true })
          await fsp.writeFile(target, Buffer.from(b64, 'base64'))
        }
      },
      async mount({ allVersions }) {
        let resolveExit: () => void = () => {}
        const onExit = new Promise<void>(res => {
          resolveExit = res
        })
        return {
          mountPoint: allVersions ? 'Y:\\' : 'Z:\\',
          pid: 4242,
          onExit,
          async unmount() {
            unmountedCount += 1
            resolveExit()
          },
        }
      },
    }

    const h = await createArchiveHarness({ runner: chunkRunner })
    const { libRoot, runtime, nativeCalls } = h
    const exportDir = await makeTempDir()
    const fakeToolDir = await makeTempDir()

    const fakeExe = path.join(fakeToolDir, 'zpaqfranz-full.exe')
    await fsp.writeFile(fakeExe, Buffer.concat([Buffer.from([0x4d, 0x5a]), Buffer.alloc(50 * 1024)]))

    const projDir = path.join(libRoot, 'Chunked Project')
    await fsp.mkdir(path.join(projDir, 'scenes'), { recursive: true })
    await fsp.writeFile(path.join(projDir, 'scenes', 'shot01.txt'), 'scene-01-data')
    await fsp.writeFile(path.join(projDir, 'readme.md'), '# Chunked Archive Test')

    await runtime.executeAction('archive.settings.update', { customBinaryPath: fakeExe })
    const updatedStatus = await runtime.executeAction<ArchiveToolStatus>('archive.settings.update', {
      chunkSizeGb: 4,
      compressionMethod: 'm9',
      useSequentialExtract: true,
    })
    expect(updatedStatus.settings.chunkSizeGb).toBe(4)
    expect(updatedStatus.settings.compressionMethod).toBe('m9')
    expect(updatedStatus.settings.useSequentialExtract).toBe(true)

    await runtime.executeAction('projects.libraries.add', { rootPath: libRoot, name: 'ChunkLib' })
    await waitForTasksDone(runtime, 'projects')
    const libIndex = await runtime.executeAction<LibraryIndex>('projects.libraries.list', {})
    const project = libIndex.projects[0]!

    // 1. Pack as backup-chunk
    await runtime.executeAction('archive.project.pack', {
      projectId: project.id,
      sourceDisposal: 'recycle',
    })
    await waitForTasksDone(runtime, 'projects')

    expect(observedAddCalls[0]).toEqual({
      layout: 'backup-chunk',
      chunkSizeGb: 4,
      compressionMethod: 'm9',
    })

    const detail = await runtime.executeAction<ProjectDetailResult>('projects.detail.get', {
      projectId: project.id,
    })
    expect(detail.manifest.archive?.archiveLayout).toBe('backup-chunk')
    expect(detail.manifest.archive?.chunkSizeGb).toBe(4)
    expect(detail.manifest.archive?.volumeCount).toBe(2)
    expect(detail.manifest.archive?.compressionMethod).toBe('m9')
    // Total bytes = 10 + 17 + 3 + 7 = 37
    expect(detail.manifest.archive?.archiveBytes).toBe(37)

    // 2. Scanner must ignore all 4 backup-chunk artifacts (_00000001.zpaq, _00000002.zpaq, _00000000_backup.index, _00000000_backup.txt)
    expect(await resolveArchiveReadFileName(projDir, 'Chunked Project.zpaq')).toBe(
      'Chunked Project_????????.zpaq',
    )
    const checkAfterPack = await runtime.executeAction<ProjectCheckResult>('projects.checkChanges', {
      projectId: project.id,
    })
    expect(checkAfterPack.missing).toBe(false)
    expect(checkAfterPack.hasChanges).toBe(false)

    // 3. Multi-volume export copies all 4 artifacts
    const exported = await runtime.executeAction<{
      cancelled: boolean
      exportedPath: string
      exportedFiles: string[]
    }>('archive.project.exportArchive', {
      projectId: project.id,
      destDir: exportDir,
      reveal: false,
    })
    expect(exported.cancelled).toBe(false)
    expect(exported.exportedFiles.length).toBe(4)

    // 4. Mount (-all) and unmount virtual drive
    const mountRes = await runtime.executeAction<{
      mount: { mountPoint: string | null; allVersions: boolean }
      alreadyMounted: boolean
    }>('archive.project.mount', {
      projectId: project.id,
      allVersions: true,
      openInExplorer: true,
    })
    expect(mountRes.alreadyMounted).toBe(false)
    expect(mountRes.mount.mountPoint).toBe('Y:\\')
    expect(mountRes.mount.allVersions).toBe(true)
    expect(nativeCalls.opened).toContain('Y:\\')

    const statusWhileMounted = await runtime.executeAction<ArchiveToolStatus>('archive.tool.status', {})
    expect(statusWhileMounted.activeMounts).toHaveLength(1)
    expect(statusWhileMounted.activeMounts[0]?.mountPoint).toBe('Y:\\')

    const unmountRes = await runtime.executeAction<{ unmounted: boolean }>('archive.project.unmount', {
      projectId: project.id,
    })
    expect(unmountRes.unmounted).toBe(true)
    expect(unmountedCount).toBe(1)

    // 5. Recover mode uses x -recover and keeps archive intact
    await runtime.executeAction('archive.project.restore', {
      projectId: project.id,
      mode: 'recover_keep_archive',
      recover: true,
    })
    await waitForTasksDone(runtime, 'projects')
    expect(observedExtractAllCalls[0]).toEqual({ sequential: true, recover: true })
    await expect(fsp.stat(path.join(projDir, 'scenes', 'shot01.txt'))).resolves.toBeTruthy()
    await expect(fsp.stat(path.join(projDir, 'Chunked Project_00000001.zpaq'))).resolves.toBeTruthy()

    // 6. Full restore (remove archive) uses sequential xx and recycles all 4 volume/index/txt files
    await runtime.executeAction('archive.project.restore', {
      projectId: project.id,
      mode: 'restore_and_remove_archive',
      removeArchive: true,
    })
    await waitForTasksDone(runtime, 'projects')
    expect(observedExtractAllCalls[1]).toEqual({ sequential: true, recover: false })
    await expect(fsp.stat(path.join(projDir, 'Chunked Project_00000001.zpaq'))).rejects.toThrow()
    await expect(fsp.stat(path.join(projDir, 'Chunked Project_00000002.zpaq'))).rejects.toThrow()
    await expect(fsp.stat(path.join(projDir, 'Chunked Project_00000000_backup.index'))).rejects.toThrow()
    await expect(fsp.stat(path.join(projDir, 'Chunked Project_00000000_backup.txt'))).rejects.toThrow()

    h.dispose()
  })
})
