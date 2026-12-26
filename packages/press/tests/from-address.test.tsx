// A file field that also takes an address: the server fetches the file for
// whoever may save the form, and hands it back for their browser to upload.
// What is tested is who may ask, what is refused, and that every way of not
// getting a file reads the same.

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ActionValidationError } from '@rsc-kit/core/action'
import { FetchPublicError } from '@rsc-kit/core/fetch-public'
import type { fetchPublic } from '@rsc-kit/core/fetch-public'
import * as z from 'zod'
import { definePanel } from '../src/admin/panel'
import { english } from '../src/admin/messages'
import { defineBlock } from '../src/blocks'
import { fetchUpload } from '../src/fetching'
import { memorySource } from '../src/memory'
import { defineResource, fieldsOf, takesAddress } from '../src/resource'
import type { FieldOverride } from '../src/resource'
import type { FetchedUpload, UploadActions } from '../src/uploads'
import { FileControl } from '../src/shadcn/field-file'
import { Uploads } from '../src/shadcn/upload'
import { fetchRecordUpload } from './acting'
import { theme } from './theme'

const storage = { put: async () => 'https://cdn.test/kept' }
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const fieldOf = (override: FieldOverride) => fieldsOf(z.object({ cover: z.url() }), { cover: override })[0]!

const answering = (body: BodyInit, type: string, status = 200) =>
  (async () => new Response(body, { status, headers: { 'content-type': type } })) as unknown as typeof fetchPublic
const failing = (error: unknown) => (() => Promise.reject(error)) as typeof fetchPublic

const fetched = async (override: Partial<FieldOverride>, address: string, get: typeof fetchPublic) => {
  const field = fieldOf({ type: 'image', storage, fromUrl: true, ...override })

  try {
    return (await fetchUpload(
      { field, storage, path: 'cover', place: 'cover' },
      address,
      english,
      get,
    )) as FetchedUpload
  } catch (error) {
    return (error as ActionValidationError).errors.file![0]
  }
}

describe('fetching a file from an address', () => {
  test('answers the file as what its bytes say it is, named by the address', async () => {
    const served = answering(PNG, 'application/octet-stream')
    const photo = (await fetched({}, ' https://a.test/x/my%20photo.png?w=1 ', served)) as FetchedUpload

    expect([photo.name, photo.file.type, photo.file.size]).toEqual(['my photo.png', 'image/png', 8])

    const names = await Promise.all(
      ['https://a.test/photos/42', 'https://a.test/', 'https://a.test/..%2Fetc%2Fx.png', 'https://a.test/100%.png'].map(
        async (address) => ((await fetched({}, address, served)) as FetchedUpload).name,
      ),
    )

    expect(names).toEqual(['42.png', 'file.png', '..-etc-x.png', '100%.png'])
  })

  test('refuses what the field would refuse of a chosen file', async () => {
    expect(await fetched({}, 'https://a.test/x.png', answering('<html>', 'image/png'))).toBe(english.chooseImage)
    expect(await fetched({ maxSize: 4 }, 'https://a.test/x.png', answering(PNG, 'image/png'))).toBe(
      'Choose a file of 4 bytes or less.',
    )
    expect(
      await fetched({ type: 'file', accept: 'application/pdf' }, 'https://a.test/x', answering('hi', 'text/plain')),
    ).toBe(english.fileNotAccepted)
  })

  test('asks for no more than the field takes, and 20 MB of one with no limit', async () => {
    const asked: (number | undefined)[] = []
    const get = (async (_: string, options: { maxBytes?: number }) => {
      asked.push(options.maxBytes)

      throw new FetchPublicError('size', 'a.test answered with more')
    }) as unknown as typeof fetchPublic

    expect(await fetched({ maxSize: 1024 }, 'https://a.test/x', get)).toBe('Choose a file of 1 KB or less.')
    expect(await fetched({}, 'https://a.test/x', get)).toBe('Choose a file of 20 MB or less.')
    expect(asked).toEqual([1024, 20 * 1024 * 1024])
  })

  test('tells every other failure alike, so it is no way to learn what is on the network', async () => {
    const all = await Promise.all([
      fetched({}, 'https://a.test/x', failing(new FetchPublicError('address', '10.0.0.5'))),
      fetched({}, 'https://a.test/x', failing(new FetchPublicError('redirect', 'to 10.0.0.5'))),
      fetched({}, 'https://a.test/x', failing(new Error('ECONNREFUSED 10.0.0.5'))),
      fetched({}, 'https://a.test/x', answering(PNG, 'image/png', 404)),
    ])

    expect(new Set(all)).toEqual(new Set([english.addressNotFetched]))
  })
})

