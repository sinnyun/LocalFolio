#!/usr/bin/env node
/**
 * 按插件范围跑测试 / 类型检查。
 *
 * 项目是完全插件化的（每个 `plugins/*` 是独立 DSH 插件，插件之间只经 Cordis 服务与
 * `ctx.folioRuntime` 动作协作），所以日常开发一个插件**不需要**跑全量套件：
 *
 *   pnpm test:plugin base-thumbs-host          # 只跑这个插件的测试
 *   pnpm typecheck:plugin workspace-files-ui   # 只对这个插件做类型检查（含它的传递依赖）
 *   pnpm test:plugin @folio/base-contract      # libs 也可以
 *   pnpm test:workspace projects              # 只装配项目库及其依赖
 *
 * 全量 `pnpm run verify` 留给「改了契约层 / 跨插件动作契约」和提交前。
 *
 * 用法：
 *   node scripts/scope.mjs test <name> [<name>...]
 *   node scripts/scope.mjs typecheck <name> [<name>...]
 *   node scripts/scope.mjs workspace [<workspace-id>]
 *   node scripts/scope.mjs list
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const scratchDir = path.join(repoRoot, '.scratch', 'scope')

function normalizeName(raw) {
  return raw.trim().replace(/^@folio\//, '').replace(/[/\\]+$/, '')
}

function discover() {
  const result = new Map()
  for (const group of ['plugins', 'libs']) {
    const dir = path.join(repoRoot, group)
    if (!fs.existsSync(dir)) continue
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const pkgPath = path.join(dir, entry.name, 'package.json')
      if (!fs.existsSync(pkgPath)) continue
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
      result.set(entry.name, {
        name: entry.name,
        packageName: pkg.name ?? `@folio/${entry.name}`,
        dir: path.join(dir, entry.name),
      })
    }
  }
  return result
}

function resolveTargets(rawNames) {
  const known = discover()
  const targets = []
  const unknown = []

  for (const raw of rawNames) {
    const normalized = normalizeName(raw)
    const direct = known.get(normalized)
    if (direct) {
      targets.push(direct)
      continue
    }
    // 允许用包名（@folio/xxx）或去掉 @folio/ 后的名字
    const byPackage = [...known.values()].find(t => t.packageName === raw.trim())
    if (byPackage) targets.push(byPackage)
    else unknown.push(raw)
  }

  if (unknown.length > 0) {
    console.error(`未知插件：${unknown.join(', ')}`)
    console.error(`可用：${[...known.keys()].sort().join(', ')}`)
    process.exit(1)
  }
  return targets
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    stdio: 'inherit',
    ...options,
  })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

/**
 * 单插件模式下的已知误报：`libs/base-contract/src/index.ts` 对 cordis 的
 * `Context.effect` 增强，在只纳入部分界面插件时会被判成与 `Fiber.effect` 冲突
 * （全量 tsc 为绿，构建与测试也不受影响）。只降级这一条，其他错误照常失败。
 */
const KNOWN_SCOPED_TYPE_FALSE_POSITIVE =
  /libs[\\/]base-contract[\\/]src[\\/]index\.ts\(\d+,\d+\): error TS2430: Interface 'Context' incorrectly extends interface 'Pick<Fiber, "effect">'/

// 直接调用本地二进制，避免 shell 与 npx 的额外开销/告警。
const VITEST_BIN = path.join(repoRoot, 'node_modules', 'vitest', 'vitest.mjs')
const TSC_BIN = path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc')

function runTests(targets) {
  // vitest 定位到具体目录，只会编译这些测试文件及其 import 图——
  // 其他插件的半成品不会被加载，这正是按插件开发需要的隔离。
  const paths = targets.map(t => path.relative(repoRoot, t.dir).split(path.sep).join('/'))
  console.log(`▶ 测试：${targets.map(t => t.name).join(', ')}`)
  run(process.execPath, [VITEST_BIN, 'run', ...paths])
}

