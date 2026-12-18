// Uploads that go straight to storage: the app signs, the browser sends, the
// form posts a token, and the save claims the key in it. What is tested is
// what press adds between the app's two functions - that a file the field
// does not take is never signed for, and that a key can only be claimed by
// the field, form and tenant it was signed for - and that a storage with no
// presign works as it did.

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ActionValidationError } from '@rsc-kit/core/action'
import * as z from 'zod'
import { definePanel } from '../src/admin/panel'
import { defineBlock } from '../src/blocks'
import { defineBlueprint } from '../src/forms/blueprint'
import { memorySource } from '../src/memory'
import { defineResource, fieldsOf, parse } from '../src/resource'
import type { ClaimContext, PresignContext, SignedUpload, Storage } from '../src/uploads'
import { keyIn } from '../src/uploading'
import { FileControl } from '../src/shadcn/field-file'
import { FieldList } from '../src/shadcn/fields'
import { shadcn } from '../src/shadcn'
import { keepFormUpload, keepRecordUpload, saveRecord, signFormUpload, signRecordUpload, submitForm } from './acting'
import { theme } from './theme'

const bucket = (options: { put?: boolean } = {}) => {
  const signed: PresignContext[] = []
  const claimed: [string, ClaimContext][] = []
  const removed: string[] = []
  const storage: Storage = {
    presign(file) {
      signed.push(file)

      return {
        url: `https://bucket.test/tmp/${signed.length}?sig=x`,
        key: `tmp/${signed.length}`,
        headers: { Host: ['bucket.test'], 'x-amz-acl': ['private'] },
      }
    },
    async claim(key, context) {
      claimed.push([key, context])

      return `https://cdn.test/${key.slice(4)}`
    },
    async remove(url) {
      removed.push(url)
    },
    ...(options.put ? { put: async (file: File) => `https://cdn.test/put-${file.name}` } : {}),
  }

  return { storage, signed, claimed, removed }
}

const png = (name = 'a.png') =>
  new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], name, { type: 'image/png' })
const ask = (field: string, over: object = {}) => ({
  field,
  block: null,
  name: 'a.png',
  type: 'image/png',
  size: 10,
  ...over,
})
const post = (entries: Record<string, string | File>) => {
  const data = new FormData()

  for (const [name, value] of Object.entries(entries)) data.set(name, value)

  return data
}

type Product = { id: number; name: string; cover: string; thumb?: string; body?: unknown[] }

let panels = 0

/** A panel of products, and what it saved. */
function shop(
  storage: Storage,
  {
    authorize = () => true,
    fail = false,
    tenant = 'acme',
  }: { authorize?: () => boolean; fail?: boolean; tenant?: string } = {},
) {
  const path = `/direct-${++panels}`
  const visitor = { tenant }
  const hero = defineBlock({
    name: 'hero',
    form: z.object({ image: z.url() }),
    fields: { image: { type: 'image', storage } },
    render: () => null,
  })
  const form = z.object({
    name: z.string().min(2),
    cover: z.url(),
    thumb: z.url().optional(),
    body: z.array(z.any()).optional(),
  })
  const saved: Record<string, unknown>[] = []
  const source = memorySource<Product, z.infer<typeof form>>(
    [{ id: 1, name: 'Lamp', cover: 'https://cdn.test/old' }],
    'id',
    (id, values) => ({ id, ...values }),
  )
  const resource = defineResource<Product>()({
    name: 'products',
    key: 'id',
    title: 'name',
    source: {
      ...source,
      create: async (values: any) => {
        if (fail) throw new Error('the database is down')
        saved.push(values)

        return { id: 2, ...values }
      },
      update: async (_: string, values: any) => {
        saved.push(values)

        return { id: 1, ...values }
      },
    },
    table: (col) => [col.text('name')],
    form,
    fields: {
      cover: { type: 'image', storage, maxSize: 100 },
      thumb: { type: 'image', storage },
      body: { blocks: [hero] },
    },
  })

  definePanel({
    theme,
    path,
    resources: [resource],
    authorize,
    tenancy: {
      tenants: () => [
        { id: 'acme', name: 'Acme' },
        { id: 'globex', name: 'Globex' },
      ],
      current: () => ({ id: visitor.tenant, name: visitor.tenant }),
      switch: () => {},
    },
  })

  const sign = async (request: ReturnType<typeof ask>, id: string | null = null) =>
    (await signRecordUpload(path, 'products', id, request)) as NonNullable<SignedUpload>
  // A save redirects once it is done: what it saved is what says it happened.
  const save = (entries: Record<string, string | File>, id: string | null = null) =>
    saveRecord(path, 'products', id, post(entries)).then(
      () => null,
      (error: unknown) => error as Error & { errors?: Record<string, string[]> },
    )

  return { path, saved, sign, save, visitor }
}

