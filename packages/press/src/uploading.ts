import { fieldErrors } from '@rsc-kit/core/action'
import { signFor, verifyFor } from '@rsc-kit/core/changed'
import { format } from './admin/messages.js'
import type { Messages } from './admin/messages.js'
import type { Field, Tenant } from './resource.js'
import { accepts, named, sizeOf } from './uploads.js'
import type { ClaimContext, KeptUpload, SignedUpload, Storage, UploadRequest } from './uploads.js'

// Uploads that do not arrive with the form. The app signs and claims; what
// press adds is the token between the two - the key presign answered, signed
// for one field of one form and one tenant - so a save cannot claim a key
// that was handed to somebody else, or to nobody.

/** What an upload is refused with: a panel's messages, or English. */
export type UploadWords = Pick<
  Messages,
  'chooseFile' | 'chooseImage' | 'fileNotAccepted' | 'fileTooLarge' | 'uploadExpired' | 'uploadNeedsScript'
>

/** A field that takes uploads, found by the name its form posts. */
export interface UploadSlot {
  field: Field
  storage: Storage
  /** `cover`, or `content.2.image`. */
  path: string
  /** The same wherever its block stands - `content/hero/image` - since a block can be moved between the upload and the save. */
  place: string
}

/** Whose upload it is: the form, the tenant, the record. */
export interface UploadScope {
  form: string
  tenant: Tenant | null
  record: string | null
}

const PURPOSE = 'press-upload'
const PREFIX = 'press-upload:'

/** How long after it was chosen a file can still be saved. A day: a form is left open over lunch, not over a weekend. */
const VALID_MS = 24 * 60 * 60 * 1000

/** Whether a posted value is an upload's token, rather than the value a field already had. */
export function isToken(value: string): boolean {
  return value.startsWith(PREFIX)
}

const signed = (key: string, expires: number, place: string, scope: UploadScope) =>
  JSON.stringify([key, expires, place, scope.form, scope.tenant?.id ?? null])

async function tokenFor(key: string, place: string, scope: UploadScope): Promise<string> {
  const expires = Date.now() + VALID_MS

  return `${PREFIX}${await signFor(PURPOSE, signed(key, expires, place, scope))}.${expires}.${key}`
}

/** The key in a token, or null: not press's, for another field, form or tenant, or too old. */
export async function keyIn(token: string, place: string, scope: UploadScope, now = Date.now()): Promise<string | null> {
  const parts = /^press-upload:([\w-]+)\.(\d{1,16})\.([\s\S]+)$/.exec(token)

  if (!parts) return null

  const [, signature, expires, key] = parts as unknown as [string, string, string, string]

  if (Number(expires) < now) return null

  return (await verifyFor(PURPOSE, signed(key, Number(expires), place, scope), signature)) ? key : null
}

/** What claim() is told beside the key. */
export function claiming(field: Field, path: string, scope: Omit<UploadScope, 'form'>): ClaimContext {
  return {
    field: path,
    tenant: scope.tenant,
    record: scope.record,
    ...(field.accept === undefined ? {} : { accept: field.accept }),
    ...(field.maxSize === undefined ? {} : { maxSize: field.maxSize }),
  }
}

const tooLarge = (field: Field, size: number, words: UploadWords): string | null =>
  field.maxSize !== undefined && size > field.maxSize ? format(words.fileTooLarge, { size: sizeOf(field.maxSize) }) : null

/** A file of a type the field does not take, said for an image field as an image. */
export const wrongType = (field: Field, words: UploadWords): string => (field.type === 'image' ? words.chooseImage : words.fileNotAccepted)

/** Why a whole file is refused, or null. */
export async function refusalOf(field: Field, file: File, words: UploadWords): Promise<string | null> {
  return (await accepts(field.accept, file)) ? tooLarge(field, file.size, words) : wrongType(field, words)
}

/** An upload's target and the token the form posts for it. Null when the storage takes files through the server. */
export async function signUpload(slot: UploadSlot, request: UploadRequest, scope: UploadScope, words: UploadWords): Promise<SignedUpload | ReturnType<typeof fieldErrors>> {
  const { field, storage, path, place } = slot

  if (!storage.presign) return null

  const refused = named(field.accept, request) ? tooLarge(field, request.size, words) : wrongType(field, words)

  if (refused !== null) return fieldErrors({ file: [refused] })

  const to = await storage.presign({ ...claiming(field, path, scope), name: request.name, type: request.type, size: request.size })

  if (typeof to?.url !== 'string' || typeof to.key !== 'string' || to.key === '') {
    throw new Error(`[press] the storage of ${path} answered presign without a url and a key`)
  }

  // A signed request's host is the url's, and no browser lets a page set it.
  const headers = Object.entries(to.headers ?? {}).flatMap(([name, value]): [string, string][] =>
    name.toLowerCase() === 'host' ? [] : [[name, Array.isArray(value) ? value.join(', ') : value]],
  )

  return {
    to: {
      url: to.url,
      method: to.method ?? (to.fields ? 'POST' : 'PUT'),
      ...(headers.length > 0 ? { headers: Object.fromEntries(headers) } : {}),
      ...(to.fields ? { fields: to.fields } : {}),
    },
    token: await tokenFor(to.key, place, scope),
  }
}

/**
 * A custom field's upload, kept as it is made: its editor shows the picture
 * before the form is saved, and its value is the app's own JSON, where press
 * cannot find a key to claim later.
 */
export async function keepUpload(slot: UploadSlot, form: FormData, scope: UploadScope, words: UploadWords): Promise<KeptUpload | ReturnType<typeof fieldErrors>> {
  const { field, storage, path, place } = slot

  // A file field's upload is kept by the save, once the rest of the form passes.
  if (field.type !== 'custom') throw new Error(`[press] ${path} is kept when its form is saved`)

  const token = form.get('token')

  if (typeof token === 'string' && storage.claim) {
    const key = await keyIn(token, place, scope)

    return key === null ? fieldErrors({ file: [words.uploadExpired] }) : { url: await storage.claim(key, claiming(field, path, scope)) }
  }

  const file = form.get('file')

  if (!(file instanceof Blob) || !storage.put) return fieldErrors({ file: [words.chooseFile] })

  const refused = await refusalOf(field, file as File, words)

  if (refused !== null) return fieldErrors({ file: [refused] })

  return { url: await storage.put(file as File, { field: path, tenant: scope.tenant, record: scope.record }) }
}
