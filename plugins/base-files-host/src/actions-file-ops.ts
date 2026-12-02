import fsp from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
  defineAction,
  FolioError,
  type FolioNativeService,
  type FolioRuntimeService,
} from '@folio/base-contract'
import {
  batchRenameEntries,
  createFile,
  createFolder,
  deleteEntriesPermanently,
  duplicateEntries,
  getFileProperties,
  hashFile,
  openTerminalAt,
  openWithDefaultApp,
  recycleEntries,
  renameEntry,
  setHiddenState,
  type BatchRenameInput,
} from './file-ops.js'
import { mapFsError } from './fs-ops.js'
import { normalizeBrowsePath } from './classify.js'
import { searchFiles } from './search.js'

export interface FileOpsActionOptions {
  readonly runtime: FolioRuntimeService
  readonly native?: FolioNativeService
  /**
   * 归档内条目没有磁盘实体：打开前交给项目库解析器提取一次。
   * 返回 null 表示不是项目内文件或解析不出来，按原逻辑处理。
   */
  readonly resolveProjectTarget?: (
    targetPath: string,
    purpose: 'open',
  ) => Promise<{ readonly localPath: string; readonly extractedFromArchive: boolean } | null>
}

function parentOf(targetPath: string): string {
  return path.dirname(normalizeBrowsePath(targetPath))
}

function uniqueParents(paths: readonly string[]): string[] {
  return Array.from(new Set(paths.map(parentOf)))
}

async function mapped<T>(operation: () => Promise<T>, targetPath: string): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    throw mapFsError(error, targetPath)
  }
}

async function fspAccess(targetPath: string): Promise<boolean> {
  const st = await fsp.stat(targetPath).catch(() => null)
  return Boolean(st)
}