const refusal = (error: unknown) => (error as ActionValidationError).errors as Record<string, string[]>

describe('a storage', () => {
  const define = (storage: object) => () =>
    fieldsOf(z.object({ cover: z.url() }), { cover: { type: 'image', storage: storage as Storage } })

  test('is refused at startup when it could not keep a file', () => {
    expect(define({})).toThrow('needs put, or presign and claim')
    expect(define({ presign: () => {} })).toThrow('presign and no claim')
    expect(define({ put: () => {}, claim: () => {} })).toThrow('claim and no presign')
  })

  test('says to the browser only that uploads go straight there', () => {
    const fields = define(bucket().storage)()

    expect(fields[0]!.direct).toBe(true)
    expect(JSON.parse(JSON.stringify(fields))).toEqual(fields)
    expect(define({ put: async () => '' })()[0]!.direct).toBeUndefined()
  })
})

describe('signing an upload', () => {
  test("hands the app the file and the field's limits, and the browser what it may send", async () => {
    const { storage, signed } = bucket()
    const answer = await shop(storage).sign(ask('cover'), '1')

    expect(signed).toEqual([
      {
        field: 'cover',
        tenant: { id: 'acme', name: 'acme' },
        record: '1',
        name: 'a.png',
        type: 'image/png',
        size: 10,
        accept: expect.stringContaining('image/png'),
        maxSize: 100,
      },
    ])
    // Host is the url's, and a browser refuses to set it; Laravel's lists are joined.
    expect(answer.to).toEqual({
      url: 'https://bucket.test/tmp/1?sig=x',
      method: 'PUT',
      headers: { 'x-amz-acl': 'private' },
    })
  })

  test('is refused for a file the field does not take, before the app is asked', async () => {
    const { storage, signed } = bucket()
    const { sign } = shop(storage)

    expect(refusal(await sign(ask('cover', { type: 'image/svg+xml' })).catch((error) => error))).toEqual({
      file: ['Choose a PNG, JPEG, WebP, GIF or AVIF image.'],
    })
    expect(refusal(await sign(ask('cover', { size: 101 })).catch((error) => error))).toEqual({
      file: ['Choose a file of 100 bytes or less.'],
    })
    expect(signed).toEqual([])
  })

  test('is for a visitor who may save the form, and a field that takes uploads', async () => {
    const { storage, signed } = bucket()

    await expect(shop(storage, { authorize: () => false }).sign(ask('cover'))).rejects.toThrow()
    await expect(shop(storage).sign(ask('name'))).rejects.toThrow('no field name that takes uploads')
    await expect(shop(storage).sign(ask('cover'), '99')).rejects.toThrow('no products 99 here')
    expect(signed).toEqual([])
  })

  test("a POST policy's fields ride along, and it is a POST", async () => {
    const answer = await shop({
      presign: () => ({ url: 'https://b.test', key: 'k', fields: { policy: 'p' } }),
      claim: async () => '',
    }).sign(ask('cover'))

    expect(answer.to).toEqual({ url: 'https://b.test', method: 'POST', fields: { policy: 'p' } })
  })
})