describe('in a panel', () => {
  let panels = 0

  const shop = (fromUrl: boolean, authorize = () => true) => {
    const path = `/address-${++panels}`

    definePanel({
      theme,
      path,
      authorize,
      resources: [
        defineResource<{ id: number; cover: string }>()({
          name: 'products',
          key: 'id',
          title: 'cover',
          source: memorySource([{ id: 1, cover: '' }], 'id', (id, values: { cover: string }) => ({ id, ...values })),
          table: (col) => [col.text('cover')],
          form: z.object({ cover: z.string() }),
          fields: { cover: { type: 'image', storage, fromUrl } },
        }),
      ],
    })

    return (address: string, field = 'cover', id: string | null = null) =>
      fetchRecordUpload(path, 'products', id, { field, block: null, address }).then(
        (data) => data,
        (error: Error & { errors?: Record<string, string[]> }) => error.errors?.file?.[0] ?? error.message,
      )
  }

  test('reaches no private address, nor anything that is not https', async () => {
    const ask = shop(true)

    for (const address of [
      'https://127.0.0.1/x.png',
      'https://localhost/x.png',
      'https://[::1]/x.png',
      'http://example.com/x.png',
      'file:///etc/passwd',
      'nonsense',
    ])
      expect(await ask(address)).toBe(english.addressNotFetched)
  })

  test('is for whoever may save the form, and a field that says fromUrl', async () => {
    const address = 'https://127.0.0.1/x.png'

    expect(await shop(true, () => false)(address)).not.toBe(english.addressNotFetched)
    expect(await shop(true)(address, 'cover', '99')).toContain('no products 99 here')
    expect(await shop(true)(address, 'id')).toContain('no field id that takes uploads')
    expect(await shop(false)(address)).toContain('does not say fromUrl')
  })
})

describe('the field', () => {
  test('fromUrl is for a file or image field, at the top or in a block', () => {
    expect(() => fieldsOf(z.object({ a: z.string() }), { a: { fromUrl: true } })).toThrow(
      'fromUrl is for a file or image field, and a is a text field',
    )

    const hero = defineBlock({
      name: 'hero',
      form: z.object({ image: z.url() }),
      fields: { image: { type: 'image', storage, fromUrl: true } },
      render: () => null,
    })

    expect(takesAddress(fieldsOf(z.object({ body: z.array(z.any()) }), { body: { blocks: [hero] } }))).toBe(true)
    expect(takesAddress([fieldOf({ type: 'image', storage })])).toBe(false)
  })

  test('offers an address only where the form has the server to ask: not in a public form', () => {
    const draw = (uploads: Partial<UploadActions> | null) =>
      renderToStaticMarkup(
        <Uploads value={uploads as UploadActions | null}>
          <FileControl id="c" field={fieldOf({ type: 'image', storage, fromUrl: true })} value="" invalid={false} />
        </Uploads>,
      )

    expect(draw({ fetch: async () => ({}) })).toContain(english.fromAddress)
    expect(draw({})).not.toContain(english.fromAddress)
    expect(draw(null)).not.toContain(english.fromAddress)
  })
})
