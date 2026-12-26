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
 * database. A bucket (S3, R2, Bun.s3), a disk, another service: press calls these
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
   * after all: the source threw or refused a field once the file
   * was already kept. Without it such a file stays, for a sweep to find.
   */
  remove?(stored: string, context: StorageContext): Promise<void>
  presign?: undefined
  claim?: undefined
}

/** Uploads the browser sends straight to a url the app signed. */
export interface DirectStorage {
  /**
   * Where the browser sends the file: a url the app's bucket signed for one
   * upload. Asked as the file is chosen, for a name and size
   * the field takes. Sign a key of your own making, under a prefix a bucket
   * rule empties: a form may never be saved.
   */
  presign(file: PresignContext): Promise<PresignedUpload> | PresignedUpload
  /**
   * On save, what the record keeps for a key `presign` made: copy the object
   * out of the temporary prefix and answer its url. Press has checked that
   * the key is one it was given for this field and tenant, and not what was
   * sent to it - press never saw the bytes - so check them here, with
   * acceptsStored() of @rsc-kit/core/file-type. Refuse with an ActionValidationError under `field`.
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
  /** Headers the signature covers. A list is joined. */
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
  /** The file at an address someone pasted, fetched by the server. Left out where no field of the form takes one. */
  fetch?: (request: AddressRequest) => Promise<UploadResult<FetchedUpload>>
}

export interface AddressRequest {
  /** As the form posts it: `cover`, or `content.2.image`. */
  field: string
  /** The kind of block it is in, where it is in one. */
  block: string | null
  address: string
}

export interface FetchedUpload {
  file: Blob
  name: string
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