describe('saving one', () => {
  test('claims the key and saves what the app answered', async () => {
    const { storage, claimed } = bucket()
    const { sign, save, saved } = shop(storage)
    const { token } = await sign(ask('cover'), '1')

    await save({ name: 'Lamp', cover: token }, '1')

    expect(saved).toMatchObject([{ name: 'Lamp', cover: 'https://cdn.test/1' }])
    expect(claimed).toEqual([
      [
        'tmp/1',
        { field: 'cover', tenant: { id: 'acme', name: 'acme' }, record: '1', accept: expect.any(String), maxSize: 100 },
      ],
    ])
  })

  test('claims nothing when the rest of the form is refused', async () => {
    const { storage, claimed } = bucket()
    const { sign, save, saved } = shop(storage)
    const { token } = await sign(ask('cover'))

    expect(Object.keys(refusal(await save({ name: 'L', cover: token })))).toEqual(['name'])
    expect(claimed).toEqual([])
    expect(saved).toEqual([])
  })

  test('the same token saves again after a save that failed, whose file was taken back', async () => {
    const { storage, claimed, removed } = bucket()
    const broken = shop(storage, { fail: true })
    const { token } = await broken.sign(ask('cover'))

    await broken.save({ name: 'Lamp', cover: token })
    expect(removed).toEqual(['https://cdn.test/1'])

    await broken.save({ name: 'Lamp', cover: token })
    expect(claimed).toHaveLength(2)
  })

  test('refuses a key signed for another field, another form, another tenant, or nobody', async () => {
    const { storage, claimed } = bucket()
    const here = shop(storage)
    const elsewhere = shop(storage)
    const expired = { cover: ['That upload has expired. Choose the file again.'] }
    const { token } = await here.sign(ask('cover'))
    const thumb = (await here.sign(ask('thumb'))).token

    expect(refusal(await here.save({ name: 'Lamp', cover: thumb }))).toEqual(expired)
    expect(refusal(await elsewhere.save({ name: 'Lamp', cover: token }))).toEqual(expired)
    expect(refusal(await here.save({ name: 'Lamp', cover: token.replace('tmp/1', 'tmp/9') }))).toEqual(expired)
    expect(refusal(await here.save({ name: 'Lamp', cover: 'press-upload:forged' }))).toEqual(expired)

    here.visitor.tenant = 'globex'
    expect(refusal(await here.save({ name: 'Lamp', cover: token }))).toEqual(expired)
    expect(claimed).toEqual([])
  })

  test('refuses one a day old', async () => {
    const { storage } = bucket()
    const { sign, path } = shop(storage)
    const { token } = await sign(ask('cover'))
    const scope = { form: `panel:${path}/products`, tenant: { id: 'acme', name: 'Acme' }, record: null }

    expect(await keyIn(token, 'cover', scope)).toBe('tmp/1')
    expect(await keyIn(token, 'cover', scope, Date.now() + 25 * 60 * 60 * 1000)).toBeNull()
  })

  test('a claim that refuses the file says so under the field', async () => {
    const storage: Storage = {
      presign: () => ({ url: 'https://b.test', key: 'k' }),
      claim: async (_, { field }) => {
        throw new ActionValidationError({ [field]: ['That is not a picture.'] })
      },
    }
    const { sign, save } = shop(storage)

    expect(refusal(await save({ name: 'Lamp', cover: (await sign(ask('cover'))).token }))).toEqual({
      cover: ['That is not a picture.'],
    })
  })

  test('in a block, wherever the block was moved to since', async () => {
    const { storage, claimed } = bucket()
    const { sign, save, saved } = shop(storage)
    const { token } = await sign(ask('body.0.image', { block: 'hero' }), '1')

    await save(
      {
        name: 'Lamp',
        cover: 'https://cdn.test/old',
        'body.0.type': 'hero',
        'body.0.image': token,
        'body.1.type': 'hero',
        'body.1.image': token,
      },
      '1',
    )

    expect(saved[0]!.body).toEqual([
      { type: 'hero', data: { image: 'https://cdn.test/1' } },
      { type: 'hero', data: { image: 'https://cdn.test/1' } },
    ])
    expect(claimed.map(([, context]) => context.field)).toEqual(['body.0.image', 'body.1.image'])
  })
})

describe('without JavaScript', () => {
  test('the file comes with the form and goes to put', async () => {
    const { save, saved } = shop(bucket({ put: true }).storage)

    await save({ name: 'Lamp', cover: png() })

    expect(saved).toMatchObject([{ name: 'Lamp', cover: 'https://cdn.test/put-a.png' }])
  })

  test('with no put it is refused under the field, saying why', async () => {
    const { save } = shop(bucket().storage)

    expect(refusal(await save({ name: 'Lamp', cover: png() }))).toEqual({
      cover: ['Uploading here needs JavaScript. Turn it on and choose the file again.'],
    })
  })

  test('the control is an ordinary file input until a file is sent', () => {
    const [field] = fieldsOf(z.object({ cover: z.url() }), {
      cover: { type: 'image', storage: bucket({ put: true }).storage },
    })
    const html = renderToStaticMarkup(
      <FileControl id="x" field={field!} value="https://cdn.test/old" invalid={false} />,
    )

    expect(html).toContain('name="cover" ')
    expect(html).toContain('type="file"')
    expect(html).toContain('<input type="hidden" name="cover" value="https://cdn.test/old"/>')
  })
})

