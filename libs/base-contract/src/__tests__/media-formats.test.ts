import { describe, expect, it } from 'vitest'
import {
  FORMAT_ACCEPTANCE_CONSUMERS,
  MEDIA_CATEGORIES,
  MEDIA_FORMATS,
  extensionsForCategory,
  extensionsForThumbGenerator,
  extensionsWithCapability,
  hasThumbGenerator,
  isAlphaMediaExtension,
  isHeavyDesignExtension,
  isImageProbeExtension,
  isKnownMediaExtension,
  isStreamableMediaExtension,
  isTextPreviewableExtension,
  isThumbEligibleExtension,
  mediaCategoryOf,
  mediaFormatSupportMatrix,
  mediaMimeOf,
  normalizeMediaExtension,
  resolveMediaFormat,
} from '../media-formats.js'

describe('媒体格式注册表 · 不变量', () => {
  it('扩展名不重复且格式合法', () => {
    const seen = new Set<string>()
    for (const format of MEDIA_FORMATS) {
      expect(format.ext).toMatch(/^\.[a-z0-9_]+$/)
      expect(seen.has(format.ext)).toBe(false)
      seen.add(format.ext)
    }
  })

  it('每条都声明了合法分类与 MIME', () => {
    for (const format of MEDIA_FORMATS) {
      expect(MEDIA_CATEGORIES).toContain(format.category)
      expect(format.mime).toContain('/')
    }
  })

  it('heavy 只用于设计类大文件，不扩散到视频', () => {
    const heavy = MEDIA_FORMATS.filter(format => format.heavy === true)
    expect(heavy.map(format => format.ext)).toEqual(['.tif', '.tiff', '.psd', '.psb'])
    for (const format of heavy) {
      expect(['image', 'design']).toContain(format.category)
    }
    expect(MEDIA_FORMATS.filter(format => format.category === 'video' && format.heavy)).toEqual([])
  })

  it('图片/视频/音频/设计格式永远可生成缩略图', () => {
    for (const format of MEDIA_FORMATS) {
      if (['image', 'video', 'audio', 'design'].includes(format.category)) {
        expect(format.thumbEligible, `${format.ext} 不应被忽略`).toBe(true)
      }
    }
  })
})

describe('媒体格式注册表 · 与既有行为对齐', () => {
  it('WIC 可解码的位图集合保持不变', () => {
    expect(extensionsForThumbGenerator('wic')).toEqual([
      '.png',
      '.jpg',
      '.jpeg',
      '.jfif',
      '.webp',
      '.gif',
      '.bmp',
      '.ico',
      '.avif',
      '.tif',
      '.tiff',
      '.heic',
      '.heif',
    ])
  })

  it('ImageMagick 抽层集合保持不变', () => {
    expect(extensionsForThumbGenerator('magick')).toEqual([
      '.tif',
      '.tiff',
      '.psd',
      '.psb',
      '.ai',
      '.eps',
      '.pdf',
    ])
  })

  it('FFmpeg 抽帧集合不再认领 .ts / .mts（源码优先）', () => {
    const ffmpeg = extensionsForThumbGenerator('ffmpeg')
    expect(ffmpeg).toEqual([
      '.mp4',
      '.m4v',
      '.webm',
      '.mov',
      '.mkv',
      '.avi',
      '.wmv',
      '.flv',
      '.mxf',
      '.m2ts',
    ])
    expect(ffmpeg).not.toContain('.ts')
    expect(resolveMediaFormat('.ts')?.category).toBe('code')
  })

  it('透明通道与媒体流集合与迁移前一致', () => {
    expect(MEDIA_FORMATS.filter(format => format.alpha).map(format => format.ext)).toEqual([
      '.png',
      '.webp',
      '.gif',
      '.ico',
      '.svg',
      '.psd',
      '.psb',
    ])
    expect(MEDIA_FORMATS.filter(format => format.streamable).map(format => format.ext)).toEqual([
      '.png',
      '.jpg',
      '.jpeg',
      '.jfif',
      '.webp',
      '.gif',
      '.bmp',
      '.ico',
      '.avif',
      '.svg',
      '.mp4',
      '.m4v',
      '.webm',
      '.mov',
      '.mp3',
      '.wav',
      '.ogg',
      '.flac',
      '.m4a',
      '.aac',
    ])
  })

  it('支持矩阵行与注册表一一对应', () => {
    const rows = mediaFormatSupportMatrix()
    expect(rows).toHaveLength(MEDIA_FORMATS.length)
    for (const row of rows) {
      expect(row.pendingConsumers).toEqual(FORMAT_ACCEPTANCE_CONSUMERS)
    }
  })
})

