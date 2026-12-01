import { describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createFolioStorageService } from '../../../base-storage-host/src/host.js'
import { createMaterialCatalogService } from '../catalog.js'

describe('shared material catalog', () => {
  it.each(['{broken', JSON.stringify({__schemaVersion:2,version:1,defaultOptions:[],defaultTemplates:[],projectData:{}})])('leaves an unreadable or future legacy catalog untouched: %s',async raw=>{
    const root=await mkdtemp(path.join(os.tmpdir(),'lf-materials-invalid-'))
    try {
      const storage=createFolioStorageService({dataDir:root})
      const legacy=storage.forPlugin('workspace-materials-host')
      await legacy.fs.writeText(legacy.dataPath('catalog.json'),raw)
      const service=createMaterialCatalogService(storage)
      await expect(service.forWorkspace('materials').getCatalog()).rejects.toThrow()
      expect(await legacy.fs.readText(legacy.dataPath('catalog.json'))).toBe(raw)
      const target=storage.forPlugin('base-material-forms-host')
      expect(await target.fs.exists(target.dataPath('catalog.json'))).toBe(false)
    } finally {await rm(root,{recursive:true,force:true})}
  })

  it('shares globals but isolates equal project IDs and preserves legacy data once', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'lf-materials-'))
    try {
      const storage = createFolioStorageService({ dataDir: root })
      const legacy = storage.forPlugin('workspace-materials-host')
      const row = {id:'old', category:'material', label:'旧材质', value:'旧材质', description:'', sortOrder:1, createdAt:1, updatedAt:1}
      const raw = JSON.stringify({version:1, defaultOptions:[row], defaultTemplates:[], projectData:{same:{options:[row],templates:[]}}})
      await legacy.fs.writeText(legacy.dataPath('catalog.json'), raw)
      const service = createMaterialCatalogService(storage)
      const vc = service.forWorkspace('materials')
      const td = service.forWorkspace('tracedraw')
      expect((await vc.getCatalog('same')).projectOptions[0]?.id).toBe('old')
      expect((await td.getCatalog('same')).projectOptions).toEqual([])
      await td.upsertOption({scope:'default', category:'craft', value:'UV'})
      expect((await vc.getCatalog()).defaultOptions.some(r=>r.value==='UV')).toBe(true)
      await td.upsertOption({scope:'project',projectId:'same',category:'material',value:'新材质'})
      expect((await vc.getCatalog('same')).projectOptions.map(r=>r.value)).toEqual(['旧材质'])
      expect((await td.getCatalog('same')).projectOptions.map(r=>r.value)).toEqual(['新材质'])
      expect(await legacy.fs.readText(legacy.dataPath('catalog.json'))).toBe(raw)
      expect((await createMaterialCatalogService(storage).forWorkspace('materials').getCatalog()).defaultOptions.filter(r=>r.id==='old')).toHaveLength(1)
    } finally { await rm(root,{recursive:true,force:true}) }
  })
})
