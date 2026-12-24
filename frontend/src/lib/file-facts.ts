import { formatNumber } from '@vet/ui'
import type { DesignPrintSpec } from '../types/design-board'

/** What a picked file says of itself, read in the browser before anything is uploaded. */
export interface FileFacts {
  kind: 'png' | 'jpeg' | 'pdf' | 'image' | 'other'
  /** Null for a PDF, and for a file that cannot be read. */
  width: number | null
  height: number | null
  /** Null when the file does not say. */
  dpi: number | null
  /** The format of the file can hold transparent parts; no pixel is looked at. */
  hasAlpha: boolean
}

export interface FileCheck {
  /** `info` concludes nothing: there is no Print Spec to go by, or the Offerings ask for different things. */
  level: 'ok' | 'warn' | 'info'
  text: string
  /** Printed at its size, the file comes out soft. */
  soft?: boolean
}

/** What a file is held to where no Print Spec applies: the shortest side and the density (`file_check.MIN_SIDE`, `MIN_DPI`). */
export const LEAST = { side: 2000, dpi: 300 } as const

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const INCH = 0.0254
/** More parts than a real file has before its picture: a damaged one is not walked for ever. */
const MOST_PARTS = 1000

type Header = Omit<FileFacts, 'kind'>

/** A piece of a file; shorter than asked at its end. */
function piece(file: Blob, at: number, length: number): Promise<DataView> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new DataView(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error ?? new Error('unreadable'))
    reader.readAsArrayBuffer(file.slice(at, at + length))
  })
}

const ascii = (view: DataView, at: number, length: number): string =>
  at + length > view.byteLength ? '' : String.fromCharCode(...Array.from({ length }, (_, index) => view.getUint8(at + index)))

/** The parts of a PNG up to its picture: `IHDR` (size, colour type), `pHYs` (density) and `tRNS` (a transparent colour). */
async function pngHeader(file: Blob): Promise<Header | null> {
  let header: Header | null = null
  let at = PNG.length
  for (let part = 0; part < MOST_PARTS; part += 1) {
    const view = await piece(file, at, 8 + 13)
    if (view.byteLength < 8) break
    const length = view.getUint32(0)
    const type = ascii(view, 4, 4)
    if (type === 'IHDR' && view.byteLength >= 21) header = { width: view.getUint32(8), height: view.getUint32(12), dpi: null, hasAlpha: [4, 6].includes(view.getUint8(17)) }
    else if (type === 'pHYs' && header && view.byteLength >= 17 && view.getUint8(16) === 1) header.dpi = view.getUint32(8) * INCH || null
    else if (type === 'tRNS' && header) header.hasAlpha = true
    else if (type === 'IDAT' || type === 'IEND') break
    at += 12 + length
  }
  return header
}

/** `XResolution` of an EXIF block, in dots an inch. */
function exifDpi(view: DataView): number | null {
  if (ascii(view, 0, 4) !== 'Exif') return null
  const start = 6
  const little = ascii(view, start, 2) === 'II'
  try {
    const directory = start + view.getUint32(start + 4, little)
    let resolution = 0
    let unit = 2
    for (let entry = 0; entry < view.getUint16(directory, little); entry += 1) {
      const at = directory + 2 + entry * 12
      const tag = view.getUint16(at, little)
      if (tag === 0x011a) {
        const value = start + view.getUint32(at + 8, little)
        resolution = view.getUint32(value, little) / view.getUint32(value + 4, little)
      } else if (tag === 0x0128) unit = view.getUint16(at + 8, little)
    }
    return Number.isFinite(resolution) && resolution > 0 && unit !== 1 ? resolution * (unit === 3 ? 2.54 : 1) : null
  } catch {
    // An offset that points out of the block: a damaged EXIF says nothing.
    return null
  }
}

/** The segments of a JPEG up to its size: `JFIF` or EXIF for the density, then the frame. */
async function jpegHeader(file: Blob): Promise<Header | null> {
  let dpi: number | null = null
  let at = 2
  for (let part = 0; part < MOST_PARTS; part += 1) {
    const head = await piece(file, at, 9)
    if (head.byteLength < 4 || head.getUint8(0) !== 0xff) return null
    const marker = head.getUint8(1)
    const length = head.getUint16(2)
    // Every start of frame but the tables that share its range (DHT, JPG, DAC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return head.byteLength < 9 ? null : { width: head.getUint16(7), height: head.getUint16(5), dpi, hasAlpha: false }
    if (dpi === null && (marker === 0xe0 || marker === 0xe1)) {
      const body = await piece(file, at + 4, length - 2)
      if (marker === 0xe1) dpi = exifDpi(body)
      else if (ascii(body, 0, 4) === 'JFIF' && body.byteLength >= 12) {
        const unit = body.getUint8(7)
        dpi = unit ? body.getUint16(8) * (unit === 2 ? 2.54 : 1) || null : null
      }
    }
    at += 2 + length
  }
  return null
}

/** The size of a picture whose header is not read here, as the browser opens it. */
async function openedSize(file: Blob): Promise<{ width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(file)
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return size
  } catch {
    if (typeof Image === 'undefined' || !URL.createObjectURL) return null
    const url = URL.createObjectURL(file)
    return new Promise((resolve) => {
      const image = new Image()
      const end = (size: { width: number; height: number } | null) => {
        URL.revokeObjectURL(url)
        resolve(size)
      }
      image.onload = () => end(image.naturalWidth ? { width: image.naturalWidth, height: image.naturalHeight } : null)
      image.onerror = () => end(null)
      image.src = url
    })
  }
}

