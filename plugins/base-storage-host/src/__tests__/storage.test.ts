import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createFolioStorageService, createFsSeam } from '../host.js'

describe('@folio/base-storage-host', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'folio-storage-'))
  })

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true })
  })

  it('allocates isolated data and cache directories per plugin and prevents path escape', async () => {
    const storage = createFolioStorageService({ dataDir: tmpDir })
    const canvasNs = storage.forPlugin('@folio/app-canvas-storage')
    const filesNs = storage.forPlugin('app-files-tree')

    expect(canvasNs.pluginId).toBe('app-canvas-storage')
    expect(fs.existsSync(canvasNs.dataDir)).toBe(true)
    expect(fs.existsSync(canvasNs.cacheDir)).toBe(true)
    expect(canvasNs.dataDir).not.toBe(filesNs.dataDir)
    expect(storage.listRegisteredPlugins()).toEqual(['app-canvas-storage', 'app-files-tree'])

    const store = canvasNs.jsonStore('settings.json', z.object({ snap: z.boolean() }), () => ({
      snap: true,
    }))
    expect(await store.read()).toEqual({ snap: true })
    await store.write({ snap: false })
    expect(await store.read()).toEqual({ snap: false })

    expect(() => canvasNs.dataPath('..', 'escape.json')).toThrow(/禁止越界/)
  })

  it('uses local atomic fs for plugin storage even when ctx.fs denies writes under workspace-write mode', async () => {
    const sandboxedDshFs = {
      resolve: vi.fn(async (p: string) => ({ targetKey: `opaque:${p}`, displayPath: p })),
      readText: vi.fn(async () => {
        throw Object.assign(new Error('missing file'), { code: 'FS_NOT_FOUND' })
      }),
      writeText: vi.fn(async (target: { displayPath: string }) => {
        throw new Error(
          `cannot write "${target.displayPath}": file access denied under workspace-write mode`,
        )
      }),
      stat: vi.fn(async () => undefined),
      listDir: vi.fn(async () => []),
      deleteFile: vi.fn(async () => {
        throw new Error('file access denied under workspace-write mode')
      }),
    }
    const ctx = {
      get: (name: string) => (name === 'fs' ? sandboxedDshFs : undefined),
    }

    const storage = createFolioStorageService({ dataDir: tmpDir, ctx })
    expect(storage.fs.provider).toBe('local-node-fs')

    const filesNs = storage.forPlugin('workspace-files-host')
    const metadataStore = filesNs.jsonStore(
      'metadata.json',
      z.object({ version: z.number(), tags: z.array(z.string()) }),
      () => ({ version: 1, tags: [] }),
    )

    await metadataStore.write({ version: 1, tags: ['starred'] })
    expect(await metadataStore.read()).toEqual({ version: 1, tags: ['starred'] })
    expect(sandboxedDshFs.writeText).not.toHaveBeenCalled()
  })

  it('safely probes ctx.get("fs") without throwing on Cordis-style Proxy contexts', async () => {    const files = new Map<string, string>()
    const fakeDshFs = {
      resolve: vi.fn(async (p: string) => ({ targetKey: `opaque:${p}`, displayPath: p })),
      readText: vi.fn(async (target: { targetKey: string }) => {
        expect(target.targetKey).toBeTypeOf('string')
        const text = files.get(target.targetKey)
        if (text === undefined) throw Object.assign(new Error('missing file'), { code: 'FS_NOT_FOUND' })
        return text
      }),
      writeText: vi.fn(async (target: { targetKey: string }, text: string) => {
        expect(target.targetKey).toBeTypeOf('string')
        files.set(target.targetKey, text)
      }),
      stat: vi.fn(async (target: { targetKey: string }) => files.has(target.targetKey) ? {} : undefined),
      listDir: vi.fn(async (target: { displayPath: string }) => {
        expect(target.displayPath).toBe('/virtual')
        return [{ name: 'sub', type: 'directory', target: { displayPath: '/virtual/sub' } }]
      }),
      deleteFile: vi.fn(async (target: { targetKey: string }) => {
        if (!files.delete(target.targetKey)) throw Object.assign(new Error('missing file'), { code: 'FS_STALE_VERSION' })
      }),
    }
    const proxyCtx = new Proxy(
      { get: (name: string) => (name === 'fs' ? fakeDshFs : undefined) },
      {
        get(target, prop) {
          if (prop === 'fs') throw new Error('cannot get property "fs" without inject')
          return (target as Record<PropertyKey, unknown>)[prop]
        },
      },
    )

    const seam = createFsSeam(proxyCtx)
    expect(seam.provider).toBe('dsh-ctx-fs')
    expect(await seam.readText('/virtual/a.json')).toBeNull()
    expect(await seam.exists('/virtual/a.json')).toBe(false)
    await seam.writeText('/virtual/a.json', '{"ok":true}')
    expect(await seam.readText('/virtual/a.json')).toBe('{"ok":true}')
    expect(await seam.exists('/virtual/a.json')).toBe(true)
    expect(await seam.listDir('/virtual')).toEqual([{ name: 'sub', path: '/virtual/sub', isDirectory: true }])
    await seam.remove('/virtual/a.json')
    await expect(seam.remove('/virtual/a.json')).resolves.toBeUndefined()
    expect(await seam.readText('/virtual/a.json')).toBeNull()
  })
})