describe("a custom field's upload", () => {
  const Editor = () => null
  const editor = (storage: Storage) => {
    const path = `/direct-custom-${++panels}`
    const form = z.object({ layout: z.any() })

    definePanel({
      theme,
      path,
      authorize: () => true,
      resources: [
        defineResource<{ id: number; layout: unknown }>()({
          name: 'pages',
          key: 'id',
          title: 'id',
          source: memorySource<{ id: number; layout: unknown }, z.infer<typeof form>>(
            [{ id: 1, layout: {} }],
            'id',
            (id, values) => ({ id, layout: values.layout }),
          ),
          table: (col) => [col.text('id')],
          form,
          fields: { layout: { type: 'custom', component: Editor, storage, maxSize: 100 } },
        }),
      ],
    })

    return path
  }

  test('is claimed as it lands, since the editor shows it before the save', async () => {
    const { storage, claimed } = bucket()
    const path = editor(storage)
    const { token } = (await signRecordUpload(path, 'pages', '1', ask('layout'))) as NonNullable<SignedUpload>

    expect(await keepRecordUpload(path, 'pages', '1', post({ field: 'layout', token }))).toEqual({
      url: 'https://cdn.test/1',
    })
    expect(claimed[0]![1]).toMatchObject({ field: 'layout', record: '1', maxSize: 100 })
    expect(
      refusal(
        await keepRecordUpload(path, 'pages', '1', post({ field: 'layout', token: 'press-upload:x.1.k' })).catch(
          (error) => error,
        ),
      ),
    ).toEqual({
      file: ['That upload has expired. Choose the file again.'],
    })
  })

  test('goes through the server for a storage with only put, checked by its bytes', async () => {
    const path = editor({ put: async (file, { record }) => `https://cdn.test/${record}/${file.name}` })

    expect(await signRecordUpload(path, 'pages', '1', ask('layout'))).toBeNull()
    expect(await keepRecordUpload(path, 'pages', '1', post({ field: 'layout', file: png() }))).toEqual({
      url: 'https://cdn.test/1/a.png',
    })

    const fake = new File(['<script>'], 'a.png', { type: 'image/png' })

    expect(
      refusal(
        await keepRecordUpload(path, 'pages', '1', post({ field: 'layout', file: fake })).catch((error) => error),
      ),
    ).toEqual({ file: ['That type of file is not accepted here.'] })
  })

  test("a file field's upload cannot be kept without its save", async () => {
    const { storage, claimed } = bucket({ put: true })
    const { path, sign } = shop(storage)
    const { token } = await sign(ask('cover'))

    await expect(keepRecordUpload(path, 'products', null, post({ field: 'cover', token }))).rejects.toThrow(
      'kept when its form is saved',
    )
    expect(claimed).toEqual([])
  })
})

describe('a form on a page', () => {
  test('uploads the same way, and a panel-only blueprint signs for nobody', async () => {
    const { storage, claimed } = bucket()
    const sent: unknown[] = []
    const form = z.object({ cv: z.url() })
    const fields = { cv: { type: 'file' as const, storage, accept: 'application/pdf' } }

    defineBlueprint({ name: 'direct-apply', theme: shadcn, form, fields, handle: (values) => void sent.push(values) })
    defineBlueprint({ name: 'direct-hidden', form, fields, handle: () => {} })

    const { token } = (await signFormUpload(
      'direct-apply',
      null,
      ask('cv', { name: 'cv.pdf', type: 'application/pdf' }),
    )) as NonNullable<SignedUpload>

    await submitForm('direct-apply', null, post({ cv: token }))

    expect(sent).toEqual([{ cv: 'https://cdn.test/1' }])
    expect(claimed[0]![1]).toMatchObject({ field: 'cv', tenant: null, record: null })
    await expect(signFormUpload('direct-hidden', null, ask('cv'))).rejects.toThrow('no form named direct-hidden')
    await expect(keepFormUpload('direct-hidden', null, post({ field: 'cv' }))).rejects.toThrow(
      'no form named direct-hidden',
    )
  })

  test("a token is refused by a parse() of the app's own that does not say which form it is", async () => {
    const { storage } = bucket()
    const { sign } = shop(storage)
    const schema = z.object({ cover: z.url() })
    const parsed = await parse(
      { schema, fields: fieldsOf(schema, { cover: { type: 'image', storage } }) },
      post({ cover: (await sign(ask('cover'))).token }),
      { current: null },
    )

    expect(parsed.ok).toBe(false)
  })
})

describe('a block that moves', () => {
  test('keeps its controls: their keys leave out the place it stands in', () => {
    const at = (base: string) => {
      const fields = ['image', 'alt'].map((name) => ({
        name: base + name,
        label: name,
        type: 'text' as const,
        required: false,
      }))

      let keys: unknown[] = []
      // FieldList reads the ids its form gives, so it is called inside a render.
      const Probe = () => {
        keys = FieldList({ fields: fields as never, values: {}, error: () => undefined, base }).map(
          (control) => control.key,
        )
        return null
      }

      renderToStaticMarkup(<Probe />)
      return keys
    }

    expect(at('body.0.')).toEqual(['image', 'alt'])
    expect(at('body.1.')).toEqual(at('body.0.'))
  })
})
