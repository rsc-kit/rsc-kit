// A page for a browser that runs no script.
//
// A boundary that was not ready when the shell left is sent as its fallback,
// the content after it, and a script that swaps the two. With scripting off
// the swap never happens and the fallback is the page: the starter kits'
// reset-password form, which waits on its token, never appeared.
//
// Nothing in HTML or CSS can make the swap - the content arrives at the end
// of the document, and only script can move it. So the page asks again: a
// streamed document that left a boundary pending carries
//
//     <noscript><meta http-equiv="refresh" content="0;url='/page?_nojs=1'"></noscript>
//
// which a browser with scripting on never reads, and one with it off follows
// once the document has loaded. The marked url is answered as a crawler is -
// see crawler.ts - once everything has rendered, every boundary in place,
// and carries no tag, so it is followed once. The marker is stripped before
// the app sees the url (js/payloadKey.ts).
//
// A stored shell gets the tag where it is served, since one stored for a
// pattern (`/docs/[slug]`) was written at build for no url: the renderer
// writes it after the shell for the url asked, and the edge contract's page
// endpoint after the shell it hands an edge for the path asked, which the
// edge keeps per path. The build never writes it into the file.
//
// The cost is that visitor's alone: the page loads twice, and the second
// answer waits for its slowest read. A different url is a different entry in
// every cache, so the streamed copy a CDN keeps is never the whole one.

import { WHOLE_HEADER, WHOLE_PARAM } from "./js/payloadKey.js";
import { isCrawler } from "./crawler.js";

/** React's mark for a boundary sent as its fallback, to be swapped by script. */
export const PENDING_BOUNDARY = "<!--$?-->";

/** Whether these headers ask for the finished document: a crawler's, or a marked request's. */
export function wantsWhole(headers: Headers): boolean {
  return headers.get(WHOLE_HEADER) === "1" || isCrawler(headers.get("user-agent"));
}

/** Whether the request, as the app sees it, was the marked one. */
export function askedWithoutScript(headers: Headers): boolean {
  return headers.get(WHOLE_HEADER) === "1";
}

/** The tag that sends a browser without script to this page's whole answer. */
export function noscriptRefresh(url: string): string {
  const parsed = new URL(url, "http://whole.invalid");

  parsed.searchParams.set(WHOLE_PARAM, "1");

  // Quoted inside content, so a `;` or a space in the query is the url's own.
  const to = (parsed.pathname + parsed.search)
    .replace(/'/g, "%27")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  return `<noscript><meta http-equiv="refresh" content="0;url='${to}'"></noscript>`;
}

/**
 * The document, with `tag` written after its first flush when that flush
 * left a boundary pending - and untouched when it did not, so a page that
 * was whole anyway is not loaded twice.
 *
 * React writes one flush's pieces in one task and they can end mid-tag, so
 * the tag is written on the next task, as a payload block is (inlineFlight.ts).
 * The first flush is held until then and goes out with the tag as one chunk:
 * a compressor flushes on every chunk (compress.ts), and the tag as a chunk
 * of its own was one more flush on every streamed page - about 5% of what a
 * rendered page could serve.
 */
export function withNoscriptRefresh(html: ReadableStream<Uint8Array>, tag: string): ReadableStream<Uint8Array> {
  const reader = html.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let first: string | null = "";
  let held: Uint8Array[] = [];
  let closed = false;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      let decided: Promise<void> | null = null;

      const decide = () =>
        new Promise<void>((resolve) => {
          setTimeout(() => {
            if (!closed) {
              if (first !== null && first.includes(PENDING_BOUNDARY)) held.push(encoder.encode(tag));

              const size = held.reduce((total, chunk) => total + chunk.byteLength, 0);
              const out = new Uint8Array(size);
              let at = 0;

              for (const chunk of held) {
                out.set(chunk, at);
                at += chunk.byteLength;
              }

              if (size > 0) controller.enqueue(out);
            }

            first = null;
            held = [];
            resolve();
          }, 0);
        });

      void (async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();

            if (done) break;
            if (closed) return;

            if (first !== null) {
              first += decoder.decode(value, { stream: true });
              held.push(value);
              decided ??= decide();
              continue;
            }

            controller.enqueue(value);
          }

          // A document that ended with its first flush still decides first.
          await decided;

          if (!closed) controller.close();
        } catch (error) {
          if (!closed) controller.error(error);
        }

        closed = true;
      })();
    },
    cancel(reason) {
      closed = true;

      return reader.cancel(reason);
    },
  });
}
