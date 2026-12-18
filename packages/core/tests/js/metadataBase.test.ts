// metadataBase read from the environment: there in one place, missing in
// another, and the same line has to render in both.

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { againstBase, metadataBaseOf, relativeShareUrls, resetMetadataBaseWarnings } from '../../src/metadataBase'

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

describe('relativeShareUrls', () => {
  // As React writes them: what the build reads back from a stored page.
  const page = (head: string) =>
    `<!DOCTYPE html><html><head>${head}</head><body><a href="/about">About</a></body></html>`

  test('finds each share url left relative, by its tag', () => {
    const html = page(
      '<meta property="og:image" content="/_app/opengraph-image.png"/>' +
        '<meta property="og:url" content="/share"/>' +
        '<meta name="twitter:image" content="/card.png"/>' +
        '<link rel="canonical" href="/share"/>' +
        '<link rel="alternate" hrefLang="fr" href="/fr/share"/>',
    )

    expect(relativeShareUrls(html)).toEqual([
      'og:image "/_app/opengraph-image.png"',
      'og:url "/share"',
      'twitter:image "/card.png"',
      'canonical "/share"',
      'hreflang fr "/fr/share"',
    ])
  })

  test('is empty when they are absolute', () => {
    const html = page(
      '<meta property="og:image" content="https://example.com/card.png"/>' +
        '<link rel="canonical" href="https://example.com/share"/>',
    )

    expect(relativeShareUrls(html)).toEqual([])
  })

  test('leaves icons, stylesheets and other tags alone', () => {
    const html = page(
      '<link rel="icon" href="/icon.svg"/><link rel="stylesheet" href="/_app/app.css"/>' +
        '<meta name="description" content="/not-a-url"/><meta property="og:title" content="/share"/>',
    )

    expect(relativeShareUrls(html)).toEqual([])
  })

  test('reads only the head', () => {
    expect(relativeShareUrls('<html><head></head><body><link rel="canonical" href="/x"/></body></html>')).toEqual([])
  })
})
