/**
 * feature-archive-host 集成测试的共享装配样板。
 *
 * 文件名不以 `.test.ts` 结尾，vitest 只收集各插件 `src` 下的 `*.test.ts`，不会误收本文件；
 * 各场景文件在文件级 `afterEach` 里调用 `cleanupHarnessState()`，
 * 临时目录与实例装配都按文件各自创建、各自销毁，不跨文件共享模块状态。
 */
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type {
  FolioFsService,
  FolioNativeService,
  FolioStorageService,
  NativeImageProxyResult,
} from '@folio/base-contract'
import { createFolioRuntimeService } from '../../../../base-runtime-host/src/host.js'
import { createFolioStorageService } from '../../../../base-storage-host/src/host.js'
import { registerBaseTasksHost } from '../../../../base-tasks-host/src/host.js'
import { createFolioThumbsService } from '../../../../base-thumbs-host/src/host.js'
import { createWorkspaceProjectsHost } from '../../../../workspace-projects-host/src/host.js'
import type { ArchiveCliRunner } from '../../archive-service.js'
import { registerFeatureArchiveHost } from '../../host.js'

/** native 服务的调用记录：用例通过它断言 open / reveal / recycle 次数与目标。 */
export interface NativeCalls {
  opened: string[]
  revealed: string[]
  recycled: string[]
}

const tempDirs: string[] = []

/** 建一个受管的临时目录，由 `cleanupTempDirs()` 统一回收。 */
export async function makeTempDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'lf-archive-host-'))
  tempDirs.push(dir)
  return dir
}

/** 删除本文件创建的全部临时目录（含 harness 内部的 dataDir / libRoot）。 */
export async function cleanupTempDirs(): Promise<void> {
  await Promise.all(
    tempDirs.splice(0, tempDirs.length).map(dir => fsp.rm(dir, { recursive: true, force: true })),
  )
}

/** 不落盘、不弹窗的 native 服务替身，只记录 open / reveal / recycle。 */
export function createMockNative(calls: NativeCalls): FolioNativeService {
  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
  return {
    async getThumbnail(): Promise<NativeImageProxyResult | null> {
      return { buffer: fakeJpeg, mime: 'image/jpeg' }
    },
    async renderImageProxy(): Promise<NativeImageProxyResult | null> {
      return { buffer: fakeJpeg, mime: 'image/jpeg' }
    },
    async pickFolder() {
      return { supported: true, cancelled: true, folderPath: null }
    },
    async pickFiles() {
      return { supported: true, cancelled: true, paths: [] }
    },
    async revealPath(targetPath) {
      calls.revealed.push(targetPath)
      return { revealedPath: targetPath }
    },
    async openPath(targetPath) {
      calls.opened.push(targetPath)
      return { openedPath: targetPath }
    },
    async setHiddenAttribute() {
      return true
    },
    async recyclePaths(pathsToRecycle) {
      for (const p of pathsToRecycle) {
        calls.recycled.push(p)
        await fsp.rm(p, { recursive: true, force: true })
      }
      return { recycled: pathsToRecycle.length }
    },
  }
}

/** 轮询 `tasks.list` 直到指定 scope 的异步任务全部落终态。 */
export async function waitForTasksDone(
  runtime: ReturnType<typeof createFolioRuntimeService>,
  scope: string,
): Promise<void> {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const res = await runtime.executeAction<{ tasks: Array<{ status: string }> }>('tasks.list', {
      scope,
    })
    if (
      res.tasks.length > 0 &&
      res.tasks.every(t => ['completed', 'failed', 'cancelled'].includes(t.status))
    ) {
      return
    }
    await new Promise(r => setTimeout(r, 20))
  }
  throw new Error('Timed out waiting for background task')
}

