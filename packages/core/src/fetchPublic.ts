/**
 * Fetching an address somebody else chose - a picture to copy, a webhook to
 * call, a feed to read - without letting them reach the server's own network.
 *
 * A name says nothing about where it leads: `inside.example` can resolve to
 * 10.0.0.5, and one looked up first and fetched after can answer differently
 * the second time. So the address is checked by the lookup the connection
 * itself makes, and there is no gap between the check and the request.
 *
 * On a Worker the platform refuses private addresses itself, and has no lookup
 * to hand one to, so there the url is checked and its fetch does the rest.
 */

export interface FetchPublicOptions {
  method?: string
  headers?: HeadersInit
  body?: string | Uint8Array
  /** The most bytes the answer may be: 5 MB unless said. Past it, the request is stopped and refused. */
  maxBytes?: number
  /** How long the whole thing may take, the lookup, redirects and body included: 10 seconds unless said. */
  timeout?: number
  /** How many redirects to follow, each checked like the first address: 5 unless said, 0 refuses one. */
  redirects?: number
  signal?: AbortSignal
  /**
   * Which urls may be fetched, when not every public one or not only those:
   * `true` for a place you vouch for, wherever its name leads, `false` for none,
   * and 'public' for the usual checks. Asked again for each redirect.
   *
   *     allow: (url) => url.hostname === 'plugins.corp.example' || 'public'
   */
  allow?: FetchRule
}

export type FetchRule = (url: URL) => boolean | 'public'

/** Why an address was not fetched: `code` to branch on, a message for a log. */
export class FetchPublicError extends Error {
  readonly code: 'address' | 'redirect' | 'size' | 'encoding'

  constructor(code: FetchPublicError['code'], message: string) {
    super(message)
    this.name = 'FetchPublicError'
    this.code = code
  }
}

const v4 = (text: string): number[] | null => {
  const parts = text.split('.')

  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) < 256)) return null

  return parts.map(Number)
}

/** An IPv6 address as its eight groups, or null when it is not one. */
function v6(text: string): number[] | null {
  let url: URL

  // The url parser knows every spelling, and writes an embedded IPv4 as groups.
  try {
    url = new URL(`http://[${text}]`)
  } catch {
    return null
  }

  const [head, tail] = url.hostname.slice(1, -1).split('::')
  const groups = (part: string | undefined) => (part ? part.split(':').map((group) => parseInt(group, 16)) : [])
  const left = groups(head)
  const right = groups(tail)

  return tail === undefined ? left : [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right]
}

function publicV4([a, b, c]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127 || a! >= 224) return false
  if (a === 100 && b! >= 64 && b! < 128) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b! >= 16 && b! < 32) return false
  if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) return false
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false

  return !(a === 203 && b === 0 && c === 113)
}

/** Whether an IP address is one on the internet: not private, loopback, link-local, or kept for something else. */
export function isPublicAddress(address: string): boolean {
  const four = v4(address)

  if (four) return publicV4(four)

  const six = v6(address)

  if (!six) return false

  const [a, b] = six as [number, number]
  const embedded = () => publicV4([six[6]! >> 8, six[6]! & 255, six[7]! >> 8, six[7]! & 255])

  // An IPv4 address in IPv6's clothes, mapped or through NAT64, is judged as what it leads to.
  if (six.slice(0, 5).every((group) => group === 0) && six[5] === 0xffff) return embedded()
  if (a === 0x64 && b === 0xff9b && six.slice(2, 6).every((group) => group === 0)) return embedded()

  // 2000::/3 is all the internet has; in it, 2001::/23 is for protocols (Teredo
  // among them), 2002::/16 carries any IPv4, and two ranges are for examples.
  if (a < 0x2000 || a > 0x3fff) return false
  if (a === 0x2001 && (b < 0x200 || b === 0xdb8)) return false

  return a !== 0x2002 && !(a === 0x3fff && b < 0x1000)
}

