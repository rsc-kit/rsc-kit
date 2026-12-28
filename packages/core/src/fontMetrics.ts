// How wide and how tall a font sets text, read from its file.
//
// Only what a stand-in needs: the vertical metrics, which characters it has,
// and how far each moves the line along - at any weight and width, for a
// variable font. No outlines, so a woff2's transformed glyphs are never undone.

import { brotliDecompressSync } from 'node:zlib'

/** How often a letter turns up in running text, so an average means a line of it. */
const FREQUENCY: Record<string, number> = {
  ' ': 18, e: 10.3, t: 7.1, a: 6.7, o: 6.4, i: 5.8, n: 5.6, s: 5.3, h: 5, r: 4.9, d: 3.6, l: 3.4, u: 2.4, c: 2.3,
  m: 2, w: 1.9, f: 1.8, g: 1.7, y: 1.6, p: 1.6, b: 1.3, v: 0.8, k: 0.6, T: 0.3, S: 0.3, A: 0.3, I: 0.3,
} // prettier-ignore

export interface Axis {
  min: number
  default: number
  max: number
}

export interface FontMetrics {
  /** As shares of the font size. */
  ascent: number
  descent: number
  lineGap: number
  /** Every letter is as wide as the next. */
  mono: boolean
  axes: Record<string, Axis>
  has(codePoint: number): boolean
  /** The average advance of running text, as a share of the font size. Null when a letter is missing. */
  width(at?: Record<string, number>): number | null
}

const TAGS =
  'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill'

interface Table {
  data: DataView
  transformed: boolean
}

function view(bytes: Uint8Array, start = 0, length = bytes.byteLength - start): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset + start, length)
}

function tag(data: DataView, at: number): string {
  return String.fromCharCode(data.getUint8(at), data.getUint8(at + 1), data.getUint8(at + 2), data.getUint8(at + 3))
}

function woff2Tables(bytes: Uint8Array): Map<string, Table> {
  const file = view(bytes)
  const found: { name: string; length: number; transformed: boolean }[] = []
  let at = 48

  const base128 = () => {
    let value = 0

    for (let i = 0; i < 5; i++) {
      const byte = file.getUint8(at++)
      value = value * 128 + (byte & 0x7f)
      if (!(byte & 0x80)) return value
    }

    throw new Error('not a woff2 file')
  }

  for (let i = file.getUint16(12); i > 0; i--) {
    const flags = file.getUint8(at++)
    const known = flags & 0x3f
    const name = known === 0x3f ? tag(file, (at += 4) - 4) : TAGS.slice(known * 5, known * 5 + 4)
    const version = flags >> 6
    // glyf and loca count the other way round: 3 is the untouched one.
    const transformed = name === 'glyf' || name === 'loca' ? version !== 3 : version !== 0
    const length = base128()

    found.push({ name, length: transformed ? base128() : length, transformed })
  }

  const body = brotliDecompressSync(bytes.subarray(at, at + file.getUint32(20)))
  const tables = new Map<string, Table>()
  let start = 0

  for (const { name, length, transformed } of found) {
    tables.set(name, { data: view(body, start, length), transformed })
    start += length
  }

  return tables
}

function sfntTables(bytes: Uint8Array): Map<string, Table> {
  const file = view(bytes)
  const tables = new Map<string, Table>()

  for (let i = 0; i < file.getUint16(4); i++) {
    const at = 12 + i * 16
    tables.set(tag(file, at), {
      data: view(bytes, file.getUint32(at + 8), file.getUint32(at + 12)),
      transformed: false,
    })
  }

  return tables
}

/** Which glyph draws a character, or 0 for none. */
function characters(cmap: DataView): (codePoint: number) => number {
  let best: number | undefined

  for (let i = 0; i < cmap.getUint16(2); i++) {
    const at = cmap.getUint32(8 + i * 8)
    const format = cmap.getUint16(at)

    if (format === 12 || (format === 4 && best === undefined)) best = at
  }

  if (best === undefined) return () => 0

  const at = best

  if (cmap.getUint16(at) === 12) {
    return (code) => {
      for (let i = 0; i < cmap.getUint32(at + 12); i++) {
        const group = at + 16 + i * 12
        if (code >= cmap.getUint32(group) && code <= cmap.getUint32(group + 4))
          return cmap.getUint32(group + 8) + code - cmap.getUint32(group)
      }

      return 0
    }
  }

  const double = cmap.getUint16(at + 6)

  return (code) => {
    for (let i = 0; i < double; i += 2) {
      if (code > cmap.getUint16(at + 14 + i)) continue

      const start = cmap.getUint16(at + 16 + double + i)
      if (code < start) return 0

      const delta = cmap.getUint16(at + 16 + double * 2 + i)
      const offsetAt = at + 16 + double * 3 + i
      const offset = cmap.getUint16(offsetAt)
      if (offset === 0) return (code + delta) & 0xffff

      const glyph = cmap.getUint16(offsetAt + offset + (code - start) * 2)
      return glyph && (glyph + delta) & 0xffff
    }

    return 0
  }
}

