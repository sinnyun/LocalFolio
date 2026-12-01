import crypto from 'node:crypto'
import { FolioError, type JsonStore } from '@folio/base-contract'
import type { MaterialDataScope, MaterialFieldCategory, MaterialOptionItem, MaterialTemplateItem } from '@folio/base-contract/materials'
import type { CatalogState } from '@folio/base-contract/material-forms'
import { createDefaultCatalog } from './defaults.js'
function newId(prefix: string) { return `${prefix}-${crypto.randomUUID()}` }
export function createCatalogSession(catalogStore: Pick<JsonStore<CatalogState>, 'read'|'update'>) {
  async function getCatalog(projectId?: string | null): Promise<{
    readonly defaultOptions: readonly MaterialOptionItem[]
    readonly defaultTemplates: readonly MaterialTemplateItem[]
    readonly projectOptions: readonly MaterialOptionItem[]
    readonly projectTemplates: readonly MaterialTemplateItem[]
  }> {
    const state = await catalogStore.read()
    const bucket = projectId ? state.projectData[projectId] : undefined
    return {
      defaultOptions: [...state.defaultOptions].sort((a, b) => a.sortOrder - b.sortOrder),
      defaultTemplates: [...state.defaultTemplates].sort((a, b) => a.sortOrder - b.sortOrder),
      projectOptions: [...(bucket?.options ?? [])].sort((a, b) => a.sortOrder - b.sortOrder),
      projectTemplates: [...(bucket?.templates ?? [])].sort((a, b) => a.sortOrder - b.sortOrder),
    }
  }

  async function upsertOption(input: {
    readonly scope: MaterialDataScope
    readonly projectId?: string
    readonly id?: string
    readonly category: MaterialFieldCategory
    readonly label?: string
    readonly value: string
    readonly description?: string
    readonly sortOrder?: number
  }): Promise<void> {
    const value = input.value.trim()
    if (!value) throw new FolioError('invalid_input', '选项值不能为空', 400)
    const label = (input.label?.trim() || value)
    const description = (input.description ?? '').trim()
    const now = Date.now()

    await catalogStore.update(curr => {
      if (input.scope === 'default') {
        const list = [...curr.defaultOptions]
        const idx = input.id
          ? list.findIndex(o => o.id === input.id)
          : list.findIndex(o => o.category === input.category && o.value === value)
        const item: MaterialOptionItem =
          idx >= 0
            ? {
                ...list[idx]!,
                category: input.category,
                label,
                value,
                description,
                sortOrder: input.sortOrder ?? list[idx]!.sortOrder,
                updatedAt: now,
              }
            : {
                id: newId('opt'),
                category: input.category,
                label,
                value,
                description,
                sortOrder: input.sortOrder ?? list.length + 1,
                createdAt: now,
                updatedAt: now,
              }
        if (idx >= 0) list[idx] = item
        else list.push(item)
        return { ...curr, defaultOptions: list }
      }

      if (!input.projectId) {
        throw new FolioError('project_required', '项目数据操作需要指定 projectId', 400)
      }
      const bucket = curr.projectData[input.projectId] ?? { options: [], templates: [] }
      const list = [...bucket.options]
      const idx = input.id
        ? list.findIndex(o => o.id === input.id)
        : list.findIndex(o => o.category === input.category && o.value === value)
      const item: MaterialOptionItem =
        idx >= 0
          ? {
              ...list[idx]!,
              category: input.category,
              label,
              value,
              description,
              sortOrder: input.sortOrder ?? list[idx]!.sortOrder,
              updatedAt: now,
            }
          : {
              id: newId('popt'),
              category: input.category,
              label,
              value,
              description,
              sortOrder: input.sortOrder ?? list.length + 1,
              createdAt: now,
              updatedAt: now,
            }
      if (idx >= 0) list[idx] = item
      else list.push(item)
      return {
        ...curr,
        projectData: {
          ...curr.projectData,
          [input.projectId]: { ...bucket, options: list },
        },
      }
    })
  }

  async function deleteOptions(input: {
    readonly scope: MaterialDataScope
    readonly projectId?: string
    readonly ids: readonly string[]
  }): Promise<void> {
    const idSet = new Set(input.ids)
    await catalogStore.update(curr => {
      if (input.scope === 'default') {
        return {
          ...curr,
          defaultOptions: curr.defaultOptions.filter(o => !idSet.has(o.id)),
        }
      }
      if (!input.projectId) {
        throw new FolioError('project_required', '项目数据操作需要指定 projectId', 400)
      }
      const bucket = curr.projectData[input.projectId] ?? { options: [], templates: [] }
      return {
        ...curr,
        projectData: {
          ...curr.projectData,
          [input.projectId]: {
            ...bucket,
            options: bucket.options.filter(o => !idSet.has(o.id)),
          },
        },
      }
    })
  }

  async function copyOption(input: {
    readonly id: string
    readonly fromScope: MaterialDataScope
    readonly toScope: MaterialDataScope
    readonly projectId: string
  }): Promise<void> {
    const curr = await catalogStore.read()
    const sourceList =
      input.fromScope === 'default'
        ? curr.defaultOptions
        : (curr.projectData[input.projectId]?.options ?? [])
    const found = sourceList.find(o => o.id === input.id)
    if (!found) {
      throw new FolioError('not_found', `未找到物料选项: ${input.id}`, 404)
    }
    return upsertOption({
      scope: input.toScope,
      projectId: input.projectId,
      category: found.category,
      label: found.label,
      value: found.value,
      description: found.description,
    })
  }

  async function upsertTemplate(input: {
    readonly scope: MaterialDataScope
    readonly projectId?: string
    readonly id?: string
    readonly name: string
    readonly title?: string
    readonly material?: string
    readonly craft?: string
    readonly size?: string
    readonly quantity?: string
    readonly note?: string
    readonly showProjectName?: boolean
    readonly sortOrder?: number
  }): Promise<void> {
    const name = input.name.trim()
    if (!name) throw new FolioError('invalid_input', '模板名称不能为空', 400)
    const now = Date.now()

    await catalogStore.update(curr => {
      if (input.scope === 'default') {
        const list = [...curr.defaultTemplates]
        const idx = input.id ? list.findIndex(t => t.id === input.id) : -1
        const item: MaterialTemplateItem =
          idx >= 0
            ? {
                ...list[idx]!,
                name,
                title: (input.title ?? '').trim(),
                material: (input.material ?? '').trim(),
                craft: (input.craft ?? '').trim(),
                size: (input.size ?? '').trim(),
                quantity: (input.quantity ?? '').trim(),
                note: (input.note ?? '').trim(),
                showProjectName: Boolean(input.showProjectName),
                sortOrder: input.sortOrder ?? list[idx]!.sortOrder,
                updatedAt: now,
              }
            : {
                id: newId('tpl'),
                name,
                title: (input.title ?? '').trim(),
                material: (input.material ?? '').trim(),
                craft: (input.craft ?? '').trim(),
                size: (input.size ?? '').trim(),
                quantity: (input.quantity ?? '').trim(),
                note: (input.note ?? '').trim(),
                showProjectName: Boolean(input.showProjectName),
                sortOrder: input.sortOrder ?? list.length + 1,
                createdAt: now,
                updatedAt: now,
              }
        if (idx >= 0) list[idx] = item
        else list.push(item)
        return { ...curr, defaultTemplates: list }
      }

      if (!input.projectId) {
        throw new FolioError('project_required', '项目模板操作需要指定 projectId', 400)
      }
      const bucket = curr.projectData[input.projectId] ?? { options: [], templates: [] }
      const list = [...bucket.templates]
      const idx = input.id ? list.findIndex(t => t.id === input.id) : -1
      const item: MaterialTemplateItem =
        idx >= 0
          ? {
              ...list[idx]!,
              name,
              title: (input.title ?? '').trim(),
              material: (input.material ?? '').trim(),
              craft: (input.craft ?? '').trim(),
              size: (input.size ?? '').trim(),
              quantity: (input.quantity ?? '').trim(),
              note: (input.note ?? '').trim(),
              showProjectName: Boolean(input.showProjectName),
              sortOrder: input.sortOrder ?? list[idx]!.sortOrder,
              updatedAt: now,
            }
          : {
              id: newId('ptpl'),
              name,
              title: (input.title ?? '').trim(),
              material: (input.material ?? '').trim(),
              craft: (input.craft ?? '').trim(),
              size: (input.size ?? '').trim(),
              quantity: (input.quantity ?? '').trim(),
              note: (input.note ?? '').trim(),
              showProjectName: Boolean(input.showProjectName),
              sortOrder: input.sortOrder ?? list.length + 1,
              createdAt: now,
              updatedAt: now,
            }
      if (idx >= 0) list[idx] = item
      else list.push(item)
      return {
        ...curr,
        projectData: {
          ...curr.projectData,
          [input.projectId]: { ...bucket, templates: list },
        },
      }
    })
  }

  async function deleteTemplates(input: {
    readonly scope: MaterialDataScope
    readonly projectId?: string
    readonly ids: readonly string[]
  }): Promise<void> {
    const idSet = new Set(input.ids)
    await catalogStore.update(curr => {
      if (input.scope === 'default') {
        return {
          ...curr,
          defaultTemplates: curr.defaultTemplates.filter(t => !idSet.has(t.id)),
        }
      }
      if (!input.projectId) {
        throw new FolioError('project_required', '项目模板操作需要指定 projectId', 400)
      }
      const bucket = curr.projectData[input.projectId] ?? { options: [], templates: [] }
      return {
        ...curr,
        projectData: {
          ...curr.projectData,
          [input.projectId]: {
            ...bucket,
            templates: bucket.templates.filter(t => !idSet.has(t.id)),
          },
        },
      }
    })
  }

  async function copyTemplate(input: {
    readonly id: string
    readonly fromScope: MaterialDataScope
    readonly toScope: MaterialDataScope
    readonly projectId: string
  }): Promise<void> {
    const curr = await catalogStore.read()
    const sourceList =
      input.fromScope === 'default'
        ? curr.defaultTemplates
        : (curr.projectData[input.projectId]?.templates ?? [])
    const found = sourceList.find(t => t.id === input.id)
    if (!found) {
      throw new FolioError('not_found', `未找到物料模板: ${input.id}`, 404)
    }
    return upsertTemplate({
      scope: input.toScope,
      projectId: input.projectId,
      name: found.name,
      title: found.title,
      material: found.material,
      craft: found.craft,
      size: found.size,
      quantity: found.quantity,
      note: found.note,
      showProjectName: found.showProjectName,
    })
  }

  async function resetDefaults(): Promise<void> {
    const seeded = createDefaultCatalog()
    await catalogStore.update(curr => ({
      ...curr,
      defaultOptions: seeded.defaultOptions,
      defaultTemplates: seeded.defaultTemplates,
    }))
  }


  async function removeProject(projectId: string): Promise<void> {
    await catalogStore.update(curr => {
      const projectData = {...curr.projectData}
      delete projectData[projectId]
      return {...curr, projectData}
    })
  }
  return {getCatalog,upsertOption,deleteOptions,copyOption,upsertTemplate,deleteTemplates,copyTemplate,resetDefaults,removeProject}
}