/**
 * Whether a url could be a public one, by what it says alone: https, to a name
 * that is not this machine's or this network's. A rule for a form to check;
 * where the name leads is only known by asking, which fetchPublic() does.
 */
export function isPublicUrl(url: URL): boolean {
  if (url.protocol !== 'https:' || url.username || url.password) return false

  // A name may end in a dot - localhost. is localhost - and one with no dot
  // in it is a machine on this network, not a host on the internet.
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')

  if (/(^|\.)(localhost|local|internal)$/.test(host)) return false

  return host.includes('.') && !/^[\d.]+$/.test(host) && !host.includes(':')
}

type Lookup = (
  host: string,
  options: { all: true },
  done: (error: Error | null, found: { address: string; family: number }[]) => void,
) => void

/** What a test replaces: a server on this machine is exactly what the rules refuse. */
export interface Reach {
  url?: (url: URL) => boolean
  address?: (address: string) => boolean
  lookup?: Lookup
}

interface Answer {
  status: number
  headers: Headers
  body: AsyncIterable<Uint8Array>
  /** Whether a compressed body arrives unpacked, so it is counted as what it unpacks to. */
  unpacked: boolean
  stop: () => void
}

interface Sent {
  method: string
  headers: Headers
  body: string | Uint8Array | undefined
  signal: AbortSignal
}

const onWorkers = () => typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers'

async function* chunks(body: ReadableStream<Uint8Array> | null): AsyncIterable<Uint8Array> {
  const reader = body?.getReader()

  for (;;) {
    const read = await reader?.read()

    if (!read || read.done) return

    yield read.value
  }
}

async function platformFetch(url: URL, { method, headers, body, signal }: Sent): Promise<Answer> {
  const response = await fetch(url, { method, headers, body: body as BodyInit, signal, redirect: 'manual' })

  return {
    status: response.status,
    headers: response.headers,
    body: chunks(response.body),
    unpacked: true,
    stop: () => void response.body?.cancel().catch(() => {}),
  }
}

async function checkedRequest(
  url: URL,
  { method, headers, body, signal }: Sent,
  { address: isPublic = isPublicAddress, lookup }: Reach,
): Promise<Answer> {
  const [{ request }, dns] = await Promise.all([
    url.protocol === 'http:' ? import('node:http') : import('node:https'),
    import('node:dns'),
  ])
  const find = lookup ?? (dns.lookup as unknown as Lookup)

  return new Promise((resolve, reject) => {
    const sent = request(
      url,
      {
        method,
        headers: Object.fromEntries(headers),
        signal,
        // A connection of its own: a pooled one was opened by somebody who did not check.
        agent: false,
        lookup: (host, options, done) =>
          find(host, { all: true }, (error, found) => {
            if (error) return done(error, '', 0)

            // Every one it answered with: one public beside one private is not a public name.
            if (found.length === 0 || !found.every(({ address }) => isPublic(address)))
              return done(new FetchPublicError('address', `${host} does not lead to a public address`), '', 0)

            if (options.all) return done(null, found)

            done(null, found[0]!.address, found[0]!.family)
          }),
      },
      (response) => {
        const received = new Headers()

        for (let index = 0; index < response.rawHeaders.length; index += 2) {
          received.append(response.rawHeaders[index]!, response.rawHeaders[index + 1]!)
        }

        resolve({
          status: response.statusCode!,
          headers: received,
          body: response,
          unpacked: false,
          stop: () => void response.destroy(),
        })
      },
    )

    sent.on('error', reject)
    sent.end(body)
  })
}

/** The url an address is, refused as any other that may not be fetched when it is none. */
function parsed(address: string | URL, base?: URL): URL {
  try {
    return new URL(address, base)
  } catch {
    throw new FetchPublicError('address', base ? `${base.host} redirected to something not a url` : 'That is not a url')
  }
}

