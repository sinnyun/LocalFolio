import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

/**
 * 外部软件的安装位置发现。
 *
 * 面板内置的候选目录只能覆盖「按默认路径安装」的情况；软件装在 D 盘、装在
 * `X:\Tools\...`、或安装器只写了注册表时，路径探测会误报「未安装」。
 * 这里补上三类来源：注册表 App Paths、盘符浅扫、各包管理器约定目录。
 *
 * 所有结果按 60 秒缓存：一次扫描里 8 个检测项会重复问同一批盘符，
 * 不缓存会让 `stat` 次数随盘符数量线性膨胀。
 */

const CACHE_TTL_MS = 60_000
const cache = new Map<string, { at: number; paths: readonly string[] }>()

export function cachedCandidates(key: string, build: () => readonly string[]): readonly string[] {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.paths
  let paths: readonly string[]
  try {
    paths = build()
  } catch {
    paths = []
  }
  cache.set(key, { at: Date.now(), paths })
  return paths
}

export function resetCandidateCacheForTests(): void {
  cache.clear()
}

/** 存在的盘符（C–Z）。网络盘可能慢，但一次缓存 60 秒，摊薄到每次扫描只有首次付费。 */
export function windowsDrives(): string[] {
  if (process.platform !== 'win32') return []
  const drives: string[] = []
  for (let code = 67; code <= 90; code += 1) {
    const letter = String.fromCharCode(code)
    try {
      if (fs.existsSync(`${letter}:\\`)) drives.push(`${letter}:\\`)
    } catch {
      // 无权限 / 未就绪的盘符直接跳过。
    }
  }
  return drives
}

/**
 * 读 `App Paths`：标准安装器（NSIS/Inno/Squirrel）通常会把主程序登记在这里。
 * 注册表查询约 20–40ms，失败（键不存在）也很快返回。
 */
export function appPathFromRegistry(exeName: string): string | null {
  if (process.platform !== 'win32') return null
  for (const hive of ['HKLM', 'HKCU']) {
    try {
      const output = execFileSync(
        'reg.exe',
        [
          'query',
          `${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exeName}`,
          '/ve',
        ],
        {
          encoding: 'utf8',
          timeout: 3_000,
          windowsHide: true,
          // 键不存在时 reg.exe 会往 stderr 写一行错误；显式接管两个管道，别让它漏到宿主日志。
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )
      const match = /REG_SZ\s+(.+?)\s*$/m.exec(output)
      const candidate = match?.[1]?.trim().replace(/^"|"$/g, '')
      if (candidate && fs.existsSync(candidate)) return candidate
    } catch {
      // 键不存在或 reg.exe 不可用。
    }
  }
  return null
}

export function dedupePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const candidate of paths) {
    const key = candidate.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(candidate)
  }
  return out
}

interface DriveScanSpec {
  readonly fileNames: readonly string[]
  readonly directoryPaths: readonly (readonly string[])[]
}

/** 盘符浅扫：`<drive>:\<dir>\<exe>`，只探固定层级，不做全盘递归。 */
export function driveScanCandidates(spec: DriveScanSpec): string[] {
  const out: string[] = []
  for (const drive of windowsDrives()) {
    for (const segments of spec.directoryPaths) {
      for (const fileName of spec.fileNames) {
        out.push(path.win32.join(drive, ...segments, fileName))
      }
    }
  }
  return out
}

export function packageManagerCandidates(
  env: NodeJS.ProcessEnv,
  fileNames: readonly string[],
): string[] {
  const out: string[] = []
  const userProfile = env['USERPROFILE'] || ''
  const programData = env['ProgramData'] || 'C:\\ProgramData'
  if (userProfile) {
    for (const fileName of fileNames) {
      out.push(path.win32.join(userProfile, 'scoop', 'shims', fileName))
    }
  }
  for (const fileName of fileNames) {
    out.push(path.win32.join(programData, 'chocolatey', 'bin', fileName))
  }
  return out
}

/** Winget 的包目录是 `<id>_<hash>`，只能按目录名前缀匹配后再拼相对路径。 */
export function wingetPackageCandidates(
  env: NodeJS.ProcessEnv,
  packagePrefix: string,
  fileName: string,
  relativeDirs: readonly (readonly string[])[],
): string[] {
  const localAppData = env['LOCALAPPDATA']
  if (!localAppData) return []
  const packagesDir = path.win32.join(localAppData, 'Microsoft', 'WinGet', 'Packages')
  let roots: string[]
  try {
    roots = fs
      .readdirSync(packagesDir)
      .filter(entry => entry.toLowerCase().startsWith(packagePrefix.toLowerCase()))
      .map(entry => path.win32.join(packagesDir, entry))
  } catch {
    return []
  }

  const out: string[] = []
  for (const root of roots) {
    for (const relative of relativeDirs) {
      out.push(path.win32.join(root, ...relative, fileName))
    }
    // 解压型包通常多一层版本目录（ffmpeg-7.1.1-essentials_build），也一并试。
    let subdirs: string[] = []
    try {
      subdirs = fs
        .readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
    } catch {
      // 包目录不可读就只用根层变体。
    }
    for (const subdir of subdirs.slice(0, 12)) {
      for (const relative of relativeDirs) {
        out.push(path.win32.join(root, subdir, ...relative, fileName))
      }
    }
  }
  return out
}

export type CandidateBuilder = (env: NodeJS.ProcessEnv) => readonly string[]
