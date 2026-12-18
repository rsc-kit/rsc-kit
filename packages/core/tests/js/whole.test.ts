import { describe, expect, test } from 'bun:test'
import { withoutPayloadKey } from '../../src/js/payloadKey'
import { askedWithoutScript, noscriptRefresh, wantsWhole, withNoscriptRefresh } from '../../src/whole'

const TAG = noscriptRefresh('/reset-password/abc?email=a%40b.test')

/** A document written as React writes one: each flush's pieces in one task. */
function flushes(...flushes: string[][]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()

  return new ReadableStream({
    async start(controller) {
      for (const pieces of flushes) {
        for (const piece of pieces) controller.enqueue(encoder.encode(piece))

        await new Promise((resolve) => setTimeout(resolve, 5))
      }

      controller.close()
    },
  })
}

describe('a page for a browser that runs no script', () => {
  test("the tag names the page's own url, marked, and is read by nothing that runs script", () => {
    expect(TAG).toBe(
      `<noscript><meta http-equiv="refresh" content="0;url='/reset-password/abc?email=a%40b.test&amp;_nojs=1'"></noscript>`,
    )
  })

  test('a url cannot write its way out of the tag', () => {
    const tag = noscriptRefresh(`/search?q='"><script>alert(1)</script>`)

    expect(tag).not.toContain('<script>')
    expect(tag.match(/'/g)).toHaveLength(2)
    expect(tag.match(/"/g)).toHaveLength(4)
  })

  test('goes after the first flush when it left a boundary pending, never inside it', async () => {
    const html = await new Response(
      withNoscriptRefresh(
        flushes(
          ['<html><body><main><!--$?--><template id="B:0"></template><p>load', 'ing</p><!--/$--></main>'],
          ['<div hidden id="S:0">late</div>'],
        ),
        TAG,
      ),
    ).text()

    expect(html).toBe(
      `<html><body><main><!--$?--><template id="B:0"></template><p>loading</p><!--/$--></main>${TAG}<div hidden id="S:0">late</div>`,
    )
  })

  test('the first flush and the tag leave as one chunk, so a compressor flushes once for them', async () => {
    // Its own gap between flushes, long enough that a slow first run cannot
    // land the second flush before the tag is decided.
    const encoder = new TextEncoder()
    const source = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode('<body><!--$?-->'))
        controller.enqueue(encoder.encode('<i>wait</i><!--/$-->'))
        await new Promise((resolve) => setTimeout(resolve, 50))
        controller.enqueue(encoder.encode('late'))
        controller.close()
      },
    })
    const reader = withNoscriptRefresh(source, TAG).getReader()
    const decoder = new TextDecoder()
    const chunks: string[] = []

    while (true) {
      const { done, value } = await reader.read()

      if (done) break

      chunks.push(decoder.decode(value))
    }

    expect(chunks).toEqual([`<body><!--$?--><i>wait</i><!--/$-->${TAG}`, 'late'])
  })

  test("finds the mark when a flush's pieces split it", async () => {
    const html = await new Response(
      withNoscriptRefresh(flushes(['<body><!--$', '?--><i>wait</i><!--/$-->'], ['late']), TAG),
    ).text()

    expect(html).toContain(TAG)
  })

  test('is left off a page that was whole when its shell left: nothing to ask again for', async () => {
    const html = await new Response(
      withNoscriptRefresh(flushes(['<html><body><!--$--><p>ready</p><!--/$--></body></html>']), TAG),
    ).text()

    expect(html).toBe('<html><body><!--$--><p>ready</p><!--/$--></body></html>')
  })

  test('is written even when the content was ready but too long to send in place', async () => {
    const html = await new Response(
      withNoscriptRefresh(flushes(['<body><!--$?--><i>wait</i><!--/$-->', '<div hidden>long</div>']), TAG),
    ).text()

    expect(html).toContain(TAG)
  })

  test("the marked url is the page's own to the app, and remembered on the request", () => {
    const seen = withoutPayloadKey(new Request('https://fixture.test/reset?token=t&_nojs=1'))

    expect(seen.url).toBe('https://fixture.test/reset?token=t')
    expect(askedWithoutScript(seen.headers)).toBe(true)
    expect(wantsWhole(seen.headers)).toBe(true)
  })

  test('an unmarked request is streamed, and a crawler is answered whole without being marked', () => {
    const plain = withoutPayloadKey(new Request('https://fixture.test/reset?token=t'))

    expect(wantsWhole(plain.headers)).toBe(false)

    const crawler = new Headers({ 'User-Agent': 'Googlebot/2.1' })

    expect(wantsWhole(crawler)).toBe(true)
    expect(askedWithoutScript(crawler)).toBe(false)
  })

  test('cancelling the document cancels its render', async () => {
    let cancelled = false
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('<body><!--$?-->'))
      },
      cancel() {
        cancelled = true
      },
    })
    const reader = withNoscriptRefresh(source, TAG).getReader()

    await reader.read()
    await reader.cancel()

    expect(cancelled).toBe(true)
  })
})
