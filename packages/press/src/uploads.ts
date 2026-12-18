import type { Tenant } from './resource.js'

/**
 * Where an upload is kept, and how it gets there - the app's choice:
 *
 *     { put }             through the server: the file arrives with the form
 *     { presign, claim }  straight to the bucket: the app signs a url, the
 *                         browser sends the file to it, the form posts its key
 *     all three           straight there, and through the server without JavaScript
 *
 * Press ships none of them - not a bucket, not a signature - as it ships no
 * database. A bucket (S3, R2, Bun.s3), a disk, a backend: press calls these
 * and nothing else.
 */
export type Storage = ServerStorage | DirectStorage

/** Uploads that come through the server, with the form. */
export interface ServerStorage {
  /**
   * Keeps the file, and answers what the record saves - usually the url it is
   * served from.
   *
   * The file has been checked against the field's accept and maxSize, and the
   * rest of the form has passed its schema, so a refused save does not leave
   * a file behind. Its name is the browser's word, and so is its type unless it
   * is one press can read from the file itself - PNG, JPEG, GIF, WebP, AVIF,
   * PDF - which has been checked against the bytes. Name what you keep
   * yourself, and serve it with a type from a list you chose.
   */
  put(file: File, context: StorageContext): Promise<string>
  /**
   * Takes back what `put` or `claim` answered, for a save that did not happen
   * after all: the source threw, or a backend refused a field once the file
   * was already kept. Without it such a file stays, for a sweep to find.
   */
  remove?(stored: string, context: StorageContext): Promise<void>
  presign?: undefined
  claim?: undefined
}

/** Uploads the browser sends straight to a url the app signed. */
export interface DirectStorage {
  /**
   * Where the browser sends the file: a url the app's bucket - or its backend
   * - signed for one upload. Asked as the file is chosen, for a name and size
   * the field takes. Sign a key of your own making, under a prefix a bucket
   * rule empties: a form may never be saved.
   */
  presign(file: PresignContext): Promise<PresignedUpload> | PresignedUpload
  /**
   * On save, what the record keeps for a key `presign` made: copy the object
   * out of the temporary prefix and answer its url. Press has checked that
   * the key is one it was given for this field and tenant, and not what was
   * sent to it - press never saw the bytes - so check them here, with
   * acceptsStored(). Refuse with an ActionValidationError under `field`.
   *
   * Copy rather than move: a save refused after this is sent again with the
   * same key.
   */
  claim(key: string, context: ClaimContext): Promise<string>
  /** Without JavaScript the file arrives with the form, and is kept here. Left out, such a form is refused under the field. */
  put?(file: File, context: StorageContext): Promise<string>
  remove?(stored: string, context: StorageContext): Promise<void>
}

export interface StorageContext {
  /** The field it was uploaded to: `cover`, or `content.2.image` inside a block. */
  field: string
  /** The tenant the visitor is working in; null outside a panel with tenants. */
  tenant: Tenant | null
  /** The key of the record being edited; null on a new one. */
  record: string | null
}

export interface ClaimContext extends StorageContext {
  /** The field's accept list and size limit, where it has them, to check the object against. */
  accept?: string
  maxSize?: number
}

/** A file about to be uploaded, as the browser describes it, and the field's limits. */
export interface PresignContext extends ClaimContext {
  name: string
  type: string
  size: number
}

export interface PresignedUpload {
  url: string
  /** What `claim` is given on save. Never shown as the file's url. */
  key: string
  /** PUT, with the file as the body - or POST when there are `fields`. */
  method?: 'PUT' | 'POST'
  /** Headers the signature covers. A list, as Laravel answers them, is joined. */
  headers?: Record<string, string | string[]>
  /** A POST policy's fields, sent as a form before the file. */
  fields?: Record<string, string>
}

/** What a form's controls ask of the server to upload a file themselves. */
export interface UploadActions {
  /** Signs an upload for a field whose storage has `presign`. */
  sign: (request: UploadRequest) => Promise<UploadResult<SignedUpload>>
  /** Keeps a custom field's file now rather than on save, and answers its url: `field`, `block`, and a `token` or a `file`. */
  keep: (form: FormData) => Promise<UploadResult<KeptUpload>>
}

export interface UploadRequest {
  /** As the form posts it: `cover`, or `content.2.image`. */
  field: string
  /** The kind of block it is in, where it is in one. */
  block: string | null
  name: string
  type: string
  size: number
}

/** Where to send the file; null for a storage with no `presign`, which takes it through the server. */
export type SignedUpload = {
  to: Required<Pick<PresignedUpload, 'url' | 'method'>> & {
    headers?: Record<string, string>
    fields?: Record<string, string>
  }
  token: string
} | null

export interface KeptUpload {
  url: string
}

export interface UploadResult<Data> {
  data?: Data
  validationErrors?: Record<string, string[] | undefined>
  serverError?: string
}

/**
 * What an image field takes unless it says otherwise: the formats a browser
 * draws. Not SVG - an SVG is a document that can run script, and served from
 * the app's own origin it runs as the app. `image/*` does not take one either;
 * a field that wants one says accept: 'image/svg+xml' and serves it from
 * somewhere else.
 */
