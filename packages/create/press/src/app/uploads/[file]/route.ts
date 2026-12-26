import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TYPES, UPLOADS } from '@/admin/uploads'

/** A file the panel stored. Each upload has a name of its own, so a browser may keep it for good. */
export async function GET(_request: Request, { params }: RouteContext<'/uploads/[file]'>) {
  const { file } = await params
  const [, extension] = /^[0-9a-f-]{36}\.(\w+)$/.exec(file) ?? []
  const type = extension && TYPES[extension]

  if (!type) return new Response('Not found', { status: 404 })

  try {
    return new Response(new Uint8Array(await readFile(join(UPLOADS, file))), {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    return new Response('Not found', { status: 404 })
  }
}
