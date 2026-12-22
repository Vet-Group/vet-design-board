const u32 = (value: number) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]
const chunk = (type: string, data: number[]) => [...u32(data.length), ...[...type].map((letter) => letter.charCodeAt(0)), ...data, 0, 0, 0, 0]

/** A PNG as far as its header goes: its size, its colour type (6 has alpha), its density in dots a metre and a transparent colour. */
export const pngFile = (width: number, height: number, { name = 'front.png', colour = 6, perMetre, unit = 1, tRNS = false }: { name?: string; colour?: number; perMetre?: number; unit?: number; tRNS?: boolean } = {}): File =>
  new File(
    [
      new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        ...chunk('IHDR', [...u32(width), ...u32(height), 8, colour, 0, 0, 0]),
        // A colour profile longer than one read stands before the density in a file of a drawing program.
        ...chunk('iCCP', Array.from({ length: 3000 }, () => 7)),
        ...(perMetre ? chunk('pHYs', [...u32(perMetre), ...u32(perMetre), unit]) : []),
        ...(tRNS ? chunk('tRNS', [0, 0]) : []),
        ...chunk('IDAT', [1, 2, 3]),
      ]),
    ],
    name,
    { type: 'image/png' },
  )
