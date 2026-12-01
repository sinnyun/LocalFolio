import type { FolioMaterialCatalogService, FolioStorageService } from '@folio/base-contract'
import { FolioError } from '@folio/base-contract'
import { CatalogStateSchema, type CatalogState } from '@folio/base-contract/material-forms'
import { createDefaultCatalog } from './defaults.js'
import { createCatalogSession } from './session.js'

export function createMaterialCatalogService(storage: FolioStorageService, invalidate: () => void = () => {}): FolioMaterialCatalogService {
  const namespace = storage.forPlugin('base-material-forms-host')
  const shared = namespace.jsonStore('catalog.json', CatalogStateSchema.passthrough(), createDefaultCatalog)
  const key = (owner: string, project: string) => `${encodeURIComponent(owner)}:${encodeURIComponent(project)}`
  let initialization: Promise<void> | undefined
  async function initialize(): Promise<void> {
    if (await namespace.fs.exists(shared.filePath)) return
    const old = storage.forPlugin('workspace-materials-host')
    const raw = await old.fs.readText(old.dataPath('catalog.json'))
    if (raw === null) { await shared.write(createDefaultCatalog()); return }
    const input: unknown = JSON.parse(raw)
    if (!input || typeof input !== 'object' || ('__schemaVersion' in input && input.__schemaVersion !== 1)) {
      throw new FolioError('catalog_migration_version', '旧物料目录版本无法迁移，原文件未修改', 409)
    }
    const parsed = CatalogStateSchema.passthrough().parse(input)
    const projectData: CatalogState['projectData'] = {}
    for (const [id, bucket] of Object.entries(parsed.projectData)) projectData[key('materials', id)] = bucket
    // Preserve the original source before publishing the shared authority.
    await old.fs.writeText(old.dataPath(`catalog.before-shared-${Date.now()}.json`), raw)
    await shared.write({...parsed, projectData})
  }
  function ready(): Promise<void> {
    initialization ??= initialize().catch(error => { initialization = undefined; throw error })
    return initialization
  }
  return {
    forWorkspace(owner) {
      if (!/^[a-zA-Z0-9_-]+$/.test(owner)) throw new FolioError('invalid_workspace', '工作区标识无效', 400)
      const prefix = `${encodeURIComponent(owner)}:`
      function project(state: CatalogState): CatalogState {
        const projectData: CatalogState['projectData'] = {}
        for (const [id, bucket] of Object.entries(state.projectData)) {
          if (id.startsWith(prefix)) projectData[decodeURIComponent(id.slice(prefix.length))] = bucket
        }
        return {...state, projectData}
      }
      return createCatalogSession({
        async read() { await ready(); return project(await shared.read()) },
        async update(updater) {
          await ready()
          const result = await shared.update(current => {
            const next = updater(project(current))
            const projectData = Object.fromEntries(Object.entries(current.projectData).filter(([id])=>!id.startsWith(prefix)))
            for (const [id, bucket] of Object.entries(next.projectData)) projectData[key(owner,id)] = bucket
            return {...current, defaultOptions:next.defaultOptions, defaultTemplates:next.defaultTemplates, projectData}
          })
          invalidate()
          return project(result)
        },
      })
    },
  }
}
