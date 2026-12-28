// A stand-in for each web font, sized to it, so text keeps its place when the
// font arrives.
//
// Text paints in the next font of the stack until the web font lands, and one
// that is wider or taller moves every line below it. A stand-in is a font the
// visitor already has, told in CSS to take up the web font's room.
//
// It is sized per weight and width, not once per font: Mona Sans is 4% wider
// than Arial at 400 and 14% wider than Arial Bold at 800 stretched to 125%,
// and an average of the two is wrong for both.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFont, type FontMetrics } from './fontMetrics.js'

/** [regular, bold], as readFont() measures them. */
const SYSTEM = {
  sans: {
    widths: [0.4438, 0.4795],
    normal: [
      ['Arial', 'Liberation Sans', 'Roboto'],
      ['Arial Bold', 'Liberation Sans Bold'],
    ],
    italic: [
      ['Arial Italic', 'Liberation Sans Italic', 'Roboto Italic'],
      ['Arial Bold Italic', 'Liberation Sans Bold Italic'],
    ],
  },
  serif: {
    widths: [0.4026, 0.4281],
    normal: [
      ['Times New Roman', 'Liberation Serif'],
      ['Times New Roman Bold', 'Liberation Serif Bold'],
    ],
    italic: [
      ['Times New Roman Italic', 'Liberation Serif Italic'],
      ['Times New Roman Bold Italic', 'Liberation Serif Bold Italic'],
    ],
  },
  mono: {
    widths: [0.6001, 0.6001],
    normal: [
      ['Courier New', 'Liberation Mono'],
      ['Courier New Bold', 'Liberation Mono Bold'],
    ],
    italic: [
      ['Courier New Italic', 'Liberation Mono Italic'],
      ['Courier New Bold Italic', 'Liberation Mono Bold Italic'],
    ],
  },
} as const

/** From here up a browser asked for bold, and the visitor's bold is what stands in. */
const BOLD = 600

const STRETCH: Record<string, number> = {
  'ultra-condensed': 50, 'extra-condensed': 62.5, condensed: 75, 'semi-condensed': 87.5, normal: 100,
  'semi-expanded': 112.5, expanded: 125, 'extra-expanded': 150, 'ultra-expanded': 200,
} // prettier-ignore

interface Face {
  family: string
  italic: boolean
  weight: [number, number]
  stretch: [number, number]
  font: FontMetrics
}

