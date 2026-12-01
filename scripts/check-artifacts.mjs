#!/usr/bin/env node
/**
 * Syntax-checks every generated `lib/index.js` and `lib/client.js` across `plugins/*`,
 * then checks that each plugin's `files` list resolves on disk —— `pack:workbench`
 * copies exactly those paths into the archive, and a path that only exists in the
 * manifest used to surface as a CI-only crash, after the whole release was pushed.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pluginsDir = path.join(repoRoot, 'plugins')

let checked = 0
for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const libDir = path.join(pluginsDir, entry.name, 'lib')
  if (!fs.existsSync(libDir)) continue
  const targets = fs
    .readdirSync(libDir, { withFileTypes: true })
    .filter(
      item =>
        item.isFile() &&
        (item.name === 'index.js' || item.name === 'client.js' || item.name.endsWith('.worker.js')),
    )
    .map(item => path.join(libDir, item.name))
  for (const full of targets) {
    execFileSync(process.execPath, ['--check', full], { stdio: 'inherit' })
    checked += 1
  }
}

if (checked === 0) {
  console.error('No built plugin artifacts found to check.')
  process.exit(1)
}
console.log(`node --check passed on ${checked} plugin artifacts.`)

let manifests = 0
const missing = []
for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const manifestPath = path.join(pluginsDir, entry.name, 'package.json')
  if (!fs.existsSync(manifestPath)) continue
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  manifests += 1
  for (const file of manifest.files ?? []) {
    if (file.includes('*')) continue
    if (!fs.existsSync(path.join(pluginsDir, entry.name, file))) {
      missing.push(`plugins/${entry.name}/${file}`)
    }
  }
}

if (missing.length > 0) {
  console.error('package.json "files" paths missing on disk (pack:workbench would fail):')
  for (const item of missing) console.error(`  ${item}`)
  process.exit(1)
}
console.log(`package.json "files" lists resolve for ${manifests} plugins.`)
