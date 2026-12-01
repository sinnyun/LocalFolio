import { describe, expect, it } from 'vitest'
import { runManagedSubprocess } from '../subprocess.js'

describe('DSH subprocess bridge', () => {
  it('supplies an explicit working directory when the caller uses the default', async () => {
    const result = await runManagedSubprocess({ command: 'test-command' }, {
      spawn(spec) {
        expect(spec.cwd.includes('\0')).toBe(false)
        expect(spec.cwd).toBe(process.cwd())
        return { done: Promise.resolve({ exitCode: 0, signal: null }) }
      },
    })
    expect(result).toMatchObject({ code: 0, backend: 'dsh-subprocess' })
  })
})
