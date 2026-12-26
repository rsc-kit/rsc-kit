/**
 * What a file is by its bytes, and whether an accept list takes it.
 *
 * A file's name and type are whatever its sender wrote: a page of HTML posted
 * as image/png, kept and served as sent, runs as the app. The first bytes of
 * the types worth serving say what they are, so those are what is asked.
 */

/**
 * The image formats a browser draws, as an accept list. Not SVG - an SVG is a document that can run script, and served from
 * the app's own origin it runs as the app. `image/*` does not take one either;
 * an upload that wants one says 'image/svg+xml' and serves it from somewhere
 * else.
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
 * The same for a file with no name to go by - an object already in a bucket, a
 * picture fetched from a url: its bytes, or the first 64 of them, against the
 * accept list.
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
 * signed for and sent straight to a bucket.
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
 * under it that the bytes can prove - `text/*`, `video/*`. For a field to say
 * when it is defined, since every upload to it would be refused.
 */
export function admitsNothing(accept: string): string[] {
  return accept
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.endsWith('/*') && ![...SIGNED_TYPES].some((type) => type.startsWith(token.slice(0, -1))))
}
