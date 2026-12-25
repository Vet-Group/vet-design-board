// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DesignPrintSpec } from '../types/design-board'
import { pngFile } from '../test-support/image-files'
import { checkAgainst, LEAST_SIZE, printSize, readFileFacts, type FileFacts } from './file-facts'

const u32 = (value: number) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]
const u16 = (value: number) => [(value >>> 8) & 255, value & 255]
const text = (value: string) => [...value].map((letter) => letter.charCodeAt(0))
const file = (bytes: number[], name: string, type: string) => new File([new Uint8Array(bytes)], name, { type })

const segment = (marker: number, data: number[]) => [0xff, marker, ...u16(data.length + 2), ...data]
const jfif = (unit: number, density: number) => segment(0xe0, [...text('JFIF'), 0, 1, 2, unit, ...u16(density), ...u16(density), 0, 0])
const exif = (dpi: number, unit = 2) =>
  segment(0xe1, [...text('Exif'), 0, 0, ...text('MM'), 0, 42, ...u32(8), ...u16(2), ...u16(0x011a), ...u16(5), ...u32(1), ...u32(38), ...u16(0x0128), ...u16(3), ...u32(1), ...u16(unit), 0, 0, ...u32(0), ...u32(dpi), ...u32(1)])
const jpeg = (width: number, height: number, ...before: number[][]) =>
  file([0xff, 0xd8, ...before.flat(), ...segment(0xc4, [0, 0, 0]), ...segment(0xc0, [8, ...u16(height), ...u16(width), 3, 0, 0, 0])], 'front.jpg', 'image/jpeg')

afterEach(() => vi.unstubAllGlobals())

describe('readFileFacts', () => {
  it('reads a PNG from its header', async () => {
    expect(await readFileFacts(pngFile(4500, 5400, { perMetre: 11811 }))).toEqual({ kind: 'png', width: 4500, height: 5400, dpi: expect.closeTo(299.9994, 4), hasAlpha: true })
  })

  it.each([
    ['no density', pngFile(10, 20, { colour: 2 }), { dpi: null, hasAlpha: false }],
    ['a density that is only a ratio', pngFile(10, 20, { perMetre: 11811, unit: 0 }), { dpi: null }],
    ['a transparent colour', pngFile(10, 20, { colour: 3, tRNS: true }), { hasAlpha: true }],
    ['grey with alpha', pngFile(10, 20, { colour: 4 }), { hasAlpha: true }],
  ])('tells a PNG with %s', async (_what, given, facts) => {
    expect(await readFileFacts(given)).toMatchObject({ width: 10, height: 20, ...facts })
  })

  it.each([
    ['JFIF in inches', jpeg(4500, 5400, jfif(1, 300)), 300],
    ['JFIF in centimetres', jpeg(4500, 5400, jfif(2, 118)), 299.72],
    ['EXIF', jpeg(4500, 5400, exif(300)), 300],
    ['a JFIF that says nothing, then EXIF', jpeg(4500, 5400, jfif(0, 1), exif(240)), 240],
    ['none', jpeg(4500, 5400), null],
  ])('reads a JPEG with its density in %s', async (_what, given, dpi) => {
    expect(await readFileFacts(given)).toEqual({ kind: 'jpeg', width: 4500, height: 5400, dpi: dpi === null ? null : expect.closeTo(dpi, 2), hasAlpha: false })
  })

  it('goes by the bytes, not by the name', async () => {
    expect((await readFileFacts(file(text('%PDF-1.7 ...'), 'front.png', 'image/png'))).kind).toBe('pdf')
  })

  it('knows only the kind of a PDF, and nothing of a file that is no picture or is damaged', async () => {
    const none = { width: null, height: null, dpi: null, hasAlpha: false }
    expect(await readFileFacts(file(text('%PDF-1.7 ...'), 'front.pdf', 'application/pdf'))).toEqual({ kind: 'pdf', ...none })
    expect(await readFileFacts(file(text('hello world'), 'notes.txt', 'text/plain'))).toEqual({ kind: 'other', ...none })
    expect(await readFileFacts(file([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0], 'cut.png', 'image/png'))).toEqual({ kind: 'png', ...none })
    expect(await readFileFacts(file([0xff, 0xd8, 0xff, 0xe0, 0], 'cut.jpg', 'image/jpeg'))).toEqual({ kind: 'jpeg', ...none })
    expect(await readFileFacts(file([], 'empty.png', 'image/png'))).toMatchObject({ width: null })
  })

  it('has the browser open another kind of picture', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 800, height: 600, close: () => undefined }))
    expect(await readFileFacts(file(text('RIFFxxxxWEBP'), 'a.webp', 'image/webp'))).toEqual({ kind: 'image', width: 800, height: 600, dpi: null, hasAlpha: false })
  })
})

