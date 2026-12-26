import { createActionClient } from '@rsc-kit/core/action'
import type { StandardSchemaV1 } from '@rsc-kit/core/standardSchema'
import { WrittenError } from './resource.js'
import type { ChoicesAsked } from './resource.js'
import type { IdentityWays } from './auth/contract.js'
import type { AddressRequest, UploadRequest } from './uploads.js'

/**
 * Press's own action client. Every action press exports is built on it, and
 * declared: guarded where a panel's checks run first (admin/actions.ts), or
 * public where anyone may call it - a public form, signing yourself out.
 */
export const pressAction = createActionClient({
  // What failed is said in the server's log, where whoever runs the panel
  // looks; the browser is told press's own messages - written to be read,
  // naming only what the request named - and nothing about anything else.
  //
  // A save written and then failed is said as one: the record is there, and
  // an editor told only that something went wrong saves it again.
  onError: (error) => {
    console.error(error)

    if (error instanceof Error && error.message.startsWith('[')) return error.message
    if (error instanceof WrittenError) return 'Saved, but something failed after it. Reload before saving again.'

    return 'Something went wrong.'
  },
})

type Kind = 'string' | 'string?' | 'strings'
type Of<K extends Kind> = K extends 'string' ? string : K extends 'string?' ? string | null : string[]
type Tuple<K extends readonly Kind[]> = { [I in keyof K]: K[I] extends Kind ? Of<K[I]> : never }

/**
 * The arguments a page binds - `save.bind(null, path, name, id)` - checked
 * by position. A string, a string or null, a list of strings: what press's
 * pages bind and its tables send. One that does not fit is a page out of
 * date or a hand-made request, refused before any check or body runs.
 */
export function args<const K extends readonly Kind[]>(...kinds: K): StandardSchemaV1<Tuple<K>, Tuple<K>> {
  const fits = (kind: Kind, value: unknown) =>
    kind === 'string'
      ? typeof value === 'string'
      : kind === 'string?'
        ? value === null || typeof value === 'string'
        : Array.isArray(value) && value.every((item) => typeof item === 'string')

  return {
    '~standard': {
      version: 1,
      vendor: 'press',
      validate: (value) =>
        Array.isArray(value) && value.length === kinds.length && kinds.every((kind, i) => fits(kind, value[i]))
          ? { value: value as unknown as Tuple<K> }
          : { issues: [{ message: 'This page is out of date. Reload it and try again.' }] },
    },
  }
}

/** What an action refuses with when it asks who the visitor is first: the ways they may say. */
export interface IdentityAsked {
  confirmIdentity: IdentityWays
}

/** Checked as every refusal's data is; it is press's own, so there is nothing to correct in it. */
export const identityAsked: StandardSchemaV1<IdentityAsked, IdentityAsked> = {
  '~standard': { version: 1, vendor: 'press', validate: (value) => ({ value: value as IdentityAsked }) },
}

/** What a save is refused with when the record changed since its form was opened: the version it is at now. */
export interface RecordChanged {
  changed: { version: string }
}

/** What saving a record may be refused with: press's own too. */
export const saveRefused: StandardSchemaV1<IdentityAsked | RecordChanged, IdentityAsked | RecordChanged> = {
  '~standard': {
    version: 1,
    vendor: 'press',
    validate: (value) => ({ value: value as IdentityAsked | RecordChanged }),
  },
}

/** What a form's control sends to have an upload signed. */
export const uploadRequest: StandardSchemaV1<UploadRequest, UploadRequest> = {
  '~standard': {
    version: 1,
    vendor: 'press',
    validate: (value) => {
      const {
        field,
        block = null,
        name,
        type,
        size,
      } = (typeof value === 'object' && value !== null ? value : {}) as Partial<UploadRequest>
      const fits =
        [field, name, type].every((part) => typeof part === 'string' && part.length <= 1024) &&
        (block === null || typeof block === 'string') &&
        Number.isSafeInteger(size) &&
        size! >= 0

      return fits
        ? { value: { field, block, name, type, size } as UploadRequest }
        : { issues: [{ message: 'This page is out of date. Reload it and try again.' }] }
    },
  },
}

/** What a file's control sends to have an address fetched. */
export const addressRequest: StandardSchemaV1<AddressRequest, AddressRequest> = {
  '~standard': {
    version: 1,
    vendor: 'press',
    validate: (value) => {
      const {
        field,
        block = null,
        address,
      } = (typeof value === 'object' && value !== null ? value : {}) as Partial<AddressRequest>
      const fits =
        typeof field === 'string' &&
        field.length <= 1024 &&
        (block === null || typeof block === 'string') &&
        typeof address === 'string' &&
        address.length <= 4096

      return fits
        ? { value: { field, block, address } as AddressRequest }
        : { issues: [{ message: 'This page is out of date. Reload it and try again.' }] }
    },
  },
}

/** What a relation's control sends to have its rows searched. */
export const choicesAsked: StandardSchemaV1<ChoicesAsked, ChoicesAsked> = {
  '~standard': {
    version: 1,
    vendor: 'press',
    validate: (value) => {
      const asked = value as Partial<ChoicesAsked> | null
      const texts = (list: unknown) =>
        Array.isArray(list) && list.length <= 100 && list.every((one) => typeof one === 'string')

      return typeof asked?.q === 'string' &&
        asked.q.length <= 200 &&
        texts(asked.values) &&
        texts(asked.picked) &&
        (asked.row === undefined || typeof asked.row === 'string')
        ? {
            value: {
              q: asked.q.trim(),
              values: asked.values!,
              picked: asked.picked!,
              ...(asked.row === undefined ? {} : { row: asked.row }),
            },
          }
        : { issues: [{ message: 'This page is out of date. Reload it and try again.' }] }
    },
  },
}

/** The one value sent after them: a row's id, a list of ids. */
export function one<K extends Kind>(kind: K): StandardSchemaV1<Of<K>, Of<K>> {
  const tuple = args(kind)

  return {
    '~standard': {
      version: 1,
      vendor: 'press',
      validate: (value) => {
        const checked = tuple['~standard'].validate([value]) as {
          value?: unknown[]
          issues?: readonly { message: string }[]
        }

        return checked.issues ? { issues: checked.issues } : { value: checked.value![0] as Of<K> }
      },
    },
  }
}
