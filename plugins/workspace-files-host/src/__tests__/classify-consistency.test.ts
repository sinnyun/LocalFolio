import { describe, expect, it } from 'vitest'
import {
  isImageProbeExtension,
  isStreamableMediaExtension,
  isTextPreviewableExtension,
  isWindowsThumbExtension,
  mediaCategoryOf,
  mediaMimeOf,
} from '@folio/base-contract'
import { classifyFile as classifyFsFile, isTextPreviewable as isFsText } from '../../../base-fs-host/src/classify.js'
import {
  classifyFile as classifyBrowseFile,
  isStreamableMediaExt as isBrowseStreamable,
  isTextPreviewable as isBrowseText,
} from '../classify.js'
import { classifyProjectFile } from '../../../workspace-projects-host/src/classify.js'

/**
 * 反漂移守卫：同一份扩展名知识曾经有三份副本（文件系统 / 文件浏览器 / 项目库），
 * 加一个格式要改三处。现在它们都必须服从 `@folio/base-contract` 的注册表，
 * 这个测试就是「不许再长出第四份」的钉子。
 */
const SAMPLE = [
  'a.png',
  'a.jpg',
  'hero.webp',
  'anim.gif',
  'vec.svg',
  'shot.tif',
  'camera.dng',
  'poster.psd',
  'logo.ai',
  'reel.mp4',
  'clip.mkv',
  'podcast.mp3',
  'track.flac',
  'doc.pdf',
  'sheet.xlsx',
  'notes.md',
  'app.ts',
  'config.json',
  'page.html',
  'pack.zip',
  'bundle.zpaq',
  'archive.bz2',
  'archive.xz',
  'tool.exe',
  'shortcut.lnk',
  'mystery.xyz',
]

const extOf = (name: string): string => name.slice(name.lastIndexOf('.')).toLowerCase()

describe('扩展名知识单一来源 · 三个消费者与注册表一致', () => {
  it('分类一致（文件浏览器把 design 降级为 psd→image、其余→other）', () => {
    for (const name of SAMPLE) {
      const registryCategory = mediaCategoryOf(name)
      const fsCategory = classifyFsFile(name, false, { includeDesignCategory: true }).category
      expect(fsCategory, `${name} 的文件系统分类`).toBe(registryCategory)

      const browse = classifyBrowseFile(name, false)
      const expectedBrowse =
        registryCategory === 'design'
          ? extOf(name) === '.psd'
            ? 'image'
            : 'other'
          : registryCategory
      expect(browse.category, `${name} 的文件浏览器分类`).toBe(expectedBrowse)

      const projects = classifyProjectFile(name)
      expect(projects.category, `${name} 的项目库分类`).toBe(registryCategory)
    }
  })

  it('MIME 一致', () => {
    for (const name of SAMPLE) {
      const expected = mediaMimeOf(name)
      expect(classifyFsFile(name, false).mime, `${name} 的文件系统 MIME`).toBe(expected)
      expect(classifyBrowseFile(name, false).mime, `${name} 的文件浏览器 MIME`).toBe(expected)
      expect(classifyProjectFile(name).mime, `${name} 的项目库 MIME`).toBe(expected)
    }
  })

  it('文本预览、媒体流、缩略图能力一致', () => {
    for (const name of SAMPLE) {
      const ext = extOf(name)
      const registryText = isTextPreviewableExtension(ext)
      expect(isFsText(ext), `${ext} 的文本预览（文件系统）`).toBe(registryText)
      expect(isBrowseText(ext), `${ext} 的文本预览（文件浏览器）`).toBe(registryText)

      const registryStream = isStreamableMediaExtension(ext)
      expect(isBrowseStreamable(ext), `${ext} 的媒体流`).toBe(registryStream)

      expect(classifyFsFile(name, false).isStreamableMedia, `${ext} 的文件系统流标记`).toBe(
        registryStream,
      )
      expect(classifyFsFile(name, false).isImage, `${ext} 的像素探测能力`).toBe(
        isImageProbeExtension(ext),
      )
      expect(classifyBrowseFile(name, false).thumbSupported, `${ext} 的 Windows 缩略图能力`).toBe(
        isWindowsThumbExtension(ext),
      )
    }
  })

  it('目录分类不受注册表影响', () => {
    expect(classifyFsFile('folder', true).category).toBe('folder')
    expect(classifyBrowseFile('folder', true).category).toBe('folder')
    expect(classifyBrowseFile('folder', true).thumbSupported).toBe(true)
  })

  it('`.ts` 的歧义在三个消费者里都是源码', () => {
    expect(mediaCategoryOf('a.ts')).toBe('code')
    expect(classifyFsFile('a.ts', false).category).toBe('code')
    expect(classifyBrowseFile('a.ts', false).category).toBe('code')
    expect(classifyProjectFile('a.ts').category).toBe('code')
  })
})