export const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/gif,image/avif'

/** The types a file says about itself in its first bytes, by the extension that claims each. */
const SIGNED: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.pdf': 'application/pdf',
}

const SIGNED_TYPES = new Set(Object.values(SIGNED))

/**
 * What a file is by its first bytes, for the types that say: PNG, JPEG, GIF,
 * WebP, AVIF and PDF. Null for anything else - a CSV, a text file and an
 * HTML page have nothing to tell them apart by.
 */
export async function sniff(file: Blob): Promise<string | null> {
  const bytes = new Uint8Array(await file.slice(0, 64).arrayBuffer())
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte)

  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (text(0, 6) === 'GIF87a' || text(0, 6) === 'GIF89a') return 'image/gif'
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp'
  if (text(0, 5) === '%PDF-') return 'application/pdf'

  // An ISO media file names its brands in its first box: the major one, a
  // version, then every brand it is compatible with, four bytes each.
  if (text(4, 8) === 'ftyp') {
    const size = Math.min(bytes.length, ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0)

    for (let at = 8; at + 4 <= size; at += 4) {
      if (at !== 12 && (text(at, at + 4) === 'avif' || text(at, at + 4) === 'avis')) return 'image/avif'
    }
  }

  return null
}

/**
 * Whether a file is one the accept list names, as the attribute reads it:
 * types, `type/*`, and `.extensions`. The type and the name are whatever the
 * sender wrote, so a file that passes as a type its bytes can prove - an
 * image, a PDF - must be that inside: a page of HTML posted as image/png, or
 * named photo.png, is refused.
 *
 * A type named exactly, or an extension, with no signature - CSV, text, SVG -
 * is taken at its word: the list chose it. A wildcard is not a choice of every
 * type under it, and admits only the ones the bytes can prove: `image/*` takes
 * a PNG and not an SVG, which can run script; `text/*` takes nothing, since
 * text/html is under it too. Name such a type to take it.
 */
export async function accepts(accept: string | undefined, file: File): Promise<boolean> {
  if (!accept) return true

  const claims = claimsOf(accept, file)

  if (claims.length === 0) return false
  if (claims.includes(null)) return true

  const inside = await sniff(file)

  return claims.includes(inside)
}

/**
 * The same for an object already in the bucket, for `claim` to ask: its bytes,
 * or the first 64 of them, against the field's accept list.
 *
 * An object has no file name, and its type is whatever was sent with it, so
 * only the bytes are read. A type they prove - an image, a PDF - must be one
 * the list names. Bytes that prove nothing pass only where the list names a
 * type that has no signature: CSV, text, SVG. Then which of them it is stays
 * unknown, so serve it with a type you chose, never the one it was sent with.
 */
export async function acceptsStored(accept: string | undefined, file: Blob): Promise<boolean> {
  if (!accept) return true

  const inside = await sniff(file)

  return accept
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean)
    .some((token) => {
      if (token.endsWith('/*')) return inside !== null && inside.startsWith(token.slice(0, -1))

      return (token.startsWith('.') ? (SIGNED[token] ?? null) : SIGNED_TYPES.has(token) ? token : null) === inside
    })
}

/**
 * The same by name and type alone, before there are bytes to read: an upload
 * press signs for and never sees.
 */
export function named(accept: string | undefined, file: { name: string; type: string }): boolean {
  return !accept || claimsOf(accept, file).length > 0
}

/** What a file claims to be, for each part of the list it satisfies: a type its bytes can prove, or null for one they cannot. */
function claimsOf(accept: string, file: { name: string; type: string }): (string | null)[] {
  // Without its parameters: text/plain;charset=utf-8 is text/plain.
  const type = file.type.toLowerCase().split(';')[0]!.trim()
  const name = file.name.toLowerCase()

  return accept
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean)
    .flatMap((token) => {
      if (token.startsWith('.')) return name.endsWith(token) ? [SIGNED[token] ?? null] : []
      if (token.endsWith('/*')) return type.startsWith(token.slice(0, -1)) && SIGNED_TYPES.has(type) ? [type] : []

      return type === token ? [SIGNED_TYPES.has(type) ? type : null] : []
    })
}

/**
 * The parts of an accept list that can admit nothing: a wildcard with no type
 * under it that the bytes can prove - `text/*`, `video/*`. Said when the
 * field is defined, since every upload to it would be refused.
 */
export function admitsNothing(accept: string): string[] {
  return accept
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.endsWith('/*') && ![...SIGNED_TYPES].some((type) => type.startsWith(token.slice(0, -1))))
}

/**
 * The last part of a stored url, for a person to read: "report 2.pdf" from
 * .../report%202.pdf. A name that is not valid percent-encoding - 100%.pdf -
 * is shown as it is rather than thrown on.
 */
export function fileName(url: string): string {
  const last = url.split(/[?#]/)[0]!.split('/').filter(Boolean).pop() ?? url

  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

/** 2097152 as "2 MB": what a person reads a size limit as. */
export function sizeOf(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${+(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`

  return `${bytes} bytes`
}
