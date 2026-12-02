import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Context, type Fiber } from '@deepseek-ai/cordis'
import { onTestFinished, vi } from 'vitest'
import { createDefaultPluginManifest } from '../../plugins/base-runtime-host/src/default-manifest.js'

type PluginContext = Parameters<typeof import('../../plugins/base-runtime-host/src/host.js').apply>[0]

interface PluginEntry {
  readonly inject?: readonly string[]
  apply(ctx: PluginContext): unknown
}

interface PackageMetadata {
  readonly dsh?: {
    readonly client?: {
      readonly inject?: readonly string[]
      readonly external?: readonly string[]
    }
  }
}

// Vitest resolves the lazy entry imports. Only the selected plugins execute.
declare global {
  interface ImportMeta {
    glob<T>(patterns: string[]): Record<string, () => Promise<T>>
    glob<T>(pattern: string, options: { eager: true; import: 'default' }): Record<string, T>
  }
}

const entries = import.meta.glob<PluginEntry>([
  '../../plugins/*/src/host.ts',
  '../../plugins/*/src/client.tsx',
])
const packages = import.meta.glob<PackageMetadata>('../../plugins/*/package.json', {
  eager: true,
  import: 'default',
})
const manifest = new Map(createDefaultPluginManifest().dshPlugins.map(record => [record.id, record]))

function resolvePlugins(roots: readonly string[]): string[] {
  const selected = new Set<string>()
  const visiting = new Set<string>()

  function visit(id: string): void {
    if (selected.has(id)) return
    if (visiting.has(id)) throw new Error(`Dependency cycle: ${[...visiting, id].join(' → ')}`)
    const record = manifest.get(id)
    const pkg = packages[`../../plugins/${id}/package.json`]
    if (!record?.enabled || !pkg) throw new Error(`Missing enabled plugin: ${id}`)
    const client = pkg.dsh?.client
    visiting.add(id)
    for (const dependency of [
      ...record.dependsOn,
      ...(client?.inject ?? []),
      ...(client?.external ?? []),
    ]) {
      if (dependency.startsWith('@folio/')) visit(dependency.slice('@folio/'.length))
    }
    visiting.delete(id)
    selected.add(id)
  }

  for (const id of roots) visit(id)
  return [...selected]
}

export async function startWorkspace(workspace: string) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'localfolio-workspace-test-'))
  const root = new Context()
  // The repo entry types augment Cordis through the plugins' own dependency.
  const ctx = root as unknown as Context & PluginContext
  const active = new Map<string, Fiber>()
  onTestFinished(async () => {
    try {
      await root.fiber.dispose()
    } finally {
      vi.unstubAllEnvs()
      await fsp.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    }
  })
  vi.stubEnv('LOCALFOLIO_DATA_DIR', path.join(dir, 'storage'))

  // These three services are supplied by DSH. LocalFolio's own services use
  // their real entries and are never replaced with mocks.
  ctx.provide('slots', {
    inject: (_name: string, install: () => () => void) => install(),
    register: () => () => {},
  })
  if (workspace === 'tracedraw') {
    ctx.provide('mcpManager', { list: () => [] })
    ctx.provide('tools', {})
  }

  async function enable(...roots: string[]): Promise<string[]> {
    const added: string[] = []
    for (const id of resolvePlugins(roots)) {
      if (active.has(id)) continue
      const load = entries[`../../plugins/${id}/src/host.ts`] ??
        entries[`../../plugins/${id}/src/client.tsx`]
      if (!load) throw new Error(`Missing plugin entry: ${id}`)
      const entry = await load()
      const inject = [...(entry.inject ?? [])]
      const fiber = await root.plugin({
        name: id,
        inject,
        apply: scope => entry.apply(scope as unknown as PluginContext),
      })
      if (fiber.state !== root.fiber.state) {
        const missing = inject.filter(service => ctx.get(service) === undefined)
        throw new Error(`${id} failed to activate. Missing services: ${missing.join(', ')}`)
      }
      active.set(id, fiber)
      added.push(id)
    }
    return added
  }

  async function disable(ids: readonly string[]): Promise<void> {
    for (const id of [...ids].reverse()) {
      await active.get(id)?.dispose()
      active.delete(id)
    }
  }

  // The ID of the visible workspace differs from the active-projects package.
  await enable(`workspace-${workspace === 'active-projects' ? 'active' : workspace}-ui`)
  return { ctx, dir, enabled: () => [...active.keys()], enable, disable }
}
