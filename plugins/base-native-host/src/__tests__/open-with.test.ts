import { EventEmitter } from 'node:events'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  spawn,
}))
import { openLocalPath } from '../win-shell.js'

const roots: string[] = []
afterEach(async () => {
  vi.resetAllMocks()
  await Promise.all(roots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })))
})

describe('opening files with a selected application', () => {
  it('launches the selected executable with a literal file argument without file associations', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'lf-open-with-'))
    roots.push(root)
    const executable = path.join(root, 'drawing app.exe')
    const drawing = path.join(root, '中文 & 物料.tdraw')
    await fsp.writeFile(executable, '')
    await fsp.writeFile(drawing, '')
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() })
    spawn.mockImplementation(() => { queueMicrotask(() => child.emit('spawn')); return child })
    expect(await openLocalPath(drawing, { executable })).toEqual({ openedPath: drawing })
    expect(spawn).toHaveBeenCalledWith(executable, [drawing], expect.objectContaining({ detached: true, stdio: 'ignore', windowsHide: false }))
    expect(child.unref).toHaveBeenCalledOnce()
    await expect(openLocalPath(drawing, { executable: root })).rejects.toMatchObject({ code: 'invalid_application' })
  })
})