const unquoted = (name: string) => name.trim().replace(/^(['"])(.*)\1$/, '$2')
const key = (name: string) => unquoted(name).toLowerCase()

/** One entry of a stack, apart from the space and the !important after it. */
function entry(part: string): { name: string; after: string } {
  const text = part.trimEnd()
  const name = (text.toLowerCase().endsWith('!important') ? text.slice(0, -10) : text).trimEnd()

  return { name, after: part.slice(name.length) }
}

/** The web font an entry names: all of it, or its end in a `font` shorthand. */
function familyAt(name: string, shorthand: boolean, faces: Map<string, unknown>): string | undefined {
  if (faces.has(key(name))) return key(name)
  if (!shorthand) return

  const text = name.toLowerCase()

  return [...faces.keys()].find((id) => [` ${id}`, `"${id}"`, `'${id}'`].some((end) => text.endsWith(end)))
}

function descriptor(block: string, name: string): string | undefined {
  return new RegExp(`(?:^|[;{\\s])${name}\\s*:\\s*([^;}]+)`, 'i').exec(block)?.[1].trim()
}

function range(value: string | undefined, normal: number, words: Record<string, number>): [number, number] {
  const numbers = (value ?? '').split(/\s+/).map((part) => words[part] ?? parseFloat(part))
  const first = Number.isNaN(numbers[0]) ? normal : numbers[0]

  return [first, numbers[1] || first]
}

/** Each place a stylesheet asks for, and the part of the range nearest to it. */
function split([low, high]: [number, number], places: number[]): [at: number, from: number, to: number][] {
  const inside = [...new Set(places.map((at) => Math.max(low, Math.min(high, at))))].sort((a, b) => a - b)

  return inside.map((at, i) => [
    at,
    i === 0 ? low : (inside[i - 1] + at) / 2,
    i === inside.length - 1 ? high : (at + inside[i + 1]) / 2,
  ])
}

/** The Latin the font can draw. What it can't stays with the rest of the stack, as it does once it has loaded. */
function characterRange(font: FontMetrics): string {
  const ranges: string[] = []
  const hex = (code: number) => code.toString(16)

  for (const [from, to] of [
    [0x20, 0x24f],
    [0x2010, 0x2044],
  ]) {
    let start = -1

    for (let code = from; code <= to + 1; code++) {
      const has = code <= to && font.has(code)
      if (has && start < 0) start = code
      if (has || start < 0) continue
      ranges.push(start === code - 1 ? `U+${hex(start)}` : `U+${hex(start)}-${hex(code - 1)}`)
      start = -1
    }
  }

  return ranges.join(',')
}

/** Whether a unicode-range takes in a character: `U+0-FF, U+131, U+4??`. */
function covers(range: string, code: number): boolean {
  return range.split(',').some((part) => {
    const [from, to = from] = part.trim().replace(/^U\+/i, '').split('-')

    return code >= parseInt(from.replace(/\?/g, '0'), 16) && code <= parseInt(to.replace(/\?/g, 'f'), 16)
  })
}

const percent = (share: number) => `${Number((share * 100).toFixed(2))}%`

function standIns(
  name: string,
  face: Face,
  kind: keyof typeof SYSTEM,
  used: { weights: number[]; stretches: number[] },
): string[] {
  const { font, italic } = face
  const { widths, [italic ? 'italic' : 'normal']: files } = SYSTEM[kind]
  const weights = split(face.weight, font.axes.wght ? used.weights : [(face.weight[0] + face.weight[1]) / 2])
  const characters = characterRange(font)
  const rules: string[] = []

  for (const [wdth, narrow, wide] of split(face.stretch, font.axes.wdth ? used.stretches : [face.stretch[0]])) {
    let open: { bold: boolean; from: number; to: number; sizes: number[] } | null = null

    const close = () => {
      if (!open) return
      const size = open.sizes.reduce((a, b) => a + b) / open.sizes.length

      rules.push(
        '@font-face{' +
          [
            `font-family:"${name}"`,
            `src:${files[open.bold ? 1 : 0].map((file) => `local("${file}")`).join(',')}`,
            italic && 'font-style:italic',
            `font-weight:${open.from === open.to ? open.from : `${open.from} ${open.to}`}`,
            (narrow !== 100 || wide !== 100) && `font-stretch:${narrow === wide ? '' : `${narrow}% `}${wide}%`,
            `size-adjust:${percent(size)}`,
            `ascent-override:${percent(font.ascent / size)}`,
            `descent-override:${percent(font.descent / size)}`,
            `line-gap-override:${percent(font.lineGap / size)}`,
            `unicode-range:${characters}`,
          ]
            .filter(Boolean)
            .join(';') +
          '}',
      )
    }

    for (const [wght, from, to] of weights) {
      const bold = wght >= BOLD
      const size = font.width({ wght, wdth })! / widths[bold ? 1 : 0]

      // Neighbours within a percent share a rule: that is under a letter a line.
      if (open && open.bold === bold && Math.abs(size - open.sizes[0]) < 0.01) {
        open.to = to
        open.sizes.push(size)
        continue
      }

      close()
      open = { bold, from, to, sizes: [size] }
    }

    close()
  }

  return rules
}

/**
 * The stylesheets of a build with stand-ins added, by file name - only the ones
 * that changed.
 *
 * `read` hands back the font a stylesheet names, or null for one that isn't the
 * build's. A stack that already names a sized stand-in is left as it is.
 */
export function addFontFallbacks(
  sheets: Map<string, string>,
  read: (url: string, sheet: string) => Uint8Array | null,
): Map<string, string> {
  const faces = new Map<string, Face[]>()
  const sized = new Set<string>()
  // Text's own weights, and whatever else a stylesheet asks for: a rule for
  // each of nine would be nine rules an app with two weights sends for nothing.
  const weights = new Set([400, 700])
  const stretches = new Set([100])

  for (const [sheet, css] of sheets) {
    for (const [, block] of css.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
      const family = descriptor(block, 'font-family')
      if (!family) continue
      if (descriptor(block, 'size-adjust')) sized.add(key(family))

      // A file per script is how a font is usually split; the Latin one is measured.
      const characters = descriptor(block, 'unicode-range')
      if (characters && !covers(characters, 0x61)) continue

      for (const [, , url] of block.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) {
        let font: FontMetrics

        try {
          const bytes = read(url, sheet)
          if (!bytes) continue
          font = readFont(bytes)
          if (font.width() === null) break
        } catch {
          // An older format, listed after the one that reads, or a file with no Latin.
          continue
        }

        const own = faces.get(key(family)) ?? []

        own.push({
          family: unquoted(family),
          italic: /italic|oblique/i.test(descriptor(block, 'font-style') ?? ''),
          weight: range(descriptor(block, 'font-weight'), 400, { normal: 400, bold: 700 }),
          stretch: range(descriptor(block, 'font-stretch') ?? descriptor(block, 'font-width'), 100, STRETCH),
          font,
        })
        faces.set(key(family), own)
        break
      }
    }

    const rules = css.replace(/@font-face\s*\{[^}]*\}/gi, '')

    for (const [, value, short] of rules.matchAll(/font-weight[\w-]*\s*:\s*(\d+)|[;{\s]font\s*:[^;}]*?\b([1-9]00)\b/gi))
      weights.add(Number(value ?? short))
    for (const [, value] of rules.matchAll(/font-(?:stretch|width)[\w-]*\s*:\s*([\w.%-]+)/gi))
      stretches.add(STRETCH[value] ?? (parseFloat(value) || 100))
  }

  if (!faces.size) return new Map()

  const used = { weights: [...weights], stretches: [...stretches] }
  const names = new Map<string, { name: string; kind: keyof typeof SYSTEM }>()
  const changed = new Map<string, string>()

  for (const [sheet, css] of sheets) {
    const next = css.replace(
      /(@font-face\s*\{[^}]*\})|((?:^|[;{])\s*(?:font-family|font|--[\w-]+)\s*:)([^;{}]*)/gi,
      (all, face: string | undefined, property: string, value: string) => {
        if (face) return all

        const lower = value.toLowerCase()
        if (![...faces.keys()].some((family) => lower.includes(family))) return all

        const stack = value.split(',').map(entry)
        if (stack.some(({ name }) => sized.has(key(name)))) return all

        return (
          property +
          stack
            .map(({ name, after }) => {
              const id = familyAt(name, /font\s*:$/i.test(property), faces)
              if (!id) return name + after

              const { family, font } = faces.get(id)![0]

              if (!names.has(id)) {
                const serif = stack.some((other) => ['serif', 'ui-serif'].includes(key(other.name)))
                names.set(id, { name: `${family} Fallback`, kind: font.mono ? 'mono' : serif ? 'serif' : 'sans' })
              }

              return `${name},"${names.get(id)!.name}"${after}`
            })
            .join(',')
        )
      },
    )

    if (next !== css) changed.set(sheet, next)
  }

  // In the sheet that declares the font, so a page with one has the other.
  for (const [id, { name, kind }] of names) {
    const rules = faces.get(id)!.flatMap((face) => standIns(name, face, kind, used))

    for (const [sheet, css] of sheets) {
      const declares = [...css.matchAll(/@font-face\s*\{([^}]*)\}/gi)].some(
        ([, block]) => key(descriptor(block, 'font-family') ?? '') === id,
      )
      if (declares) changed.set(sheet, (changed.get(sheet) ?? css) + [...new Set(rules)].join(''))
    }
  }

  return changed
}

/**
 * What decides the stand-ins beside a stylesheet's own text, as a few letters
 * for its name - or nothing, for a build with no web font.
 *
 * A stylesheet is named from its contents before the stand-ins are in it, and
 * is kept for a year under that name. So the name has to say what else they
 * come from: every sheet's fonts, stacks and weights, a font served from
 * public/, and this code, which another version may size them with differently.
 *
 * Not the mark Vite leaves where a font of the build's own goes: which font
 * gets which mark can differ between two builds of the same source. The font
 * is in the name already, as Vite's hash is of the css with its real url in.
 */
export function fontFallbacksKey(written: string[], read: (url: string) => Uint8Array | null): string {
  const sheets = written.map((css) => css.replace(/__VITE_ASSET__[\w$]+?__/g, ''))
  const inputs = new Set<string>()
  const families = new Set<string>()

  for (const css of sheets) {
    for (const [face, block] of css.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
      inputs.add(face)
      families.add(key(descriptor(block, 'font-family') ?? ''))
    }
  }

  if (!families.size) return ''

  for (const css of sheets) {
    for (const [declaration, property] of css.matchAll(/(?<![\w-])(font(?:-[a-z]+)*|--[\w-]+)\s*:[^;{}]*/gi)) {
      const text = declaration.toLowerCase()

      // A number a stylesheet asks for, or a stack naming one of the fonts.
      if (/weight|stretch|width|^font$/i.test(property) || [...families].some((family) => text.includes(family)))
        inputs.add(declaration)
    }
  }

  const hash = createHash('sha256')

  for (const input of [...inputs].sort()) {
    hash.update(input)
    for (const [, , url] of input.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) hash.update(read(url) ?? '')
  }

  const own = extname(fileURLToPath(import.meta.url))
  for (const file of ['fontFallbacks', 'fontMetrics'])
    hash.update(readFileSync(new URL(`./${file}${own}`, import.meta.url)))

  return hash.digest('hex').slice(0, 6)
}