/**
 * The size, density and kind of a file. A PNG or a JPEG is told by its first bytes and read from its header: a print file
 * of 50 MB is not decoded for two numbers.
 */
export async function readFileFacts(file: File): Promise<FileFacts> {
  const nothing: Header = { width: null, height: null, dpi: null, hasAlpha: false }
  const start = await piece(file, 0, 8)
  if (ascii(start, 0, 4) === '%PDF') return { kind: 'pdf', ...nothing }
  if (start.byteLength === 8 && PNG.every((byte, index) => start.getUint8(index) === byte)) return { kind: 'png', ...((await pngHeader(file)) ?? nothing) }
  if (start.byteLength >= 2 && start.getUint16(0) === 0xffd8) return { kind: 'jpeg', ...((await jpegHeader(file)) ?? nothing) }
  if (!file.size || !file.type.startsWith('image/')) return { kind: 'other', ...nothing }
  return { kind: 'image', ...nothing, ...(await openedSize(file)) }
}

export const sizeText = (width: number, height: number): string => `${formatNumber(width)}×${formatNumber(height)} px`

/** How far a file may be from the Print Spec and still pass: the tolerances of the preflight that runs in the order. */
const ASPECT_TOLERANCE = 0.01
const DPI_TOLERANCE = 0.5

/** What every one of `specs` asks for in a field; null when one asks nothing, or when they differ: then nothing is concluded. */
function asked<K extends keyof DesignPrintSpec>(specs: readonly DesignPrintSpec[], field: K): NonNullable<DesignPrintSpec[K]> | null {
  const first = specs[0]?.[field]
  return first && specs.every((spec) => spec[field] === first) ? (first as NonNullable<DesignPrintSpec[K]>) : null
}

const ratioOf = (text: string | null): number | null => {
  const [, wide, high] = /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(text ?? '') ?? []
  return wide && high && Number(high) ? Number(wide) / Number(high) : null
}

/** The size to draw at, as every one of `specs` asks for it: "4.500×5.400 px, 300 DPI". Null when they differ, or ask none. */
export function printSize(specs: readonly DesignPrintSpec[]): string | null {
  const [width, height, dpi] = [asked(specs, 'min_width_px'), asked(specs, 'min_height_px'), asked(specs, 'dpi')]
  return width && height ? [sizeText(width, height), dpi ? `${formatNumber(dpi)} DPI` : null].filter(Boolean).join(', ') : null
}
export const LEAST_SIZE = `${sizeText(LEAST.side, LEAST.side)}, ${LEAST.dpi} DPI`

/**
 * What a file is against the Print Specs of its placement, one for each Offering. It only informs: the size a file must
 * have is the smallest allowed, so a larger one passes. Without `specs` it says what the file is; `least`: it is then held
 * to what the server warns the reviewer of (`LEAST`).
 */
export function checkAgainst(facts: FileFacts, specs: readonly DesignPrintSpec[], least = false): FileCheck[] {
  if (facts.kind === 'pdf') return [{ level: 'info', text: 'PDF, không đo cỡ' }]
  const { width, height, dpi } = facts
  if (!width || !height) return [{ level: 'info', text: 'Không đọc được cỡ' }]
  if (least) {
    const [size, density] = [sizeText(width, height), dpi === null ? null : Math.round(dpi)]
    return [
      Math.min(width, height) < LEAST.side ? { level: 'warn', text: `${size}, tối thiểu ${sizeText(LEAST.side, LEAST.side).replace(' px', '')}`, soft: true } : { level: 'ok', text: size },
      density === null
        ? { level: 'info', text: 'File không ghi DPI' }
        : density < LEAST.dpi
          ? { level: 'warn', text: `${density} DPI, cần ${LEAST.dpi}`, soft: true }
          : { level: 'ok', text: `${formatNumber(density)} DPI` },
    ]
  }
  const checks: FileCheck[] = []
  const minWidth = asked(specs, 'min_width_px')
  const minHeight = asked(specs, 'min_height_px')
  const size = sizeText(width, height)
  if (!minWidth && !minHeight) checks.push({ level: 'info', text: size })
  else if ((minWidth && width < minWidth) || (minHeight && height < minHeight)) {
    const smallest = minWidth && minHeight ? sizeText(minWidth, minHeight).replace(' px', '') : minWidth ? `rộng ${formatNumber(minWidth)}` : `cao ${formatNumber(minHeight!)}`
    checks.push({ level: 'warn', text: `${size}, tối thiểu ${smallest}`, soft: true })
  } else checks.push({ level: 'ok', text: size })

  const ratio = asked(specs, 'aspect_ratio')
  const wanted = ratioOf(ratio)
  if (wanted && Math.abs(width / height - wanted) / wanted > ASPECT_TOLERANCE) checks.push({ level: 'warn', text: `Lệch tỷ lệ ${ratio}` })

  const density = asked(specs, 'dpi')
  const shown = dpi === null ? null : formatNumber(Math.round(dpi))
  if (shown === null) checks.push({ level: 'info', text: 'File không ghi DPI' })
  else if (!density) checks.push({ level: 'info', text: `${shown} DPI` })
  else checks.push(Math.abs(dpi! - density) > DPI_TOLERANCE ? { level: 'warn', text: `${shown} DPI, cần ${formatNumber(density)}`, soft: dpi! < density } : { level: 'ok', text: `${shown} DPI` })

  if (asked(specs, 'background') === 'transparent') checks.push(facts.hasAlpha ? { level: 'ok', text: 'Nền trong suốt' } : { level: 'warn', text: 'Không có nền trong suốt' })
  return checks
}
