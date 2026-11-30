/**
 * 媒体格式单一注册表。
 *
 * 背景：同一份「扩展名知识」此前散落在三处——项目库扫描（classify）、缩略图引擎
 * （providers 的四份扩展名数组 + blacklist 的忽略/重型名单）、文件浏览器预览。
 * 加一个扩展名要改三个地方，漏一处就出现「能导入但没缩略图」这类半支持。
 *
 * 规矩（与 Serpent 的格式支持判定表同一条纪律）：
 *   把一个扩展名写进这里，只代表「某个入口看见它了」。
 *   要说某个格式「支持」，必须逐个消费者验收：扫描、缩略图、媒体流、预览、过滤。
 *   四列证据（需求条目 / 实现位置 file:line / 自动化测试 test:line / 人工平台证据）
 *   缺一列就只能写「部分支持」。判定表见 plugins/base-thumbs-host/docs/DETAIL.md。
 *
 * 本文件只放数据与纯函数，不建模块级 Set/Map（避免客户端 bundle 因副作用无法 tree-shake）。
 */

export const MEDIA_CATEGORIES = [
  'image',
  'video',
  'audio',
  'document',
  'design',
  'code',
  'archive',
  'other',
] as const

export type MediaCategory = (typeof MEDIA_CATEGORIES)[number]

export type MediaKind =
  | 'raster'
  | 'vector'
  | 'raw'
  | 'video'
  | 'audio'
  | 'model'
  | 'dcc'
  | 'document'
  | 'text'
  | 'code'
  | 'archive'
  | 'binary'
  | 'temp'
  | 'other'

/**
 * 缩略图专项生成器。`[]` 表示没有专项生成器，只能走 Windows Shell / WIC 的
 * 通用 Try-First 尝试；`thumbEligible: false` 表示连尝试都不做（L0 忽略名单）。
 */
export type ThumbGenerator = 'wic' | 'svg' | 'psd-embedded' | 'magick' | 'ffmpeg' | 'shell'

/** 必须逐个验收的消费者。新增格式时按这个顺序走。 */
export type FormatConsumer = 'scan' | 'thumbnail' | 'stream' | 'preview' | 'filter'

export const FORMAT_ACCEPTANCE_CONSUMERS: readonly FormatConsumer[] = [
  'scan',
  'thumbnail',
  'stream',
  'preview',
  'filter',
]

export interface MediaFormat {
  /** 小写、带前导点，例如 `.png`。 */
  readonly ext: string
  readonly mime: string
  readonly category: MediaCategory
  readonly kind: MediaKind
  /** 有证据的专项缩略图生成器（按优先级），不含通用 Shell 兜底。 */
  readonly thumb: readonly ThumbGenerator[]
  /** 是否允许进入缩略图流程（false = L0 忽略，只入库不生成缩略图）。 */
  readonly thumbEligible: boolean
  /** 需要保留透明通道（缩略图不能铺深色底）。 */
  readonly alpha?: boolean
  /** 能通过 Range 请求做媒体流播放。 */
  readonly streamable?: boolean
  /** 大文件可能拖垮 WIC/Shell，超过阈值时直接交给 L2 专项生成器。 */
  readonly heavy?: boolean
}

type FormatFlags = Partial<Pick<MediaFormat, 'alpha' | 'streamable' | 'heavy' | 'thumbEligible'>>

function fmt(
  ext: string,
  mime: string,
  category: MediaCategory,
  kind: MediaKind,
  thumb: readonly ThumbGenerator[] = [],
  flags: FormatFlags = {},
): MediaFormat {
  return {
    ext,
    mime,
    category,
    kind,
    thumb,
    thumbEligible: flags.thumbEligible ?? true,
    ...(flags.alpha === undefined ? {} : { alpha: flags.alpha }),
    ...(flags.streamable === undefined ? {} : { streamable: flags.streamable }),
    ...(flags.heavy === undefined ? {} : { heavy: flags.heavy }),
  }
}

const NOT_THUMB = { thumbEligible: false } as const
const STREAM = { streamable: true } as const
const ALPHA = { alpha: true } as const

