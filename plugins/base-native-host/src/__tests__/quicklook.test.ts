import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildQuickLookMessage,
  createUnsupportedPreviewer,
  createWindowsQuickLookPreviewer,
  QUICKLOOK_INVOKE,
  QUICKLOOK_PIPE_PREFIX,
  type QuickLookTransport,
} from '../win-quicklook.js'

const tempDirs: string[] = []

async function makeTempFile(name = 'photo.png'): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'lf-quicklook-test-'))
  tempDirs.push(dir)
  const file = path.join(dir, name)
  await fsp.writeFile(file, 'x')
  return file
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0, tempDirs.length).map(dir => fsp.rm(dir, { recursive: true, force: true })),
  )
})

interface RecordingTransport extends QuickLookTransport {
  readonly sent: { pipe: string; line: string }[]
  readonly launched: { executable: string; filePath: string }[]
}

function createFakeTransport(overrides: {
  pipes?: () => readonly string[]
  sendResult?: boolean
  executable?: string | null
  onLaunch?: () => void
} = {}): RecordingTransport {
  const sent: { pipe: string; line: string }[] = []
  const launched: { executable: string; filePath: string }[] = []
  let pipes = overrides.pipes ?? (() => [`${QUICKLOOK_PIPE_PREFIX}S-1-5-21-TEST`])

  return {
    sent,
    launched,
    listPipes: () => pipes(),
    send: async (pipe, line) => {
      sent.push({ pipe, line })
      return overrides.sendResult ?? true
    },
    locateExecutable: () => overrides.executable ?? null,
    launch: (executable, filePath) => {
      launched.push({ executable, filePath })
      overrides.onLaunch?.()
      pipes = () => [`${QUICKLOOK_PIPE_PREFIX}S-1-5-21-TEST`]
    },
    sleep: async () => {},
  }
}

describe('@folio/base-native-host quick look', () => {
  it('formats the pipe message with the trailing options separator', () => {
    expect(buildQuickLookMessage(QUICKLOOK_INVOKE, 'C:\\a\\b.png')).toBe(
      `${QUICKLOOK_INVOKE}|C:\\a\\b.png|`,
    )
  })

  it('rejects a missing target before touching Quick Look', async () => {
    const transport = createFakeTransport()
    const previewer = createWindowsQuickLookPreviewer({ transport })

    const missing = path.join(os.tmpdir(), `missing-${Date.now()}.png`)
    await expect(previewer.preview(missing)).resolves.toEqual({
      supported: false,
      previewedPath: null,
      reason: 'not-found',
    })
    expect(transport.sent).toHaveLength(0)
  })

  it('sends Invoke through the running instance pipe without launching a process', async () => {
    const file = await makeTempFile()
    const transport = createFakeTransport()
    const previewer = createWindowsQuickLookPreviewer({ transport })

    const result = await previewer.preview(file)

    expect(result.reason).toBe('ok')
    expect(result.supported).toBe(true)
    expect(transport.launched).toHaveLength(0)
    expect(transport.sent).toHaveLength(1)
    expect(transport.sent[0].line).toBe(`${QUICKLOOK_INVOKE}|${path.resolve(file)}|`)
  })

  it('launches the executable when no pipe is listening, then sends once the pipe appears', async () => {
    const file = await makeTempFile()
    const transport = createFakeTransport({
      pipes: () => [],
      executable: 'C:\\QuickLook\\QuickLook.exe',
    })
    const previewer = createWindowsQuickLookPreviewer({ transport })

    const result = await previewer.preview(file)

    expect(result.reason).toBe('ok')
    expect(transport.launched).toEqual([
      { executable: 'C:\\QuickLook\\QuickLook.exe', filePath: path.resolve(file) },
    ])
    expect(transport.sent).toHaveLength(1)
  })

  it('falls back to launching when the pipe rejects the message', async () => {
    const file = await makeTempFile()
    const transport = createFakeTransport({
      sendResult: false,
      executable: 'C:\\QuickLook\\QuickLook.exe',
    })
    const previewer = createWindowsQuickLookPreviewer({ transport })

    const result = await previewer.preview(file)

    expect(result.reason).toBe('ok')
    expect(transport.launched).toHaveLength(1)
  })

  it('reports not-installed when neither a pipe nor an executable exists', async () => {
    const file = await makeTempFile()
    const transport = createFakeTransport({ pipes: () => [], executable: null })
    const previewer = createWindowsQuickLookPreviewer({ transport })

    await expect(previewer.preview(file)).resolves.toEqual({
      supported: false,
      previewedPath: null,
      reason: 'not-installed',
    })
  })

  it('keeps an unsupported previewer explicit', async () => {
    await expect(createUnsupportedPreviewer().preview('C:\\a\\b.png')).resolves.toEqual({
      supported: false,
      previewedPath: null,
      reason: 'unsupported',
    })
  })
})
