import { describe, expect, it, vi } from 'vitest'
import type { FilesUiExtension } from '@folio/base-contract'
import { createFolioFilesUiService } from '../extension-registry.js'

function extension(id: string, order?: number): FilesUiExtension {
  return order === undefined ? { id } : { id, order }
}

describe('folioFiles extension registry', () => {
  it('sorts by order then id', () => {
    const service = createFolioFilesUiService()
    service.registerExtension(extension('zeta', 20))
    service.registerExtension(extension('alpha', 20))
    service.registerExtension(extension('mid', 10))
    service.registerExtension(extension('default'))

    // 缺省 order 是 100，所以显式给了 10 / 20 的都排在它前面。
    expect(service.listExtensions().map(item => item.id)).toEqual([
      'mid',
      'alpha',
      'zeta',
      'default',
    ])
  })

  it('lets a later registration with the same id win, and disposing the old one is a no-op', () => {
    const service = createFolioFilesUiService()
    const first = extension('slot', 10)
    const second = extension('slot', 10)

    const disposeFirst = service.registerExtension(first)
    service.registerExtension(second)
    disposeFirst()

    expect(service.listExtensions()).toHaveLength(1)
    expect(service.listExtensions()[0]).toBe(second)
  })

  it('notifies subscribers on register and unregister', () => {
    const service = createFolioFilesUiService()
    const listener = vi.fn()
    service.subscribe(listener)

    const dispose = service.registerExtension(extension('probe'))
    expect(listener).toHaveBeenCalledTimes(1)

    dispose()
    expect(listener).toHaveBeenCalledTimes(2)
    expect(service.listExtensions()).toHaveLength(0)
  })

  it('returns an empty snapshot before anything is registered', () => {
    const service = createFolioFilesUiService()
    expect(service.listExtensions()).toEqual([])
  })
})