describe('@folio/base-storage-host · JSON Store 兼容纪律', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'folio-store-compat-'))
  })

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true })
  })

  const demoDefaults = () => ({ a: 'default', b: 0, nested: { c: 1 } })
  const demoSchema = z.object({
    a: z.string(),
    b: z.number(),
    nested: z.object({ c: z.number() }),
  })

  const setup = async (raw: string, options?: { version?: number; migrate?: (raw: unknown, from: number) => unknown }) => {
    const storage = createFolioStorageService({ dataDir: tmpDir })
    const ns = storage.forPlugin('compat-probe')
    const store = ns.jsonStore('state.json', demoSchema, () => demoDefaults(), options)
    const filePath = ns.dataPath('state.json')
    await fsp.writeFile(filePath, raw, 'utf8')
    return { store, filePath }
  }

  const readFileJson = async (filePath: string): Promise<Record<string, unknown>> =>
    JSON.parse(await fsp.readFile(filePath, 'utf8')) as Record<string, unknown>

  it('reads legacy files written without a version marker', async () => {
    const { store } = await setup('{"a":"legacy","b":7,"nested":{"c":3}}')
    expect(await store.read()).toEqual({ a: 'legacy', b: 7, nested: { c: 3 } })
    const envelope = await store.readEnvelope()
    expect(envelope.readOnly).toBe(false)
    expect(envelope.migratedFrom).toBeNull()
    expect(envelope.unknownKeys).toEqual([])
  })

  it('fills missing fields from the default value instead of failing', async () => {
    const { store } = await setup('{"a":"partial"}')
    expect(await store.read()).toEqual({ a: 'partial', b: 0, nested: { c: 1 } })
  })

  it('preserves fields the current schema does not know about', async () => {
    const { store, filePath } = await setup(
      '{"a":"keep","b":1,"nested":{"c":2},"futureField":{"nested":true}}',
    )
    const envelope = await store.readEnvelope()
    expect(envelope.unknownKeys).toEqual(['futureField'])

    await store.write({ a: 'next', b: 2, nested: { c: 3 } })
    const onDisk = await readFileJson(filePath)
    expect(onDisk.futureField).toEqual({ nested: true })
    expect(onDisk.a).toBe('next')
  })

  it('stamps the current schema version on write', async () => {
    const { store, filePath } = await setup('{"a":"x","b":1,"nested":{"c":2}}', { version: 3 })
    await store.write({ a: 'y', b: 1, nested: { c: 2 } })
    const onDisk = await readFileJson(filePath)
    expect(onDisk['__schemaVersion']).toBe(3)
    expect(await store.readEnvelope()).toMatchObject({ schemaVersion: 3, readOnly: false })
  })

  it('degrades to read-only when the file was written by a newer version', async () => {
    const { store } = await setup(
      '{"__schemaVersion":9,"a":"future","b":1,"nested":{"c":2},"unknownShape":true}',
    )
    const envelope = await store.readEnvelope()
    expect(envelope.data.a).toBe('future')
    expect(envelope.readOnly).toBe(true)
    expect(envelope.schemaVersion).toBe(9)
    await expect(store.write({ a: 'clobber', b: 0, nested: { c: 0 } })).rejects.toMatchObject({
      code: 'json_store_read_only',
    })
    await expect(store.update(current => current)).rejects.toMatchObject({
      code: 'json_store_read_only',
    })
  })

  it('runs the migration once and upgrades the marker', async () => {
    const migrate = vi.fn((raw: unknown, fromVersion: number) => {
      expect(fromVersion).toBe(1)
      return { ...(raw as Record<string, unknown>), b: 42 }
    })
    const { store, filePath } = await setup('{"a":"old","nested":{"c":1}}', {
      version: 2,
      migrate,
    })

    const envelope = await store.readEnvelope()
    expect(migrate).toHaveBeenCalledTimes(1)
    expect(envelope.migratedFrom).toBe(1)
    expect(envelope.data).toEqual({ a: 'old', b: 42, nested: { c: 1 } })

    await store.write(envelope.data)
    expect((await readFileJson(filePath))['__schemaVersion']).toBe(2)
  })

  it('reports a corrupt file with a stable code', async () => {
    const { store } = await setup('{ not json at all')
    await expect(store.read()).rejects.toMatchObject({ code: 'json_store_corrupt' })
  })

  it('rejects structurally incompatible files instead of silently resetting them', async () => {
    const { store } = await setup('{"a":123,"b":"not-a-number","nested":"not-an-object"}')
    await expect(store.read()).rejects.toMatchObject({ code: 'json_store_incompatible' })
  })

  it('persists non-object root schemas without corrupting arrays into objects', async () => {
    const storage = createFolioStorageService({ dataDir: tmpDir })
    const ns = storage.forPlugin('array-store')
    const store = ns.jsonStore('items.json', z.array(z.string()), () => [])
    await store.write(['alpha', 'beta'])
    expect(await store.read()).toEqual(['alpha', 'beta'])
  })
})
