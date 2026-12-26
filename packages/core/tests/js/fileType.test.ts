import { describe, expect, test } from 'bun:test'
import { accepts, acceptsStored, admitsNothing, IMAGE_TYPES, named, sniff } from '../../src/fileType'

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const page = '<!doctype html><script>alert(1)</script>'
const file = (body: string | number[], name: string, type: string) =>
  new File(
    [typeof body === 'string' ? Uint8Array.from(body, (char) => char.charCodeAt(0)) : new Uint8Array(body)],
    name,
    {
      type,
    },
  )

describe('an upload is what its bytes say, not what the sender says', () => {
  test('a type with a signature is read from the file', async () => {
    expect(await sniff(file(PNG, 'a', ''))).toBe('image/png')
    expect(await sniff(file([0xff, 0xd8, 0xff, 0xe0], 'a', ''))).toBe('image/jpeg')
    expect(await sniff(file('GIF89a...', 'a', ''))).toBe('image/gif')
    expect(await sniff(file('RIFF\0\0\0\0WEBPVP8 ', 'a', ''))).toBe('image/webp')
    expect(await sniff(file('\0\0\0\x1cftypavif\0\0\0\0avifmif1miaf', 'a', ''))).toBe('image/avif')
    expect(await sniff(file('\0\0\0\x1cftypmif1\0\0\0\0mif1avifmiaf', 'a', ''))).toBe('image/avif')
    expect(await sniff(file('\0\0\0\x18ftypisom\0\0\0\0isomiso2', 'a', ''))).toBeNull()
    expect(await sniff(file('%PDF-1.7', 'a', ''))).toBe('application/pdf')
    expect(await sniff(file(page, 'a', 'image/png'))).toBeNull()
  })

  test('a page of HTML sent as an image, or named as a PDF, is refused', async () => {
    expect(await accepts('image/png,image/jpeg', file(page, 'photo.png', 'image/png'))).toBe(false)
    expect(await accepts('image/*', file(page, 'photo.png', 'image/png'))).toBe(false)
    expect(await accepts('.pdf', file(page, 'report.pdf', 'text/html'))).toBe(false)
    expect(await accepts('application/pdf', file(PNG, 'report.pdf', 'application/pdf'))).toBe(false)

    expect(await accepts('image/png,image/jpeg', file(PNG, 'photo.png', 'image/png'))).toBe(true)
    expect(await accepts('image/*', file(PNG, 'photo.png', 'image/png'))).toBe(true)
    expect(await accepts('.pdf', file('%PDF-1.7', 'report.pdf', ''))).toBe(true)
  })

  test('a type with no signature is taken at its word when the list names it', async () => {
    expect(await accepts('.csv', file('a,b\n1,2', 'rows.csv', 'text/csv'))).toBe(true)
    expect(await accepts('text/plain', file('hello', 'notes.txt', 'text/plain'))).toBe(true)
    expect(await accepts('image/svg+xml', file('<svg/>', 'mark.svg', 'image/svg+xml'))).toBe(true)
    expect(await accepts('image/*,.svg', file('<svg/>', 'mark.svg', 'image/svg+xml'))).toBe(true)
    expect(await accepts('.csv', file('a,b', 'rows.txt', 'text/csv'))).toBe(false)
  })

  test('a wildcard takes only what the bytes can prove: not an SVG, not a page of HTML', async () => {
    expect(await accepts('image/*', file('<svg onload="alert(1)"/>', 'mark.svg', 'image/svg+xml'))).toBe(false)
    expect(await accepts('text/*', file(page, 'notes.html', 'text/html'))).toBe(false)
    expect(await accepts('text/*', file('hello', 'notes.txt', 'text/plain'))).toBe(false)
    expect(await accepts('application/*', file('%PDF-1.7', 'report.pdf', 'application/pdf'))).toBe(true)
  })

  test('an object in the bucket is checked by its bytes alone, whatever it was sent as', async () => {
    const pdf = file('%PDF-1.7', 'photo.png', 'image/png')
    const csv = file('a,b\n1,2', 'photo.png', 'image/png')
    const png = file(PNG, 'rows.csv', 'text/csv')

    expect(await acceptsStored(IMAGE_TYPES, png)).toBe(true)
    expect(await acceptsStored(IMAGE_TYPES, pdf)).toBe(false)
    expect(await acceptsStored(IMAGE_TYPES, csv)).toBe(false)
    expect(await acceptsStored('image/*', png)).toBe(true)
    expect(await acceptsStored('image/*', pdf)).toBe(false)
    expect(await acceptsStored('image/*', csv)).toBe(false)
    expect(await acceptsStored('.pdf', pdf)).toBe(true)
    expect(await acceptsStored('.jpg', png)).toBe(false)

    // Nothing to prove it by, and the list chose such a type.
    for (const accept of ['.csv', 'text/csv', 'image/svg+xml', 'image/png, .CSV'])
      expect(await acceptsStored(accept, csv)).toBe(true)

    // A type it does prove still has to be listed.
    expect(await acceptsStored('.csv', png)).toBe(false)
    expect(await acceptsStored('image/png,.csv', pdf)).toBe(false)
    expect(await acceptsStored(undefined, pdf)).toBe(true)
    expect(await acceptsStored(IMAGE_TYPES, new Blob([]))).toBe(false)
  })

  test('by name and type alone, before there are bytes', () => {
    expect(named(IMAGE_TYPES, { name: 'a', type: 'image/png' })).toBe(true)
    expect(named('.csv', { name: 'ROWS.CSV', type: '' })).toBe(true)
    expect(named(IMAGE_TYPES, { name: 'a.png', type: 'text/html' })).toBe(false)
    expect(named(undefined, { name: 'a', type: '' })).toBe(true)
  })

  test('the wildcards that can take nothing are named', () => {
    expect(admitsNothing('image/*,text/*,video/*')).toEqual(['text/*', 'video/*'])
  })
})
