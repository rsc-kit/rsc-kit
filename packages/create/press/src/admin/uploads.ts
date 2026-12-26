import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { ActionValidationError } from '@rsc-kit/core/action'
import { sniff } from '@rsc-kit/core/file-type'
import type { Storage } from '@rsc-kit/press'

/** Where uploads are kept: beside the database, on a disk that outlives a deploy. */
export const UPLOADS = resolve('storage/uploads')

/** What is stored, and what it is served as. Anything else is refused. */
export const TYPES: Record<string, string> = {
  avif: 'image/avif',
  gif: 'image/gif',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
}

/**
 * Files on this server's disk, served by src/app/uploads/[file]/route.ts. For
 * a bucket, put writes there and answers its url:
 * https://docs.rsc-kit.dev/guides/admin/uploads/
 */
export const uploads: Storage = {
  async put(file, { field }) {
    // What the bytes are, not what the browser called them.
    const type = await sniff(file)
    const extension = Object.keys(TYPES).find((name) => TYPES[name] === type)

    if (!extension) throw new ActionValidationError({ [field]: ['Choose a PNG, JPEG, WebP, AVIF or GIF.'] })

    const name = `${crypto.randomUUID()}.${extension}`

    await mkdir(UPLOADS, { recursive: true })
    await writeFile(join(UPLOADS, name), new Uint8Array(await file.arrayBuffer()))

    return `/uploads/${name}`
  },
  async remove(url) {
    // The sample's own pictures are in public/, and stay there.
    if (!url.startsWith('/uploads/')) return

    await unlink(join(UPLOADS, url.slice('/uploads/'.length)))
  },
}