const spec = (extra: Partial<DesignPrintSpec> = {}): DesignPrintSpec => ({ offering: 'A', placement: 'front', min_width_px: 4500, min_height_px: 5400, dpi: 300, aspect_ratio: '5:6', background: 'transparent', formats: 'png', ...extra }) as DesignPrintSpec
const facts = (extra: Partial<FileFacts> = {}): FileFacts => ({ kind: 'png', width: 4500, height: 5400, dpi: 300, hasAlpha: true, ...extra })
const said = (given: FileFacts, specs: DesignPrintSpec[]) => checkAgainst(given, specs).map((check) => `${check.level} ${check.text}`)

describe('checkAgainst', () => {
  it('passes the smallest size asked for, and a larger one', () => {
    const good = ['ok 300 DPI', 'ok Nền trong suốt']
    expect(said(facts(), [spec()])).toEqual(['ok 4.500×5.400 px', ...good])
    expect(said(facts({ width: 5000, height: 6000 }), [spec()])).toEqual(['ok 5.000×6.000 px', ...good])
  })

  it('warns when either side is too small', () => {
    expect(said(facts({ width: 3000, height: 3600 }), [spec()])[0]).toBe('warn 3.000×3.600 px, tối thiểu 4.500×5.400')
    expect(said(facts({ height: 5399 }), [spec()])[0]).toMatch(/^warn/)
  })

  it('checks only what the Print Spec says', () => {
    expect(said(facts({ width: 100 }), [spec({ min_width_px: null, aspect_ratio: null })])[0]).toBe('ok 100×5.400 px')
    expect(said(facts({ height: 100 }), [spec({ min_width_px: null, aspect_ratio: null })])[0]).toBe('warn 4.500×100 px, tối thiểu cao 5.400')
    expect(said(facts({ hasAlpha: false }), [spec({ background: 'any' })])).toEqual(['ok 4.500×5.400 px', 'ok 300 DPI'])
    expect(said(facts({ dpi: 72 }), [spec({ dpi: null })])[1]).toBe('info 72 DPI')
  })

  it('checks what the Offerings of a placement agree on, and concludes nothing where they differ', () => {
    expect(said(facts({ width: 3000, height: 3600 }), [spec(), spec({ offering: 'B' })])[0]).toMatch(/^warn/)
    expect(said(facts({ width: 3000, height: 3600 }), [spec(), spec({ offering: 'B', min_width_px: 2000, min_height_px: 2400 })])).toEqual(['info 3.000×3.600 px', 'ok 300 DPI', 'ok Nền trong suốt'])
  })

  it('allows the density and the ratio a hair of rounding', () => {
    expect(said(facts({ dpi: 299.9994 }), [spec()])[1]).toBe('ok 300 DPI')
    expect(said(facts({ dpi: 72 }), [spec()])[1]).toBe('warn 72 DPI, cần 300')
    expect(said(facts({ dpi: null }), [spec()])[1]).toBe('info File không ghi DPI')
    expect(said(facts({ width: 4522 }), [spec()]).join()).not.toContain('tỷ lệ')
    expect(said(facts({ width: 5400 }), [spec()])).toContain('warn Lệch tỷ lệ 5:6')
  })

  it('warns of a file that cannot be transparent', () => {
    expect(said(facts({ kind: 'jpeg', hasAlpha: false }), [spec()])).toContain('warn Không có nền trong suốt')
  })

  it('says only what the file is where no Print Spec applies', () => {
    expect(said(facts({ width: 10, height: 10, hasAlpha: false }), [])).toEqual(['info 10×10 px', 'info 300 DPI'])
  })

  it('checks no size of a PDF, and says when a file cannot be read', () => {
    expect(said(facts({ kind: 'pdf', width: null, height: null }), [spec()])).toEqual(['info PDF, không đo cỡ'])
    expect(said(facts({ width: null, height: null }), [spec()])).toEqual(['info Không đọc được cỡ'])
  })

  it('holds a file no Print Spec is about to what the server warns of', () => {
    const least = (extra: Partial<FileFacts>) => checkAgainst(facts({ hasAlpha: false, ...extra }), [], true).map((check) => `${check.level} ${check.text}${check.soft ? ' (soft)' : ''}`)
    expect(least({ width: 1500, height: 3000 })).toEqual(['warn 1.500×3.000 px, tối thiểu 2.000×2.000 (soft)', 'ok 300 DPI'])
    expect(least({ width: 2000, height: 2000, dpi: 299.9994 })).toEqual(['ok 2.000×2.000 px', 'ok 300 DPI'])
    expect(least({ width: 2000, height: 2000, dpi: 72 })).toEqual(['ok 2.000×2.000 px', 'warn 72 DPI, cần 300 (soft)'])
    expect(least({ width: 2000, height: 2000, dpi: null })).toEqual(['ok 2.000×2.000 px', 'info File không ghi DPI'])
  })
})

it('gives the size to draw at where the Offerings agree on one', () => {
  expect(printSize([spec(), spec({ offering: 'B', background: 'any' })])).toBe('4.500×5.400 px, 300 DPI')
  expect(printSize([spec({ dpi: null })])).toBe('4.500×5.400 px')
  expect(printSize([spec(), spec({ offering: 'B', min_width_px: 3000 })])).toBeNull()
  expect(printSize([])).toBeNull()
  expect(LEAST_SIZE).toBe('2.000×2.000 px, 300 DPI')
})
