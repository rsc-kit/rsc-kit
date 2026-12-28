// A stand-in sized to each web font, so text keeps its place when it arrives.
//
// The fonts are the example app's own. The widths were compared with fontkitten
// over the system's variable fonts and with Chrome's own layout.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { addFontFallbacks, fontFallbacksKey } from '../../src/fontFallbacks'
import { readFont } from '../../src/fontMetrics'

const fonts = join(import.meta.dir, '../../../../examples/app/node_modules/@fontsource-variable')
const geist = readFileSync(join(fonts, 'geist/files/geist-latin-wght-normal.woff2'))
const cyrillic = readFileSync(join(fonts, 'geist/files/geist-cyrillic-wght-normal.woff2'))

const FACE = '@font-face{font-family:"Geist";font-weight:100 900;src:url(/assets/geist.woff2) format("woff2")}'

function add(css: string, font: Uint8Array | null = geist): string {
  return addFontFallbacks(new Map([['a.css', css]]), () => font).get('a.css') ?? css
}

describe('reading a font', () => {
  test('its height, its letters and how wide it sets text at each weight', () => {
    const font = readFont(geist)

    expect(font.ascent).toBeCloseTo(1.005)
    expect(font.descent).toBeCloseTo(0.295)
    expect(font.axes).toEqual({ wght: { min: 100, default: 400, max: 900 } })
    expect(font.mono).toBe(false)
    expect(font.has(0x61)).toBe(true)
    expect(font.has(0x416)).toBe(false)
    expect(font.width()).toBeCloseTo(0.4672, 3)
    expect(font.width({ wght: 100 })).toBeCloseTo(0.4462, 3)
    expect(font.width({ wght: 700 })).toBeCloseTo(0.4982, 3)
  })

  test('a file with no Latin has no width, and anything else is not a font', () => {
    expect(readFont(cyrillic).width()).toBeNull()
    expect(() => readFont(new TextEncoder().encode('not a font at all'))).toThrow('not a woff2, ttf or otf file')
  })
})

describe('adding a stand-in', () => {
  test('goes after the font wherever a stack names it, and is sized per weight', () => {
    const css = add(`${FACE}:root{--sans:'Geist', system-ui, sans-serif}h1{font:800 2rem/1 Geist,sans-serif!important}`)

    expect(css).toContain(`--sans:'Geist',"Geist Fallback", system-ui, sans-serif`)
    expect(css).toContain('font:800 2rem/1 Geist,"Geist Fallback",sans-serif!important')

    const rules = css.match(/@font-face\{font-family:"Geist Fallback"[^}]*\}/g)!

    // 400, 700 and the 800 the heading asks for.
    expect(rules).toHaveLength(3)
    expect(rules[0]).toContain('local("Arial")')
    expect(rules[0]).toContain('font-weight:100 550')
    expect(rules[0]).toContain('size-adjust:105.28%')
    expect(rules[1]).toContain('local("Arial Bold")')
    expect(rules[1]).toContain('size-adjust:103.89%')
    expect(rules[2]).toContain('size-adjust:106.05%')
  })

  test('covers only the characters the font has, so an arrow is drawn as it was', () => {
    const range = /unicode-range:([^}]*)/.exec(add(`${FACE}p{font-family:Geist}`))![1]

    expect(range).toStartWith('U+20-7e')
    expect(range).not.toContain('2190')
  })

  test('is a serif for a serif stack', () => {
    expect(add(`${FACE}p{font-family:Geist,Georgia,serif}`)).toContain('local("Times New Roman")')
  })

  test('a font in one stylesheet and its stack in another are matched', () => {
    const changed = addFontFallbacks(
      new Map([
        ['font.css', FACE],
        ['page.css', 'p{font-family:Geist}'],
        ['other.css', 'p{color:red}'],
      ]),
      () => geist,
    )

    expect([...changed.keys()].sort()).toEqual(['font.css', 'page.css'])
    expect(changed.get('font.css')).toContain('size-adjust')
    expect(changed.get('page.css')).toBe('p{font-family:Geist,"Geist Fallback"}')
  })

  test.each([
    [
      'a stack with a sized stand-in of its own',
      `${FACE}@font-face{font-family:"Mine";src:local(Arial);size-adjust:104%}p{font-family:Geist,Mine,sans-serif}`,
    ],
    ['a font nothing names', `${FACE}p{font-family:Geist Mono}`],
    [
      'the Cyrillic half of a font',
      '@font-face{font-family:Geist;src:url(a.woff2);unicode-range:U+0301,U+0400-045F}p{font-family:Geist}',
    ],
    ['no web font', 'p{font-family:Geist}'],
  ])('leaves alone %s', (_, css) => {
    expect(add(css)).toBe(css)
  })

  test('leaves alone a font from another site and one it cannot read', () => {
    const css = `${FACE}p{font-family:Geist}`

    expect(add(css, null)).toBe(css)
    expect(add(css, new Uint8Array(100))).toBe(css)
  })

  // Backtracking on a long value once held a build for as long as it was let.
  test('a long value costs nothing', () => {
    const started = performance.now()

    add(`${FACE}.a{--x:${' '.repeat(200_000)}"Geist"}.b{font:${'a '.repeat(100_000)}}`)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('what the stand-ins add to a stylesheet name', () => {
  const face = '@font-face{font-family:Own;src:url(/own.woff2)}'
  const at = (sheets: string[], font = 'one') => fontFallbacksKey(sheets, () => new TextEncoder().encode(font))

  test('nothing, with no web font', () => {
    expect(at(['body{font-family:Arial;font-weight:700}'])).toBe('')
  })

  test('the same whatever order the stylesheets came in, and whatever else they say', () => {
    const own = at([face, 'body{font-family:Own}'])

    expect(own).toMatch(/^[0-9a-f]{6}$/)
    expect(at(['body{font-family:Own}', face])).toBe(own)
    expect(at([face, 'body{font-family:Own;color:red}'])).toBe(own)
  })

  // Vite gives two fonts loaded at once their marks in whichever order they finish.
  test('the same whichever mark Vite left for a font of its own', () => {
    const marked = (one: string, two: string) =>
      `@font-face{font-family:One;src:url(__VITE_ASSET__${one}__)}@font-face{font-family:Two;src:url(__VITE_ASSET__${two}__)}`
    const [a, b] = ['P4DPfwIRieI8P6q8r4JZRw', 'cn7IAAGY294pWGc7M$ElVg']

    expect(at([marked(a, b)])).toBe(at([marked(b, a)]))
  })

  test('another for a weight, a stack or a served font that changed', () => {
    const names = [
      at([face, 'body{font-family:Own}']),
      at([face, 'body{font-family:Own;font-weight:850}']),
      at([face, 'body{font-family:Own,serif}']),
      at([face, 'body{font-family:Own}'], 'two'),
    ]

    expect(new Set(names).size).toBe(4)
  })
})
