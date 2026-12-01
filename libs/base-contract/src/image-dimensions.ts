/**
 * Pure buffer-based image dimension parser shared across Host plugins.
 * Works identically on Node `Buffer` and browser `Uint8Array` without any `node:*` imports.
 */
export interface ImageDimensions {
  readonly width: number
  readonly height: number
}

function readAscii(buf: Uint8Array, start: number, end: number): string {
  let out = ''
  for (let i = start; i < end && i < buf.length; i++) {
    out += String.fromCharCode(buf[i])
  }
  return out
}

function viewOf(buf: Uint8Array): DataView {
  return new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
}

function parsePngDimensions(buf: Uint8Array): ImageDimensions | null {
  if (buf.length < 24) return null
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null
  const dv = viewOf(buf)
  const width = dv.getUint32(16, false)
  const height = dv.getUint32(20, false)
  return width > 0 && height > 0 ? { width, height } : null
}

function parseGifDimensions(buf: Uint8Array): ImageDimensions | null {
  if (buf.length < 10) return null
  const sig = readAscii(buf, 0, 6)
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return null
  const dv = viewOf(buf)
  const width = dv.getUint16(6, true)
  const height = dv.getUint16(8, true)
  return width > 0 && height > 0 ? { width, height } : null
}

function parseBmpDimensions(buf: Uint8Array): ImageDimensions | null {
  if (buf.length < 26) return null
  if (buf[0] !== 0x42 || buf[1] !== 0x4d) return null
  const dv = viewOf(buf)
  const width = dv.getInt32(18, true)
  const height = Math.abs(dv.getInt32(22, true))
  return width > 0 && height > 0 ? { width, height } : null
}

function parseWebpDimensions(buf: Uint8Array): ImageDimensions | null {
  if (buf.length < 30) return null
  if (readAscii(buf, 0, 4) !== 'RIFF') return null
  if (readAscii(buf, 8, 12) !== 'WEBP') return null
  const chunk = readAscii(buf, 12, 16)
  const dv = viewOf(buf)
  if (chunk === 'VP8 ' && buf.length >= 30) {
    const width = dv.getUint16(26, true) & 0x3fff
    const height = dv.getUint16(28, true) & 0x3fff
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const bits = dv.getUint32(21, true)
    const width = (bits & 0x3fff) + 1
    const height = ((bits >> 14) & 0x3fff) + 1
    return width > 0 && height > 0 ? { width, height } : null
  }
  if (chunk === 'VP8X' && buf.length >= 30) {
    const width = (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1
    const height = (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1
    return width > 0 && height > 0 ? { width, height } : null
  }
  return null
}

function parseJpegDimensions(buf: Uint8Array): ImageDimensions | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  const dv = viewOf(buf)
  let offset = 2
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1
      continue
    }
    const marker = buf[offset + 1]
    if (marker === 0xff) {
      offset += 1
      continue
    }
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2
      continue
    }
    if (offset + 4 > buf.length) break
    const segLen = dv.getUint16(offset + 2, false)
    if (segLen < 2) break
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    if (isSof && offset + 9 <= buf.length) {
      const height = dv.getUint16(offset + 5, false)
      const width = dv.getUint16(offset + 7, false)
      return width > 0 && height > 0 ? { width, height } : null
    }
    offset += 2 + segLen
  }
  return null
}

function parseSvgDimensions(buf: Uint8Array): ImageDimensions | null {
  const head = new TextDecoder('utf-8', { fatal: false }).decode(buf)
  const svgTag = head.match(/<svg\b([^>]*)>/i)?.[1]
  if (!svgTag) return null
  const wMatch = svgTag.match(/\bwidth\s*=\s*["']\s*([0-9]+(?:\.[0-9]+)?)(?:px)?\s*["']/i)
  const hMatch = svgTag.match(/\bheight\s*=\s*["']\s*([0-9]+(?:\.[0-9]+)?)(?:px)?\s*["']/i)
  if (wMatch && hMatch) {
    const width = Math.round(Number(wMatch[1]))
    const height = Math.round(Number(hMatch[1]))
    if (width > 0 && height > 0) return { width, height }
  }
  const vbMatch = svgTag.match(
    /\bviewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+([0-9]+(?:\.[0-9]+)?)\s+([0-9]+(?:\.[0-9]+)?)\s*["']/i,
  )
  if (vbMatch) {
    const width = Math.round(Number(vbMatch[1]))
    const height = Math.round(Number(vbMatch[2]))
    if (width > 0 && height > 0) return { width, height }
  }
  return null
}

export function parseImageDimensionsFromBuffer(
  buf: Uint8Array,
  ext: string,
): ImageDimensions | null {
  const lower = ext.toLowerCase()
  if (lower === '.png') return parsePngDimensions(buf)
  if (lower === '.jpg' || lower === '.jpeg' || lower === '.jfif') return parseJpegDimensions(buf)
  if (lower === '.gif') return parseGifDimensions(buf)
  if (lower === '.webp') return parseWebpDimensions(buf)
  if (lower === '.bmp') return parseBmpDimensions(buf)
  if (lower === '.svg') return parseSvgDimensions(buf)
  return null
}