/** Where the font sits between its lightest and boldest, -1 to 1 on each axis. */
function normalize(axes: [string, Axis][], avar: DataView | undefined, at: Record<string, number>): number[] {
  let segment = 8

  return axes.map(([name, axis]) => {
    const value = Math.max(axis.min, Math.min(axis.max, at[name] ?? axis.default))
    const span = value < axis.default ? axis.default - axis.min : axis.max - axis.default
    const plain = span ? (value - axis.default) / span : 0
    if (!avar) return plain

    const points = Array.from({ length: avar.getUint16(segment) }, (_, i) => [
      avar.getInt16(segment + 2 + i * 4) / 16384,
      avar.getInt16(segment + 4 + i * 4) / 16384,
    ])
    segment += 2 + points.length * 4

    const next = points.findIndex(([from]) => from >= plain)
    if (next < 0) return plain
    const [to, toValue] = points[next]
    if (next === 0 || to === plain) return toValue
    const [from, fromValue] = points[next - 1]

    return fromValue + ((plain - from) / (to - from)) * (toValue - fromValue)
  })
}

/** How much wider each glyph is at a place on the axes, in font units. */
function widthChange(hvar: DataView, coords: number[]): (glyph: number) => number {
  const store = hvar.getUint32(4)
  const map = hvar.getUint32(8)
  const regions = store + hvar.getUint32(store + 2)

  const scale = (region: number) => {
    let total = 1

    coords.forEach((coord, axis) => {
      const at = regions + 4 + (region * coords.length + axis) * 6
      const [start, peak, end] = [0, 2, 4].map((i) => hvar.getInt16(at + i) / 16384)

      if (peak === 0 || coord === peak) return
      if (coord <= start || coord >= end) total = 0
      else total *= coord < peak ? (coord - start) / (peak - start) : (end - coord) / (end - peak)
    })

    return total
  }

  return (glyph) => {
    let outer = 0
    let inner = glyph

    if (map) {
      const wide = hvar.getUint8(map) === 1
      const format = hvar.getUint8(map + 1)
      const count = wide ? hvar.getUint32(map + 2) : hvar.getUint16(map + 2)
      const size = ((format >> 4) & 3) + 1
      const bits = (format & 15) + 1
      const at = map + (wide ? 6 : 4) + Math.min(glyph, count - 1) * size
      let entry = 0

      for (let i = 0; i < size; i++) entry = entry * 256 + hvar.getUint8(at + i)
      outer = Math.floor(entry / 2 ** bits)
      inner = entry % 2 ** bits
    }

    if (outer >= hvar.getUint16(store + 6)) return 0

    const data = store + hvar.getUint32(store + 8 + outer * 4)
    if (inner >= hvar.getUint16(data)) return 0

    const words = hvar.getUint16(data + 2)
    const long = (words & 0x8000) !== 0
    const wordCount = words & 0x7fff
    const count = hvar.getUint16(data + 4)
    const [big, small] = long ? [4, 2] : [2, 1]
    let at = data + 6 + count * 2 + inner * (wordCount * big + (count - wordCount) * small)
    let change = 0

    for (let i = 0; i < count; i++) {
      const size = i < wordCount ? big : small
      const delta = size === 4 ? hvar.getInt32(at) : size === 2 ? hvar.getInt16(at) : hvar.getInt8(at)

      at += size
      change += delta * scale(hvar.getUint16(data + 6 + i * 2))
    }

    return change
  }
}

/** Reads a woff2, ttf or otf file. Throws on anything else. */
export function readFont(bytes: Uint8Array): FontMetrics {
  const kind = view(bytes).getUint32(0)

  if (kind !== 0x774f4632 && kind !== 0x00010000 && kind !== 0x4f54544f) throw new Error('not a woff2, ttf or otf file')

  const tables = kind === 0x774f4632 ? woff2Tables(bytes) : sfntTables(bytes)
  const table = (name: string) => {
    const found = tables.get(name)
    if (!found) throw new Error(`the font has no ${name} table`)
    return found
  }

  const units = table('head').data.getUint16(18)
  const hhea = table('hhea').data
  const hmtx = table('hmtx')
  const hvar = tables.get('HVAR')?.data
  const fvar = tables.get('fvar')?.data
  const advances = hhea.getUint16(34)
  const glyphOf = characters(table('cmap').data)

  // woff2 may pack hmtx as a flag byte, then every advance on its own.
  const advance = (glyph: number) => {
    const i = Math.min(glyph, advances - 1)
    return hmtx.data.getUint16(hmtx.transformed ? 1 + i * 2 : i * 4)
  }

  const axes: [string, Axis][] = fvar
    ? Array.from({ length: fvar.getUint16(8) }, (_, i) => {
        const at = fvar.getUint16(4) + i * fvar.getUint16(10)
        const fixed = (offset: number) => fvar.getInt32(at + offset) / 65536
        return [tag(fvar, at), { min: fixed(4), default: fixed(8), max: fixed(12) }]
      })
    : []

  return {
    ascent: hhea.getInt16(4) / units,
    descent: -hhea.getInt16(6) / units,
    lineGap: hhea.getInt16(8) / units,
    mono: advance(glyphOf(0x69)) === advance(glyphOf(0x6d)),
    axes: Object.fromEntries(axes),
    has: (code) => glyphOf(code) !== 0,
    width(at = {}) {
      const change = hvar && axes.length ? widthChange(hvar, normalize(axes, tables.get('avar')?.data, at)) : () => 0
      let total = 0
      let weight = 0

      for (const [letter, count] of Object.entries(FREQUENCY)) {
        const glyph = glyphOf(letter.codePointAt(0)!)
        if (!glyph) return null
        total += count * (advance(glyph) + change(glyph))
        weight += count
      }

      return total / weight / units
    },
  }
}