/** 用 JSON 文件顶替 zpaq 归档的 runner；`failVerify` 用来模拟完整性校验失败。 */
export function createFakeZpaqRunner(failVerify = false): ArchiveCliRunner {
  const bundles = new Map<string, Record<string, string>>()

  const collectRecursive = async (
    baseDir: string,
    currDir: string,
    entriesFilter: Set<string>,
    out: Record<string, string>,
  ): Promise<void> => {
    const items = await fsp.readdir(currDir, { withFileTypes: true })
    for (const item of items) {
      const full = path.join(currDir, item.name)
      const rel = path.relative(baseDir, full).split(path.sep).join('/')
      const top = rel.split('/')[0]!
      if (!entriesFilter.has(top)) continue
      if (item.isDirectory()) {
        await collectRecursive(baseDir, full, entriesFilter, out)
      } else if (item.isFile()) {
        out[rel] = (await fsp.readFile(full)).toString('base64')
      }
    }
  }

  return {
    async add({ projectPath, archiveFileName, entries }) {
      const map: Record<string, string> = {}
      await collectRecursive(projectPath, projectPath, new Set(entries), map)
      bundles.set(path.join(projectPath, archiveFileName), map)
      await fsp.writeFile(path.join(projectPath, archiveFileName), JSON.stringify(map), 'utf8')
    },
    async test() {
      if (failVerify) {
        throw new Error('checksum mismatch simulated')
      }
    },
    async extractFile({ archiveAbsPath, relPath, destFilePath }) {
      const raw = bundles.get(archiveAbsPath) ?? JSON.parse(await fsp.readFile(archiveAbsPath, 'utf8'))
      const b64 = raw[relPath]
      if (!b64) throw new Error(`missing in archive: ${relPath}`)
      await fsp.mkdir(path.dirname(destFilePath), { recursive: true })
      await fsp.writeFile(destFilePath, Buffer.from(b64, 'base64'))
    },
    async extractAll({ projectPath, archiveFileName }) {
      const archiveAbsPath = path.join(projectPath, archiveFileName)
      const raw = (bundles.get(archiveAbsPath) ??
        JSON.parse(await fsp.readFile(archiveAbsPath, 'utf8'))) as Record<string, string>
      for (const [relPath, b64] of Object.entries(raw)) {
        const target = path.join(projectPath, ...relPath.split('/'))
        await fsp.mkdir(path.dirname(target), { recursive: true })
        await fsp.writeFile(target, Buffer.from(b64, 'base64'))
      }
    },
  }
}

export interface CreateArchiveHarnessOptions {
  /** 归档 CLI runner 替身；缺省用 `createFakeZpaqRunner()`。 */
  readonly runner?: ArchiveCliRunner
  /** 传入时一并交给 workspace-projects-host（需要真实 fs 语义的用例才传）。 */
  readonly fs?: FolioFsService
  /** 复用外部调用记录；缺省新建空记录，可从返回值 `nativeCalls` 读取。 */
  readonly nativeCalls?: NativeCalls
}

export interface ArchiveHarness {
  readonly dataDir: string
  readonly libRoot: string
  readonly nativeCalls: NativeCalls
  readonly native: FolioNativeService
  readonly storage: FolioStorageService
  readonly runtime: ReturnType<typeof createFolioRuntimeService>
  readonly tasks: ReturnType<typeof registerBaseTasksHost>
  readonly thumbs: ReturnType<typeof createFolioThumbsService>
  readonly projects: ReturnType<typeof createWorkspaceProjectsHost>
  readonly archive: ReturnType<typeof registerFeatureArchiveHost>
  /** 按 archive → projects → thumbs → tasks → runtime 逐层销毁，可重复调用。 */
  dispose(): void
}

const activeHarnesses: Array<() => void> = []

/**
 * 组起 runtime / projects / thumbs / tasks / archive 五层，并自动登记销毁。
 * 临时目录用 `makeTempDir()` 创建，交由 `cleanupHarnessState()` 回收。
 */
export async function createArchiveHarness(
  options: CreateArchiveHarnessOptions = {},
): Promise<ArchiveHarness> {
  const dataDir = await makeTempDir()
  const libRoot = await makeTempDir()
  const nativeCalls = options.nativeCalls ?? { opened: [], revealed: [], recycled: [] }
  const native = createMockNative(nativeCalls)
  const storage = createFolioStorageService({ dataDir })
  const runtime = createFolioRuntimeService({ storage, admit: () => true, trustedOrigins: [] })
  const tasks = registerBaseTasksHost({ runtime })
  const thumbs = createFolioThumbsService({ native, tasks: tasks.service })
  const projects = createWorkspaceProjectsHost({
    runtime,
    storage,
    tasks: tasks.service,
    native,
    thumbs,
    ...(options.fs ? { fs: options.fs } : {}),
    workerPath: null,
  })
  const archive = registerFeatureArchiveHost({
    runtime,
    storage,
    tasks: tasks.service,
    native,
    projectsHost: projects.service,
    runner: options.runner ?? createFakeZpaqRunner(),
  })

  let disposed = false
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    archive.dispose()
    projects.dispose()
    thumbs.dispose()
    tasks.dispose()
    runtime.dispose()
  }
  activeHarnesses.push(dispose)

  return { dataDir, libRoot, nativeCalls, native, storage, runtime, tasks, thumbs, projects, archive, dispose }
}

/** 销毁还没显式 dispose 的 harness；用例自己已经 dispose 过时是空操作。 */
export function cleanupArchiveHarnesses(): void {
  for (const dispose of activeHarnesses.splice(0, activeHarnesses.length)) dispose()
}

/** 文件级 `afterEach` 的统一收尾：先销毁实例，再删临时目录。 */
export async function cleanupHarnessState(): Promise<void> {
  cleanupArchiveHarnesses()
  await cleanupTempDirs()
}
