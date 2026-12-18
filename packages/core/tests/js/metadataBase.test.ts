// metadataBase read from the environment: there in one place, missing in
// another, and the same line has to render in both.

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { againstBase, metadataBaseOf, resetMetadataBaseWarnings } from '../../src/metadataBase'

let warn: ReturnType<typeof spyOn<Console, 'warn'>>

beforeEach(() => {
  resetMetadataBaseWarnings()
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => warn.mockRestore())

describe('metadataBaseOf', () => {
  test('reads a string or a URL', () => {
    expect(metadataBaseOf('https://example.com')?.href).toBe('https://example.com/')
    expect(metadataBaseOf(new URL('https://example.com/shop/'))?.href).toBe('https://example.com/shop/')
  })

  test.each([undefined, null, ''])('is no base, quietly, for %p', (value) => {
    expect(metadataBaseOf(value)).toBeNull()
    expect(warn).not.toHaveBeenCalled()
  })

  test('is no base for something that is not a url, and says so once', () => {
    expect(metadataBaseOf('example.com')).toBeNull()
    expect(metadataBaseOf('example.com')).toBeNull()

    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('"example.com" is not a url')
  })
})

describe('againstBase', () => {
  const base = new URL('https://example.com')

  test('makes a relative url absolute', () => {
    expect(againstBase('/card.png', base, true)).toBe('https://example.com/card.png')
    expect(againstBase(new URL('https://cdn.example.com/a.png'), base, true)).toBe('https://cdn.example.com/a.png')
  })

  test('leaves an absolute url as written', () => {
    expect(againstBase('https://cdn.example.com/a.png', null, true)).toBe('https://cdn.example.com/a.png')
    expect(warn).not.toHaveBeenCalled()
  })

  test('leaves a relative url as written when there is no base', () => {
    expect(againstBase('/card.png', null)).toBe('/card.png')
  })

  test('warns once, outside production, about a share url left relative', () => {
    againstBase('/card.png', null, true)
    againstBase('/other.png', null, true)

    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('"/card.png" is relative and nothing sets a metadataBase')
  })

  test('says nothing about an icon, which the browser resolves itself', () => {
    againstBase('/icon.svg', null)

    expect(warn).not.toHaveBeenCalled()
  })

  test('says nothing in production', () => {
    const was = process.env.NODE_ENV

    process.env.NODE_ENV = 'production'

    try {
      againstBase('/card.png', null, true)
    } finally {
      process.env.NODE_ENV = was
    }

    expect(warn).not.toHaveBeenCalled()
  })
})
