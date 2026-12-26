'use client'

import { createContext } from 'react'
import type { UploadActions, UploadResult } from '../uploads.js'

// Uploads a control makes itself, apart from the controls, so a form without
// one does not load their code to provide these.

/** The form's upload actions; null for one with no field that needs them. */
export const Uploads = createContext<UploadActions | null>(null)

/** The kind of block the controls below are in, which names their field to the server beside its place. */
export const BlockKind = createContext<string | null>(null)

/** Said to the visitor, under the field. Anything else thrown is not for them. */
export class UploadRefused extends Error {}

function answered<Data>(result: UploadResult<Data> | undefined, failed: string): Data {
  const refusal =
    result?.validationErrors?.file?.[0] ?? Object.values(result?.validationErrors ?? {})[0]?.[0] ?? result?.serverError

  if (refusal) throw new UploadRefused(refusal)
  if (result?.data === undefined) throw new UploadRefused(failed)

  return result.data
}

interface Chosen {
  /** As the form posts it: `cover`, or `content.2.image`. */
  field: string
  block: string | null
  file: File
  /** What the visitor is told when the bucket, or the network, refuses. */
  failed: string
  signal?: AbortSignal
}

/**
 * The file, sent straight to storage: signed by the app, then put there by
 * the browser. Answers the token the save claims it by, or null for a
 * storage that takes files through the server.
 */
export async function sendDirect(
  uploads: UploadActions,
  { field, block, file, failed, signal }: Chosen,
): Promise<string | null> {
  const signed = answered(
    await uploads.sign({ field, block, name: file.name, type: file.type, size: file.size }),
    failed,
  )

  if (signed === null) return null

  const { url, method, headers, fields } = signed.to
  let body: BodyInit = file

  if (fields) {
    const form = new FormData()

    for (const [name, value] of Object.entries(fields)) form.append(name, value)

    // Last: a bucket ignores whatever follows the file.
    form.append('file', file)
    body = form
  }

  const response = await fetch(url, {
    method,
    body,
    ...(headers ? { headers } : {}),
    ...(signal ? { signal } : {}),
  }).catch((error: unknown) => {
    if (!signal?.aborted)
      console.error(
        '[press] the upload was not sent: check that the bucket allows this origin (CORS), and connect-src if the app has a Content-Security-Policy',
        error,
      )

    throw new UploadRefused(failed)
  })

  if (!response.ok) {
    console.error(`[press] storage refused the upload: ${response.status}`)

    throw new UploadRefused(failed)
  }

  return signed.token
}

/** The file at an address, as the browser would have it had it been chosen. */
export async function fetchFrom(
  uploads: UploadActions,
  request: { field: string; block: string | null; address: string },
  failed: string,
): Promise<File> {
  const { file, name } = answered(await uploads.fetch!(request), failed)

  return new File([file], name, { type: file.type })
}

/** The file, kept now, and the url it is served from: a custom field's. */
export async function uploadNow(uploads: UploadActions, chosen: Chosen): Promise<{ url: string }> {
  const token = await sendDirect(uploads, chosen)
  const form = new FormData()

  form.set('field', chosen.field)
  if (chosen.block !== null) form.set('block', chosen.block)
  if (token === null) form.set('file', chosen.file)
  else form.set('token', token)

  return answered(await uploads.keep(form), chosen.failed)
}