/**
 * 权威表。顺序即同类格式的展示顺序，新增条目追加到所属分组末尾。
 *
 * `.ts` / `.mts` 的歧义（TypeScript 源码 vs MPEG-TS 视频）在此明确：源码优先，
 * 归为 `code` 且不做缩略图；视频侧的 FFmpeg 抽帧不认领这两个扩展名。
 */
export const MEDIA_FORMATS: readonly MediaFormat[] = [
  // ── 位图 ─────────────────────────────────────────────
  fmt('.png', 'image/png', 'image', 'raster', ['wic'], { ...STREAM, ...ALPHA }),
  fmt('.jpg', 'image/jpeg', 'image', 'raster', ['wic'], STREAM),
  fmt('.jpeg', 'image/jpeg', 'image', 'raster', ['wic'], STREAM),
  fmt('.jfif', 'image/jpeg', 'image', 'raster', ['wic'], STREAM),
  fmt('.webp', 'image/webp', 'image', 'raster', ['wic'], { ...STREAM, ...ALPHA }),
  fmt('.gif', 'image/gif', 'image', 'raster', ['wic'], { ...STREAM, ...ALPHA }),
  fmt('.bmp', 'image/bmp', 'image', 'raster', ['wic'], STREAM),
  fmt('.ico', 'image/x-icon', 'image', 'raster', ['wic'], { ...STREAM, ...ALPHA }),
  fmt('.avif', 'image/avif', 'image', 'raster', ['wic'], STREAM),
  fmt('.tif', 'image/tiff', 'image', 'raster', ['wic', 'magick'], { heavy: true }),
  fmt('.tiff', 'image/tiff', 'image', 'raster', ['wic', 'magick'], { heavy: true }),
  fmt('.heic', 'image/heic', 'image', 'raster', ['wic']),
  fmt('.heif', 'image/heif', 'image', 'raster', ['wic']),

  // ── 矢量 / 相机 RAW ──────────────────────────────────
  fmt('.svg', 'image/svg+xml', 'image', 'vector', ['svg'], { ...STREAM, ...ALPHA }),
  fmt('.raw', 'image/x-raw', 'image', 'raw', ['shell']),
  fmt('.dng', 'image/x-adobe-dng', 'image', 'raw', ['shell']),

  // ── 设计 / DCC 工程 ──────────────────────────────────
  fmt('.psd', 'image/vnd.adobe.photoshop', 'design', 'dcc', ['psd-embedded', 'shell', 'magick'], { ...ALPHA, heavy: true }),
  fmt('.psb', 'image/vnd.adobe.photoshop', 'design', 'dcc', ['psd-embedded', 'shell', 'magick'], { ...ALPHA, heavy: true }),
  fmt('.ai', 'application/illustrator', 'design', 'vector', ['shell', 'magick']),
  fmt('.eps', 'application/postscript', 'design', 'vector', ['shell', 'magick']),
  fmt('.cdr', 'application/cdr', 'design', 'vector', ['shell']),
  fmt('.fig', 'application/octet-stream', 'design', 'dcc', ['shell']),
  fmt('.sketch', 'application/octet-stream', 'design', 'dcc', ['shell']),
  fmt('.xd', 'application/octet-stream', 'design', 'dcc', ['shell']),
  fmt('.indd', 'application/x-indesign', 'design', 'dcc', ['shell']),
  fmt('.prproj', 'application/octet-stream', 'design', 'dcc', ['shell']),
  fmt('.aep', 'application/octet-stream', 'design', 'dcc', ['shell']),
  fmt('.blend', 'application/x-blender', 'design', 'dcc', ['shell']),
  fmt('.c4d', 'application/octet-stream', 'design', 'dcc', ['shell']),
  fmt('.max', 'application/octet-stream', 'design', 'dcc', ['shell']),
  fmt('.vectorcraft', 'application/json', 'design', 'dcc', ['shell']),

  // ── 3D 模型 ─────────────────────────────────────────
  fmt('.fbx', 'application/octet-stream', 'design', 'model', ['shell']),
  fmt('.obj', 'text/plain', 'design', 'model', ['shell']),
  fmt('.glb', 'model/gltf-binary', 'design', 'model', ['shell']),
  fmt('.gltf', 'model/gltf+json', 'design', 'model', ['shell']),
  fmt('.stl', 'model/stl', 'design', 'model', ['shell']),

  // ── 视频 ─────────────────────────────────────────────
  fmt('.mp4', 'video/mp4', 'video', 'video', ['shell', 'ffmpeg'], STREAM),
  fmt('.m4v', 'video/mp4', 'video', 'video', ['shell', 'ffmpeg'], STREAM),
  fmt('.webm', 'video/webm', 'video', 'video', ['shell', 'ffmpeg'], STREAM),
  fmt('.mov', 'video/quicktime', 'video', 'video', ['shell', 'ffmpeg'], STREAM),
  fmt('.mkv', 'video/x-matroska', 'video', 'video', ['shell', 'ffmpeg']),
  fmt('.avi', 'video/x-msvideo', 'video', 'video', ['shell', 'ffmpeg']),
  fmt('.wmv', 'video/x-ms-wmv', 'video', 'video', ['shell', 'ffmpeg']),
  fmt('.flv', 'video/x-flv', 'video', 'video', ['shell', 'ffmpeg']),
  fmt('.mxf', 'application/mxf', 'video', 'video', ['shell', 'ffmpeg']),
  fmt('.m2ts', 'video/mp2t', 'video', 'video', ['shell', 'ffmpeg']),

  // ── 音频 ─────────────────────────────────────────────
  fmt('.mp3', 'audio/mpeg', 'audio', 'audio', [], STREAM),
  fmt('.wav', 'audio/wav', 'audio', 'audio', [], STREAM),
  fmt('.ogg', 'audio/ogg', 'audio', 'audio', [], STREAM),
  fmt('.flac', 'audio/flac', 'audio', 'audio', [], STREAM),
  fmt('.m4a', 'audio/mp4', 'audio', 'audio', [], STREAM),
  fmt('.aac', 'audio/aac', 'audio', 'audio', [], STREAM),
  fmt('.wma', 'audio/x-ms-wma', 'audio', 'audio', []),

  // ── 文档（可预览的办公格式走 Shell，纯文本不生成缩略图）──
  fmt('.pdf', 'application/pdf', 'document', 'document', ['shell', 'magick']),
  fmt('.doc', 'application/msword', 'document', 'document', ['shell']),
  fmt('.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'document', 'document', ['shell']),
  fmt('.xls', 'application/vnd.ms-excel', 'document', 'document', ['shell']),
  fmt('.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'document', 'document', ['shell']),
  fmt('.ppt', 'application/vnd.ms-powerpoint', 'document', 'document', ['shell']),
  fmt('.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'document', 'document', ['shell']),
  fmt('.rtf', 'application/rtf', 'document', 'text', [], NOT_THUMB),
  fmt('.txt', 'text/plain', 'document', 'text', [], NOT_THUMB),
  fmt('.md', 'text/markdown', 'document', 'text', [], NOT_THUMB),
  fmt('.mdx', 'text/markdown', 'document', 'text', [], NOT_THUMB),
  fmt('.csv', 'text/csv', 'document', 'text', [], NOT_THUMB),
  fmt('.tsv', 'text/tab-separated-values', 'document', 'text', [], NOT_THUMB),
  fmt('.log', 'text/plain', 'document', 'text', [], NOT_THUMB),

  // ── 代码 / 配置 ──────────────────────────────────────
  fmt('.ts', 'text/typescript', 'code', 'code', [], NOT_THUMB),
  fmt('.tsx', 'text/tsx', 'code', 'code', [], NOT_THUMB),
  fmt('.mts', 'text/typescript', 'code', 'code', [], NOT_THUMB),
  fmt('.cts', 'text/typescript', 'code', 'code', [], NOT_THUMB),
  fmt('.js', 'text/javascript', 'code', 'code', [], NOT_THUMB),
  fmt('.jsx', 'text/jsx', 'code', 'code', [], NOT_THUMB),
  fmt('.mjs', 'text/javascript', 'code', 'code', [], NOT_THUMB),
  fmt('.cjs', 'text/javascript', 'code', 'code', [], NOT_THUMB),
  fmt('.json', 'application/json', 'code', 'code', [], NOT_THUMB),
  fmt('.jsonc', 'application/json', 'code', 'code', [], NOT_THUMB),
  fmt('.json5', 'application/json', 'code', 'code', [], NOT_THUMB),
  fmt('.yaml', 'application/yaml', 'code', 'code', [], NOT_THUMB),
  fmt('.yml', 'application/yaml', 'code', 'code', [], NOT_THUMB),
  fmt('.toml', 'application/toml', 'code', 'code', [], NOT_THUMB),
  fmt('.xml', 'application/xml', 'code', 'code', [], NOT_THUMB),
  fmt('.html', 'text/html', 'code', 'code', [], NOT_THUMB),
  fmt('.htm', 'text/html', 'code', 'code', [], NOT_THUMB),
  fmt('.xhtml', 'application/xhtml+xml', 'code', 'code', [], NOT_THUMB),
  fmt('.css', 'text/css', 'code', 'code', [], NOT_THUMB),
  fmt('.scss', 'text/x-scss', 'code', 'code', [], NOT_THUMB),
  fmt('.sass', 'text/x-sass', 'code', 'code', [], NOT_THUMB),
  fmt('.less', 'text/x-less', 'code', 'code', [], NOT_THUMB),
  fmt('.map', 'application/json', 'code', 'code', [], NOT_THUMB),
  fmt('.lock', 'text/plain', 'code', 'code', [], NOT_THUMB),
  fmt('.py', 'text/x-python', 'code', 'code', [], NOT_THUMB),
  fmt('.pyc', 'application/octet-stream', 'code', 'binary', [], NOT_THUMB),
  fmt('.pyo', 'application/octet-stream', 'code', 'binary', [], NOT_THUMB),
  fmt('.rs', 'text/x-rust', 'code', 'code', [], NOT_THUMB),
  fmt('.go', 'text/x-go', 'code', 'code', [], NOT_THUMB),
  fmt('.java', 'text/x-java', 'code', 'code', [], NOT_THUMB),
  fmt('.class', 'application/java-vm', 'code', 'binary', [], NOT_THUMB),
  fmt('.c', 'text/x-c', 'code', 'code', [], NOT_THUMB),
  fmt('.h', 'text/x-c', 'code', 'code', [], NOT_THUMB),
  fmt('.cpp', 'text/x-c++', 'code', 'code', [], NOT_THUMB),
  fmt('.hpp', 'text/x-c++', 'code', 'code', [], NOT_THUMB),
  fmt('.cc', 'text/x-c++', 'code', 'code', [], NOT_THUMB),
  fmt('.cs', 'text/x-csharp', 'code', 'code', [], NOT_THUMB),
  fmt('.php', 'application/x-httpd-php', 'code', 'code', [], NOT_THUMB),
  fmt('.rb', 'text/x-ruby', 'code', 'code', [], NOT_THUMB),
  fmt('.lua', 'text/x-lua', 'code', 'code', [], NOT_THUMB),
  fmt('.sql', 'application/sql', 'code', 'code', [], NOT_THUMB),

  // ── 归档 ─────────────────────────────────────────────
  fmt('.zip', 'application/zip', 'archive', 'archive', [], NOT_THUMB),
  fmt('.rar', 'application/vnd.rar', 'archive', 'archive', [], NOT_THUMB),
  fmt('.7z', 'application/x-7z-compressed', 'archive', 'archive', [], NOT_THUMB),
  fmt('.tar', 'application/x-tar', 'archive', 'archive', [], NOT_THUMB),
  fmt('.gz', 'application/gzip', 'archive', 'archive', [], NOT_THUMB),
  fmt('.zpaq', 'application/octet-stream', 'archive', 'archive', [], NOT_THUMB),
  fmt('.bz2', 'application/x-bzip2', 'archive', 'archive', [], NOT_THUMB),
  fmt('.xz', 'application/x-xz', 'archive', 'archive', [], NOT_THUMB),

  // ── 系统杂项：入库可见但不生成缩略图 ──────────────────
  fmt('.exe', 'application/vnd.microsoft.portable-executable', 'other', 'binary', [], NOT_THUMB),
  fmt('.dll', 'application/vnd.microsoft.portable-executable', 'other', 'binary', [], NOT_THUMB),
  fmt('.sys', 'application/octet-stream', 'other', 'binary', [], NOT_THUMB),
  fmt('.drv', 'application/octet-stream', 'other', 'binary', [], NOT_THUMB),
  fmt('.ocx', 'application/octet-stream', 'other', 'binary', [], NOT_THUMB),
  fmt('.com', 'application/x-msdownload', 'other', 'binary', [], NOT_THUMB),
  fmt('.msi', 'application/x-msi', 'other', 'binary', [], NOT_THUMB),
  fmt('.msu', 'application/octet-stream', 'other', 'binary', [], NOT_THUMB),
  fmt('.bat', 'application/bat', 'other', 'code', [], NOT_THUMB),
  fmt('.cmd', 'application/bat', 'other', 'code', [], NOT_THUMB),
  fmt('.ps1', 'text/x-powershell', 'other', 'code', [], NOT_THUMB),
  fmt('.psm1', 'text/x-powershell', 'other', 'code', [], NOT_THUMB),
  fmt('.psd1', 'text/x-powershell', 'other', 'code', [], NOT_THUMB),
  fmt('.vbs', 'text/vbscript', 'other', 'code', [], NOT_THUMB),
  fmt('.wsf', 'text/xml', 'other', 'code', [], NOT_THUMB),
  fmt('.sh', 'application/x-sh', 'other', 'code', [], NOT_THUMB),
  fmt('.bash', 'application/x-sh', 'other', 'code', [], NOT_THUMB),
  fmt('.zsh', 'application/x-sh', 'other', 'code', [], NOT_THUMB),
  fmt('.ini', 'text/plain', 'other', 'text', [], NOT_THUMB),
  fmt('.cfg', 'text/plain', 'other', 'text', [], NOT_THUMB),
  fmt('.conf', 'text/plain', 'other', 'text', [], NOT_THUMB),
  fmt('.env', 'text/plain', 'other', 'text', [], NOT_THUMB),
  fmt('.properties', 'text/plain', 'other', 'text', [], NOT_THUMB),
  fmt('.tmp', 'application/octet-stream', 'other', 'temp', [], NOT_THUMB),
  fmt('.temp', 'application/octet-stream', 'other', 'temp', [], NOT_THUMB),
  fmt('.bak', 'application/octet-stream', 'other', 'temp', [], NOT_THUMB),
  fmt('.swp', 'application/octet-stream', 'other', 'temp', [], NOT_THUMB),
  fmt('.swo', 'application/octet-stream', 'other', 'temp', [], NOT_THUMB),
  fmt('.part', 'application/octet-stream', 'other', 'temp', [], NOT_THUMB),
  fmt('.crdownload', 'application/octet-stream', 'other', 'temp', [], NOT_THUMB),
  fmt('.lnk', 'application/x-ms-shortcut', 'other', 'binary', [], NOT_THUMB),
  fmt('.url', 'application/internet-shortcut', 'other', 'text', [], NOT_THUMB),
  fmt('.desktop', 'application/x-desktop', 'other', 'text', [], NOT_THUMB),
  fmt('.db', 'application/vnd.sqlite3', 'other', 'binary', [], NOT_THUMB),
  fmt('.sqlite', 'application/vnd.sqlite3', 'other', 'binary', [], NOT_THUMB),
  fmt('.sqlite3', 'application/vnd.sqlite3', 'other', 'binary', [], NOT_THUMB),
  fmt('.wal', 'application/octet-stream', 'other', 'binary', [], NOT_THUMB),
  fmt('.shm', 'application/octet-stream', 'other', 'binary', [], NOT_THUMB),
  fmt('.gitignore', 'text/plain', 'other', 'text', [], NOT_THUMB),
  fmt('.gitattributes', 'text/plain', 'other', 'text', [], NOT_THUMB),
  fmt('.editorconfig', 'text/plain', 'other', 'text', [], NOT_THUMB),
  fmt('.npmrc', 'text/plain', 'other', 'text', [], NOT_THUMB),
  fmt('.nvmrc', 'text/plain', 'other', 'text', [], NOT_THUMB),
  fmt('.ds_store', 'application/octet-stream', 'other', 'binary', [], NOT_THUMB),
]

const FALLBACK_MIME = 'application/octet-stream'

/**
 * 消费者能力表。与上面的格式表同处一个文件：拆成两个文件才是知识分裂。
 * 这些是「某个入口确实能对这类内容做事」的清单，顺序无关。
 *
 * `windowsThumb` 曾经也在这里，但它描述的是「这台机器上有没有处理器」而不是
 * 「这个格式是什么」——那是运行时事实，改由 `ctx.folioNative.probeThumbProvider`
 * 向系统询问并按扩展名缓存结论。这里只保留由文件内容/格式本身决定的能力。
 */
export type FormatCapability = 'textPreview' | 'imageProbe'

const CAPABILITY_EXTENSIONS: Readonly<Record<FormatCapability, readonly string[]>> = {
  /** 能按文本预览（含 `.svg`：矢量源码本身是文本）。 */
  textPreview: [
    '.txt', '.md', '.mdx', '.csv', '.log',
    '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
    '.json', '.jsonc', '.yaml', '.yml', '.toml', '.xml',
    '.html', '.htm', '.css', '.scss',
    '.py', '.rs', '.go', '.java', '.c', '.cpp', '.h', '.cs',
    '.sh', '.ps1', '.sql', '.ini', '.env',
    '.svg',
  ],
  /** 能读文件头解析像素尺寸（`sniffImageMime` / `parseImageDimensionsFromBuffer` 的目标格式）。 */
  imageProbe: [
    '.png', '.jpg', '.jpeg', '.jfif', '.webp', '.gif', '.bmp', '.ico', '.avif',
    '.svg', '.tif', '.tiff', '.heic', '.heif', '.psd',
  ],
}

const capabilitySets = new Map<FormatCapability, ReadonlySet<string>>()

function capabilitySet(capability: FormatCapability): ReadonlySet<string> {
  const cached = capabilitySets.get(capability)
  if (cached) return cached
  const next = new Set(CAPABILITY_EXTENSIONS[capability])
  capabilitySets.set(capability, next)
  return next
}

export function hasFormatCapability(
  input: string | null | undefined,
  capability: FormatCapability,
): boolean {
  const ext = normalizeMediaExtension(input)
  return ext ? capabilitySet(capability).has(ext) : false
}

export function isTextPreviewableExtension(input: string | null | undefined): boolean {
  return hasFormatCapability(input, 'textPreview')
}

export function isImageProbeExtension(input: string | null | undefined): boolean {
  return hasFormatCapability(input, 'imageProbe')
}

/** 某个能力覆盖的扩展名（供文档与一致性测试使用）。 */
export function extensionsWithCapability(capability: FormatCapability): readonly string[] {
  return CAPABILITY_EXTENSIONS[capability]
}

/** 归一化扩展名：接受文件名、路径或裸扩展名，始终返回 `.ext` 形式的小写字符串。 */
export function normalizeMediaExtension(input: string | null | undefined): string {
  const trimmed = (input ?? '').trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('.') && !trimmed.includes('/') && !trimmed.includes('\\')) {
    return trimmed.toLowerCase()
  }
  const lastDot = trimmed.lastIndexOf('.')
  const lastSep = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (lastDot <= lastSep || lastDot === trimmed.length - 1) return ''
  return trimmed.slice(lastDot).toLowerCase()
}

let registryCache: Map<string, MediaFormat> | null = null

function registryMap(): Map<string, MediaFormat> {
  if (!registryCache) {
    registryCache = new Map(MEDIA_FORMATS.map(format => [format.ext, format]))
  }
  return registryCache
}

export function resolveMediaFormat(input: string | null | undefined): MediaFormat | undefined {
  const ext = normalizeMediaExtension(input)
  return ext ? registryMap().get(ext) : undefined
}

export function mediaMimeOf(input: string | null | undefined, fallback = FALLBACK_MIME): string {
  return resolveMediaFormat(input)?.mime ?? fallback
}

export function mediaCategoryOf(input: string | null | undefined): MediaCategory {
  return resolveMediaFormat(input)?.category ?? 'other'
}

/** 允许进入缩略图流程的扩展名（Try-First 或专项生成器）。 */
export function isThumbEligibleExtension(input: string | null | undefined): boolean {
  const format = resolveMediaFormat(input)
  return format ? format.thumbEligible : true
}

/**
 * 该格式是否声明了任意缩略图生成器（专项或 Shell 兜底）。
 *
 * 这是「值不值得发起一次缩略图请求」的唯一判据：声明了就交给运行时去试，
 * 没声明（音频、代码、压缩包、表外扩展名）连请求都不发。
 * 能不能真出图是运行时事实，由 `probeThumbProvider` 与生成结果决定，
 * 不在编译期用第二份清单替系统下结论。
 */
export function hasThumbGenerator(input: string | null | undefined): boolean {
  return (resolveMediaFormat(input)?.thumb.length ?? 0) > 0
}

export function isStreamableMediaExtension(input: string | null | undefined): boolean {
  return resolveMediaFormat(input)?.streamable === true
}

export function isAlphaMediaExtension(input: string | null | undefined): boolean {
  return resolveMediaFormat(input)?.alpha === true
}

export function isHeavyDesignExtension(input: string | null | undefined): boolean {
  return resolveMediaFormat(input)?.heavy === true
}

export function extensionsForThumbGenerator(generator: ThumbGenerator): readonly string[] {
  return MEDIA_FORMATS.filter(format => format.thumb.includes(generator)).map(format => format.ext)
}

export function extensionsForCategory(category: MediaCategory): readonly string[] {
  return MEDIA_FORMATS.filter(format => format.category === category).map(format => format.ext)
}

/** 注册表里没有条目的扩展名 = 未知格式，扫描时归入 `other`。 */
export function isKnownMediaExtension(input: string | null | undefined): boolean {
  return resolveMediaFormat(input) !== undefined
}

export interface MediaFormatSupportRow {
  readonly ext: string
  readonly mime: string
  readonly category: MediaCategory
  readonly kind: MediaKind
  readonly thumb: readonly ThumbGenerator[]
  readonly thumbEligible: boolean
  readonly streamable: boolean
  readonly alpha: boolean
  readonly heavy: boolean
  readonly textPreview: boolean
  readonly imageProbe: boolean
  /** 注册表是否声明了缩略图生成器；具体能否出图由运行时探测决定。 */
  readonly hasThumbGenerator: boolean
  /** 仍需逐个验收的消费者；本表只声明能力，不代表已经验收。 */
  readonly pendingConsumers: readonly FormatConsumer[]
}

/**
 * 供文档与测试使用的能力快照。刻意不给出「已支持」布尔值：
 * 能力可以声明，验收必须留证据。
 */
export function mediaFormatSupportMatrix(): readonly MediaFormatSupportRow[] {
  return MEDIA_FORMATS.map(format => ({
    ext: format.ext,
    mime: format.mime,
    category: format.category,
    kind: format.kind,
    thumb: format.thumb,
    thumbEligible: format.thumbEligible,
    streamable: format.streamable === true,
    alpha: format.alpha === true,
    heavy: format.heavy === true,
    textPreview: isTextPreviewableExtension(format.ext),
    imageProbe: isImageProbeExtension(format.ext),
    hasThumbGenerator: hasThumbGenerator(format.ext),
    pendingConsumers: FORMAT_ACCEPTANCE_CONSUMERS,
  }))
}