describe('媒体格式注册表 · 消费者能力', () => {
  it('能力里的扩展名必须都在格式表里', () => {
    for (const capability of ['textPreview', 'imageProbe'] as const) {
      for (const ext of extensionsWithCapability(capability)) {
        expect(resolveMediaFormat(ext), `${capability} 引用了未登记的 ${ext}`).toBeDefined()
      }
    }
  })

  it('文本预览覆盖代码与配置，并包含 `.svg`', () => {
    const list = extensionsWithCapability('textPreview')
    expect(list).toHaveLength(35)
    expect(list).toContain('.svg')
    expect(list).toContain('.jsonc')
    expect(isTextPreviewableExtension('a.svg')).toBe(true)
    expect(isTextPreviewableExtension('a.psd')).toBe(false)
    expect(isTextPreviewableExtension('a.xyz')).toBe(false)
  })

  it('像素探测覆盖常用位图与 PSD，不含视频', () => {
    expect(extensionsWithCapability('imageProbe')).toEqual([
      '.png', '.jpg', '.jpeg', '.jfif', '.webp', '.gif', '.bmp', '.ico', '.avif',
      '.svg', '.tif', '.tiff', '.heic', '.heif', '.psd',
    ])
    expect(isImageProbeExtension('a.mp4')).toBe(false)
  })

  it('缩略图可尝试性由注册表声明推导，不再维护手写扩展名清单', () => {
    // 装了 CorelDRAW 的机器上系统确实能出图；能不能出是运行时事实，
    // 这里只断言「注册表声明了这个格式有生成器」，所以请求值得发出去。
    for (const ext of ['.cdr', '.ai', '.eps', '.blend', '.c4d', '.max', '.indd']) {
      expect(hasThumbGenerator(ext), `${ext} 应声明 Shell 生成器`).toBe(true)
      expect(
        resolveMediaFormat(ext)?.thumb.includes('shell'),
        `${ext} 的生成器应为 shell`,
      ).toBe(true)
    }
    expect(hasThumbGenerator('.png')).toBe(true)
    expect(hasThumbGenerator('a.psd')).toBe(true)
    // 没有生成器的格式连请求都不发：音频、可执行文件、代码、压缩包与表外扩展名。
    expect(hasThumbGenerator('.mp3')).toBe(false)
    expect(hasThumbGenerator('.exe')).toBe(false)
    expect(hasThumbGenerator('.md')).toBe(false)
    expect(hasThumbGenerator('.zip')).toBe(false)
    expect(hasThumbGenerator('a.xyz')).toBe(false)
  })
})

describe('媒体格式注册表 · 查询辅助', () => {
  it('扩展名归一化接受文件名、路径与裸扩展名', () => {
    expect(normalizeMediaExtension('Poster.PNG')).toBe('.png')
    expect(normalizeMediaExtension('.PNG')).toBe('.png')
    expect(normalizeMediaExtension('C:\\art\\hero.jpg')).toBe('.jpg')
    expect(normalizeMediaExtension('/tmp/a.b/c.tar.gz')).toBe('.gz')
    expect(normalizeMediaExtension('noext')).toBe('')
    expect(normalizeMediaExtension('')).toBe('')
    expect(normalizeMediaExtension(undefined)).toBe('')
  })

  it('未知扩展名回退到 other / octet-stream 且仍允许 Try-First', () => {
    expect(resolveMediaFormat('.xyz')).toBeUndefined()
    expect(mediaCategoryOf('.xyz')).toBe('other')
    expect(mediaMimeOf('.xyz')).toBe('application/octet-stream')
    expect(mediaMimeOf('.xyz', 'image/png')).toBe('image/png')
    expect(isKnownMediaExtension('.xyz')).toBe(false)
    expect(isThumbEligibleExtension('.xyz')).toBe(true)
  })

  it('分类与能力查询', () => {
    expect(mediaCategoryOf('hero.psd')).toBe('design')
    expect(isAlphaMediaExtension('.psd')).toBe(true)
    expect(isStreamableMediaExtension('.mp4')).toBe(true)
    expect(isStreamableMediaExtension('.mkv')).toBe(false)
    expect(isHeavyDesignExtension('.psb')).toBe(true)
    expect(isHeavyDesignExtension('.mp4')).toBe(false)
    expect(isThumbEligibleExtension('.md')).toBe(false)
    expect(isThumbEligibleExtension('.png')).toBe(true)
    expect(extensionsForCategory('video')).toContain('.mp4')
  })
})