export function createFileOpsActionDisposers(options: FileOpsActionOptions): Array<() => void> {
  const { runtime, native } = options
  return [
    runtime.registerAction(
      defineAction({
        id: 'files.ops.createFolder',
        title: '新建文件夹',
        tier: 'modify',
        input: z.object({
          dirPath: z.string().min(1),
          name: z.string().min(1),
        }),
        run: async input => {
          const entry = await mapped(
            () => createFolder(input.dirPath, input.name),
            input.dirPath,
          )
          runtime.events.emitInvalidate('files', normalizeBrowsePath(input.dirPath))
          return { entry }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.createFile',
        title: '新建空文件',
        tier: 'modify',
        input: z.object({
          dirPath: z.string().min(1),
          name: z.string().min(1),
          content: z.string().optional(),
        }),
        run: async input => {
          const entry = await mapped(
            () => createFile(input.dirPath, input.name, input.content ?? ''),
            input.dirPath,
          )
          runtime.events.emitInvalidate('files', normalizeBrowsePath(input.dirPath))
          return { entry }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.rename',
        title: '重命名文件或文件夹',
        tier: 'modify',
        input: z.object({
          path: z.string().min(1),
          newName: z.string().min(1),
        }),
        run: async input => {
          const result = await mapped(() => renameEntry(input.path, input.newName), input.path)
          runtime.events.emitInvalidate('files', parentOf(input.path))
          runtime.events.emitInvalidate('files', parentOf(result.entry.path))
          return result
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.duplicate',
        title: '创建副本',
        tier: 'modify',
        input: z.object({
          paths: z.array(z.string().min(1)).min(1).max(200),
        }),
        run: async input => {
          const result = await mapped(
            () => duplicateEntries(input.paths),
            input.paths[0] ?? '',
          )
          for (const parent of uniqueParents(input.paths)) {
            runtime.events.emitInvalidate('files', parent)
          }
          return result
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.recycle',
        title: '删除到系统回收站',
        tier: 'delete',
        input: z.object({
          paths: z.array(z.string().min(1)).min(1).max(200),
        }),
        run: async input => {
          const result = await recycleEntries(input.paths, native)
          for (const parent of uniqueParents(input.paths)) {
            runtime.events.emitInvalidate('files', parent)
          }
          return result
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.deletePermanent',
        title: '永久删除文件或文件夹',
        tier: 'delete',
        risk: 'critical',
        input: z.object({
          paths: z.array(z.string().min(1)).min(1).max(200),
        }),
        run: async input => {
          const result = await deleteEntriesPermanently(input.paths)
          for (const parent of uniqueParents(input.paths)) {
            runtime.events.emitInvalidate('files', parent)
          }
          return result
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.setHidden',
        title: '设置或取消隐藏属性',
        tier: 'modify',
        input: z.object({
          paths: z.array(z.string().min(1)).min(1).max(200),
          hidden: z.boolean(),
        }),
        run: async input => {
          const result = await setHiddenState(input.paths, input.hidden, native)
          for (const parent of uniqueParents(input.paths)) {
            runtime.events.emitInvalidate('files', parent)
          }
          return result
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.batchRename',
        title: '按模板批量重命名',
        tier: 'modify',
        input: z.object({
          paths: z.array(z.string().min(1)).min(1).max(500),
          pattern: z.string().min(1),
          startIndex: z.number().int().min(1).optional(),
        }),
        run: async input => {
          const payload: BatchRenameInput = {
            paths: input.paths,
            pattern: input.pattern,
            ...(input.startIndex !== undefined ? { startIndex: input.startIndex } : {}),
          }
          const result = await mapped(
            () => batchRenameEntries(payload),
            input.paths[0] ?? '',
          )
          for (const parent of uniqueParents(input.paths)) {
            runtime.events.emitInvalidate('files', parent)
          }
          for (const item of result.renamed) {
            runtime.events.emitInvalidate('files', parentOf(item.newPath))
          }
          return result
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.properties',
        title: '读取文件属性与文件夹用量',
        tier: 'read',
        input: z.object({
          path: z.string().min(1),
          includeFolderStats: z.boolean().optional().default(false),
        }),
        run: async input =>
          mapped(
            () =>
              getFileProperties(input.path, {
                includeFolderStats: input.includeFolderStats,
              }),
            input.path,
          ),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.hash',
        title: '计算文件校验值',
        tier: 'read',
        input: z.object({
          path: z.string().min(1),
          algorithm: z.enum(['sha256', 'md5']).optional().default('sha256'),
        }),
        run: async input => mapped(() => hashFile(input.path, input.algorithm), input.path),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.open',
        title: '用系统默认程序打开',
        tier: 'read',
        input: z.object({
          path: z.string().min(1),
        }),
        run: async input => {
          if (!native) {
            throw new FolioError('native_unavailable', '基础桌面原生服务未就绪', 503)
          }
          let targetPath = input.path
          let extractedFromArchive = false
          const exists = await fspAccess(input.path)
          if (!exists) {
            const resolved = await options.resolveProjectTarget?.(input.path, 'open')
            if (resolved) {
              targetPath = resolved.localPath
              extractedFromArchive = resolved.extractedFromArchive
            }
          }
          const result = await openWithDefaultApp(targetPath, native)
          return { ...result, extractedFromArchive }
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.openTerminal',
        title: '在目标文件夹打开终端',
        tier: 'read',
        input: z.object({
          path: z.string().min(1),
        }),
        run: async input =>
          mapped(
            () => (native?.openTerminalAt ? native.openTerminalAt(input.path) : openTerminalAt(input.path)),
            input.path,
          ),
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.ops.pickFolder',
        title: '选择目标文件夹',
        tier: 'read',
        input: z.object({
          title: z.string().optional(),
          initialDir: z.string().optional(),
        }),
        run: async input => {
          if (!native?.pickFolder) {
            throw new FolioError('native_unavailable', '基础桌面原生服务未就绪', 503)
          }
          return native.pickFolder({
            ...(input.title ? { title: input.title } : {}),
            ...(input.initialDir ? { initialDir: input.initialDir } : {}),
          })
        },
      }),
    ),

    runtime.registerAction(
      defineAction({
        id: 'files.search',
        title: '在指定文件夹内递归搜索文件',
        tier: 'read',
        input: z.object({
          rootPath: z.string().min(1),
          query: z.string().min(1),
          showHidden: z.boolean().optional().default(false),
          maxDepth: z.number().int().min(1).max(32).optional(),
          maxResults: z.number().int().min(1).max(2000).optional(),
          maxScanned: z.number().int().min(100).max(200_000).optional(),
          maxMs: z.number().int().min(200).max(15_000).optional(),
        }),
        run: async (input, context) =>
          mapped(
            () =>
              searchFiles({
                signal: context.signal,
                rootPath: input.rootPath,
                query: input.query,
                showHidden: input.showHidden,
                ...(input.maxDepth !== undefined ? { maxDepth: input.maxDepth } : {}),
                ...(input.maxResults !== undefined ? { maxResults: input.maxResults } : {}),
                ...(input.maxScanned !== undefined ? { maxScanned: input.maxScanned } : {}),
                ...(input.maxMs !== undefined ? { maxMs: input.maxMs } : {}),
              }),
            input.rootPath,
          ),
      }),
    ),
  ]
}
