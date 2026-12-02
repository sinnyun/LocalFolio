export * from './action.js'
export * from './storage.js'
export * from './runtime.js'
export * from './shell.js'
export * from './frame.js'
export * from './manifest.js'
export * from './ui-service.js'
export * from './interactions.js'
export * from './tasks.js'
export type * from './table-editor.js'
export * from './native.js'
export * from './llm.js'
export * from './fs.js'
export * from './eagle.js'
export * from './thumbs.js'
export * from './canvas.js'
export * from './projects.js'
export * from './files.js'
export * from './project-schema.js'
export * from './query.js'
export * from './media-formats.js'
export * from './image-dimensions.js'
export * from './search.js'
export * from './env-check.js'

declare module '@deepseek-ai/cordis' {
  interface Context {
    folioMaterialCatalog: import('./material-forms.js').FolioMaterialCatalogService
    folioMaterialForms: import('./material-forms.js').FolioMaterialFormsService
    folioTableEditor: import('./table-editor.js').FolioTableEditorService
    folioStorage: import('./storage.js').FolioStorageService
    folioRuntime: import('./runtime.js').FolioRuntimeService
    folioTasks: import('./tasks.js').FolioTasksService
    folioNative: import('./native.js').FolioNativeService
    folioLlm?: import('./llm.js').FolioLlmService
    folioFs: import('./fs.js').FolioFsService
    folioEagle: import('./eagle.js').FolioEagleService
    folioEnvCheck: import('./env-check.js').FolioEnvCheckService
    folioThumbs: import('./thumbs.js').FolioThumbsService
    folioShell: import('./shell.js').FolioShellService
    folioFrame: import('./frame.js').FolioFrameService
    folioUi: import('./ui-service.js').FolioUiService
    folioCanvas: import('./canvas.js').FolioCanvasService
    folioProjects: import('./projects.js').FolioProjectsUiService
    folioFiles?: import('./files.js').FolioFilesUiService
    folioProjectsHost?: import('./projects.js').FolioProjectsHostService
    folioInteractions?: import('./interactions.js').FolioInteractionsService
    effect(execute: () => (() => void) | void, label?: string): () => void

    /**
     * Register a service owned by this context's fiber; the returned disposer
     * unregisters it. Mixed onto every context by cordis' reflect service, but
     * cordis' package types do not re-export `reflect.d.ts`, so the overloads
     * are mirrored here (same signatures as `ReflectService.provide`).
     */
    provide<K extends string & keyof this>(name: K, value: this[K]): () => void
    provide(name: string, value?: unknown): () => void

    /** Read a service without declaring an `inject` dependency. */
    get<K extends string & keyof this>(name: K, strict?: boolean): this[K] | undefined
    get(name: string, strict?: boolean): unknown
  }
}

export * from './material-forms.js'