function runTypecheck(targets) {
  fs.mkdirSync(scratchDir, { recursive: true })
  // `declare module '@deepseek-ai/cordis'` 要求该模块在类型图里；只查 libs 时没人 import 它，
  // 放一个一行的环境入口把模块带进来。
  const ambientPath = path.join(scratchDir, 'cordis-ambient.ts')
  fs.writeFileSync(ambientPath, "import '@deepseek-ai/cordis'\n", 'utf8')
  // 每个目标一份临时 tsconfig：只 include 目标目录，但 tsc 仍会编译它 import 到的
  // 文件（契约层等），所以拿到的是「该插件 + 传递依赖」的检查范围，
  // 不会因为无关插件里存在语法错误而报红。
  for (const target of targets) {
    const configPath = path.join(scratchDir, `tsconfig.${target.name}.json`)
    // include 是相对 tsconfig 自身位置解析的，所以要基于 .scratch/scope 回推。
    const relFromScratch = p => path.relative(scratchDir, p).split(path.sep).join('/')
    const config = {
      extends: path.join(repoRoot, 'tsconfig.json').split(path.sep).join('/'),
      include: [
        relFromScratch(path.join(target.dir, 'src')) + '/**/*.ts',
        relFromScratch(path.join(target.dir, 'src')) + '/**/*.tsx',
        // 环境声明（`*.css` / `*.svg` 等）散在各插件里，必须一并带上，
        // 否则会出现「全量不报、单插件报」的假错误。
        relFromScratch(path.join(repoRoot, 'plugins')) + '/*/src/**/*.d.ts',
        relFromScratch(path.join(repoRoot, 'libs')) + '/*/src/**/*.d.ts',
        relFromScratch(ambientPath),
      ],
      exclude: [relFromScratch(path.join(repoRoot, 'node_modules')), '**/lib', '**/dist'],
    }
    fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
    console.log(`▶ 类型检查：${target.name}`)
    const result = spawnSync(
      process.execPath,
      [TSC_BIN, '--noEmit', '-p', path.relative(repoRoot, configPath).split(path.sep).join('/')],
      { cwd: repoRoot, encoding: 'utf8' },
    )
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
    if (result.status === 0) {
      if (output) console.log(output)
      continue
    }

    const errorLines = output.split(/\r?\n/).filter(line => / error TS\d+/.test(line))
    const realErrors = errorLines.filter(line => !KNOWN_SCOPED_TYPE_FALSE_POSITIVE.test(line.trim()))
    if (errorLines.length > 0 && realErrors.length === 0) {
      console.log('  ⚠ 仅命中单插件模式已知误报（全量 pnpm run typecheck 为绿）：')
      for (const line of errorLines) console.log(`    ${line.trim()}`)
      continue
    }
    console.log(output)
    process.exit(1)
  }
}

const [command, ...names] = process.argv.slice(2)

if (!command || command === 'list') {
  const known = discover()
  for (const target of [...known.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    console.log(`${target.name.padEnd(32)} ${target.packageName}`)
  }
  process.exit(0)
}

if (command === 'workspace') {
  const workspaces = [...discover().keys()]
    .filter(name => /^workspace-.+-ui$/.test(name))
    .map(name => name === 'workspace-active-ui' ? 'active-projects' : name.slice(10, -3))
  if (names.length > 1 || (names.length === 1 && !workspaces.includes(names[0]))) {
    console.error(`用法：pnpm test:workspace [工作区 ID]\n可用：${workspaces.sort().join(', ')}`)
    process.exit(1)
  }
  const args = names.length === 0 ? [] : ['--testNamePattern', `^${names[0]} `]
  run(process.execPath, [VITEST_BIN, 'run', 'tests/workspaces', ...args])
  process.exit(0)
}

if (names.length === 0) {
  console.error('用法：node scripts/scope.mjs <test|typecheck> <插件名> [...]')
  process.exit(1)
}

const targets = resolveTargets(names)

if (command === 'test') runTests(targets)
else if (command === 'typecheck') runTypecheck(targets)
else {
  console.error(`未知子命令：${command}（可用：test / typecheck / list）`)
  process.exit(1)
}