export async function fetchReaching(
  address: string | URL,
  options: FetchPublicOptions,
  reach: Reach = {},
): Promise<Response> {
  const { body, maxBytes = 5 * 1024 * 1024, timeout = 10_000, redirects = 5, allow = () => 'public' } = options
  const method = (options.method ?? 'GET').toUpperCase()
  const headers = new Headers(options.headers)
  const late = AbortSignal.timeout(timeout)
  const signal = options.signal ? AbortSignal.any([options.signal, late]) : late
  let url = parsed(address)

  // Asked for as it is: a small compressed answer can unpack to gigabytes.
  headers.set('accept-encoding', 'identity')

  if (body !== undefined) {
    headers.set(
      'content-length',
      String(typeof body === 'string' ? new TextEncoder().encode(body).length : body.length),
    )
  }

  for (let hop = 0; ; hop++) {
    const allowed = allow(url)

    // Only a literal true vouches: a promise is truthy, and would have let everything through.
    if (allowed !== true && (allowed !== 'public' || !(reach.url ?? isPublicUrl)(url)))
      throw new FetchPublicError('address', `${url.host} is not an address this may fetch`)

    signal.throwIfAborted()

    const sent = { method, headers, body, signal }
    const answer = await (
      onWorkers() || allowed === true ? platformFetch(url, sent) : checkedRequest(url, sent, reach)
    ).catch((error: unknown) => {
      // The reason it was stopped, a TimeoutError when it took too long, over the runtime's word for a stopped request.
      throw signal.aborted ? signal.reason : error
    })
    const location = [301, 302, 303, 307, 308].includes(answer.status) ? answer.headers.get('location') : null

    if (location !== null) {
      answer.stop()

      if (method !== 'GET' && method !== 'HEAD')
        throw new FetchPublicError('redirect', `${url.host} redirected a ${method}`)
      if (hop >= redirects)
        throw new FetchPublicError('redirect', `${url.host} redirected more than ${redirects} times`)

      const next = parsed(location, url)

      // What was meant for one host is not another's to read.
      if (next.origin !== url.origin) for (const name of ['authorization', 'cookie']) headers.delete(name)

      url = next
      continue
    }

    const tooLarge = () => {
      answer.stop()

      return new FetchPublicError('size', `${url.host} answered with more than ${maxBytes} bytes`)
    }

    if (method !== 'HEAD' && Number(answer.headers.get('content-length') ?? 0) > maxBytes) throw tooLarge()

    if ((answer.headers.get('content-encoding') ?? 'identity') !== 'identity' && !answer.unpacked) {
      answer.stop()

      throw new FetchPublicError('encoding', `${url.host} answered compressed, which was not asked for`)
    }

    const parts: Uint8Array[] = []
    let size = 0

    // Counted as it arrives: a length is only what the sender said.
    try {
      for await (const part of answer.body) {
        size += part.byteLength

        if (size > maxBytes) throw tooLarge()

        parts.push(part)
      }
    } catch (error) {
      throw signal.aborted ? signal.reason : error
    }

    const bytes = new Uint8Array(size)
    let at = 0

    for (const part of parts) {
      bytes.set(part, at)
      at += part.byteLength
    }

    const empty = [204, 205, 304].includes(answer.status)
    const response = new Response(empty ? null : bytes, { status: answer.status, headers: answer.headers })

    // Where it ended up, as a fetched response says it.
    Object.defineProperty(response, 'url', { value: url.href })

    return response
  }
}

/**
 * Fetch an https address a visitor gave, refusing one that leads to a private
 * network, answers with too much or takes too long.
 *
 *     const picture = await fetchPublic(input.url, { maxBytes: 2_000_000 })
 *
 * The answer is a Response already read whole. A refusal is a FetchPublicError;
 * running out of time is a TimeoutError, as it is with fetch.
 */
export function fetchPublic(address: string | URL, options: FetchPublicOptions = {}): Promise<Response> {
  return fetchReaching(address, options)
}
