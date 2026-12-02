import { z } from 'zod'
import { defineAction, type FolioRuntimeService, type FolioStorageService } from '@folio/base-contract'

const SavedSearchSchema = z.object({
  id: z.string(),
  name: z.string().trim().min(1).max(80),
  projectId: z.string().min(1),
  query: z.string().max(512),
  tag: z.string().nullable(),
  category: z.string().nullable(),
})
const OrganizationStoreSchema = z.object({
  version: z.literal(1),
  fileTags: z.record(z.string(), z.record(z.string(), z.array(z.string()))),
  savedSearches: z.array(SavedSearchSchema),
})
const ProjectUiLocationSchema = z.object({
  version: z.literal(1),
  activeLibraryId: z.string(),
  selectedProjectId: z.string().nullable(),
  overviewShowAll: z.boolean(),
})
const DEFAULT_STORE = { version: 1 as const, fileTags: {}, savedSearches: [] }
const DEFAULT_UI_LOCATION = {
  version: 1 as const,
  activeLibraryId: '',
  selectedProjectId: null,
  overviewShowAll: true,
}

export function registerProjectOrganizationActions(
  runtime: FolioRuntimeService,
  storage: FolioStorageService,
): (() => void)[] {
  const store = storage.forPlugin('workspace-projects-host').jsonStore(
    'organization.json', OrganizationStoreSchema, () => DEFAULT_STORE,
  )
  const uiLocationStore = storage.forPlugin('workspace-projects-host').jsonStore(
    'ui-location.json', ProjectUiLocationSchema, () => DEFAULT_UI_LOCATION,
  )
  return [
    runtime.registerAction(defineAction({
      id: 'projects.uiLocation.get', title: '读取项目库界面位置', tier: 'read',
      input: z.object({}).default({}), run: () => uiLocationStore.read(),
    })),
    runtime.registerAction(defineAction({
      id: 'projects.uiLocation.update', title: '保存项目库界面位置', tier: 'modify',
      input: ProjectUiLocationSchema,
      run: async input => uiLocationStore.write(input),
    })),
    runtime.registerAction(defineAction({
      id: 'projects.organization.get', title: '读取文件标签与智能集合', tier: 'read',
      input: z.object({}).default({}), run: () => store.read(),
    })),
    runtime.registerAction(defineAction({
      id: 'projects.fileTags.update', title: '更新项目文件标签', tier: 'modify',
      input: z.object({ projectId: z.string().min(1), relPath: z.string().min(1), tags: z.array(z.string().trim().min(1).max(40)).max(40) }),
      run: async input => store.update(current => ({
        ...current,
        fileTags: {
          ...current.fileTags,
          [input.projectId]: { ...current.fileTags[input.projectId], [input.relPath]: [...new Set(input.tags)] },
        },
      })),
    })),
    runtime.registerAction(defineAction({
      id: 'projects.savedSearches.update', title: '保存智能集合', tier: 'modify',
      input: z.object({ searches: z.array(SavedSearchSchema) }),
      run: async input => store.update(current => ({ ...current, savedSearches: input.searches })),
    })),
  ]
}
