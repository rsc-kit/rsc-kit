import { fieldErrors } from '@rsc-kit/core/action'
import { FetchPublicError, fetchPublic } from '@rsc-kit/core/fetch-public'
import { sniff } from '@rsc-kit/core/file-type'
import { format } from './admin/messages.js'
import type { Messages } from './admin/messages.js'
import { sizeOf } from './uploads.js'
import type { FetchedUpload } from './uploads.js'
import { refusalOf } from './uploading.js'
import type { UploadSlot, UploadWords } from './uploading.js'

/** The largest file fetched for a field with no maxSize: the server holds it whole on its way to the browser. */
const LARGEST = 20 * 1024 * 1024

/**
 * The file at an address someone pasted into a form, for their browser to
 * hold as if they had chosen it from their own disk. Only the server can ask:
 * another site's file is not a page's to read. Nothing is kept here - the
 * form then uploads it the way it does any other.
 *
 * Every way of not getting it is told alike, so the box is no way to learn
 * what answers on the server's own network.
 */
export async function fetchUpload(
  { field, path }: UploadSlot,
  address: string,
  words: UploadWords & Pick<Messages, 'addressNotFetched'>,
  get: typeof fetchPublic = fetchPublic,
): Promise<FetchedUpload | ReturnType<typeof fieldErrors>> {
  if (!field.fromUrl) throw new Error(`[press] ${path} takes no address: its field does not say fromUrl`)

  const refused = (why: string) => fieldErrors({ file: [why] })
  const maxBytes = Math.min(field.maxSize ?? LARGEST, LARGEST)
  let response: Response

  try {
    // Named, since many a site turns away a request that says nothing of itself.
    response = await get(address.trim(), {
      maxBytes,
      timeout: 20_000,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; rsc-kit press)' },
    })
  } catch (error) {
    return refused(
      error instanceof FetchPublicError && error.code === 'size'
        ? format(words.fileTooLarge, { size: sizeOf(maxBytes) })
        : words.addressNotFetched,
    )
  }

  if (!response.ok) return refused(words.addressNotFetched)

  const bytes = await response.blob()
  // What it is by its bytes, where they say: many a picture is served as application/octet-stream.
  const inside = await sniff(bytes)
  const type = inside ?? (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  const file = new File([bytes], nameOf(new URL(address.trim()), inside), { type })
  const why = await refusalOf(field, file, words)

  return why === null ? { file: new Blob([bytes], { type }), name: file.name } : refused(why)
}

/** The address's last part, given the ending of what the file is when it has none: /photos/42 as 42.png. */
function nameOf({ pathname }: URL, type: string | null): string {
  const last = pathname.split('/').filter(Boolean).pop() ?? 'file'
  let name = last

  try {
    name = decodeURIComponent(last)
  } catch {
    // Not percent-encoding: the name as it is written.
  }

  // An encoded slash is not a folder.
  name = name.replace(/[/\\]/g, '-').slice(-200)

  return type && !/\.[a-z\d]{1,5}$/i.test(name) ? `${name}.${type.split('/')[1]}` : name
}
