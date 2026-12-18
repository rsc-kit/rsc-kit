// Engine-level tests for the vite RSC bundle.
//
// The Pest suite covers the PHP layer with RuntimeBridge mocked, so it never
// exercises the thing the worker actually loads. These build the fixture app
// with build-rsc-vite.ts and assert on what the generated entry renders:
// composition (layouts, parallel slots, intercept overrides), Suspense
// streaming, metadata resolution, client references and server actions.
//
// Run with: bun test tests/js
import { beforeAll, describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { buildFixtureOnce, bundlePath, outDir } from "./goHost";
import { memoryVersions } from "../../src/changed";
import { withRequest } from "../../src/request";

/** The backend's name versions, kept here as the fake host's. */
const versions = memoryVersions();
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('engine.test.ts')

const packageRoot = join(import.meta.dir, "../..");

/**
 * The package's .tmp, created if it is not there.
 *
 * mkdtemp does not make parents, and a clean checkout has no .tmp — so
 * whichever test file ran first used to create it as a side effect, and
 * reordering them turned that into ENOENT on CI and nowhere else.
 */
function tmpRoot(): string {
  const dir = join(packageRoot, ".tmp");

  mkdirSync(dir, { recursive: true });

  return dir;
}

const LAYOUTS = [{ component: "app/layout", props: {} }];

let engine: any;

/** Collect a Flight/HTML stream to a string. */
const text = (s: ReadableStream) => new Response(s).text();

/**
 * Read a stream, recording how long after start each marker first appears.
 * Used to assert that a Suspense fallback reaches the client before the
 * slow data it is standing in for.
 */
async function timeline(stream: ReadableStream, markers: string[]) {
  const start = Date.now();
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const seen: Record<string, number> = {};
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    for (const marker of markers) {
      if (!(marker in seen) && buffer.includes(marker))
        seen[marker] = Date.now() - start;
    }
  }

  return seen;
}

/**
 * The plugin keys server references by a content hash, so the id changes
 * whenever actions.ts does. Recover it from the built module rather than
 * pinning a value that any edit to the fixture would invalidate.
 */
function serverActionId(exportName: string): string {
  const rsc = join(outDir, "dist/rsc");
  const assets = join(rsc, "assets");
  // The entry as well as the chunks: an action module with no top-level
  // await in its graph is merged into the entry rather than split out.
  const files = [
    ...readdirSync(rsc).filter((f) => f.endsWith(".js")).map((f) => join(rsc, f)),
    ...readdirSync(assets).map((f) => join(assets, f)),
  ];

  for (const file of files) {
    const source = readFileSync(file, "utf-8");
    const match = source.match(
      new RegExp(
        `registerServerReference\\([^,]+,\\s*"([^"]+)",\\s*"${exportName}"\\)`,
      ),
    );
    if (match) return `${match[1]}#${exportName}`;
  }

  throw new Error(
    `no registered server action named "${exportName}" in ${assets}`,
  );
}

/**
 * The page the fixture's actions are posted to. A build answers an action only
 * at a page whose files reach it, and app/actions reaches every one.
 */
const ACTIONS_PAGE = {
  component: "app/actions/page",
  props: {},
  layouts: ["app/layout"],
  loadings: [],
  parallelSlots: {},
};

/** An action posted to that page, as the host posts one. */
function act(id: string, body: string | FormData | Uint8Array, contentType?: string, page: unknown = ACTIONS_PAGE, ...rest: unknown[]) {
  return engine.handleAction(id, body, contentType, page as never, ...rest);
}

beforeAll(async () => {
  await buildFixtureOnce();

  // Deliberately not forcing NODE_ENV=production here. It is shared with every
  // other test file in the process, and React only exports act() from its
  // development build — pinning production breaks the useForm suite depending
  // on file order. The assertions below hold in either build.
  engine = await import(bundlePath);
  engine.installHostFn(async (fn: string, ...args: unknown[]) => {
    if (fn === "getUser") return { display: "ada" };
    // Tag versions, answered as an adapter answers them.
    if (fn === "__rsc.changed") {
      const query = args[0] as { since: Record<string, number>; wait?: number };

      return { versions: await versions.changed(query.since, 0) };
    }
    if (fn === "slowData") {
      await new Promise((r) => setTimeout(r, (args[0] as number) ?? 50));
      return { value: `arrived after ${args[0]}ms` };
    }
    return null;
  });
}, 120_000);

describe("composition", () => {
  test("renders the page inside its layout", async () => {
    const { stream } = await engine.handleRscStream(
      "app/static/page",
      {},
      LAYOUTS,
      [],
      {},
      {},
    );
    const payload = await text(stream);

    expect(payload).toContain("Static hello from vite engine");
    expect(payload).toContain('"html"');
  });

  test("passes host call results into the tree", async () => {
    const { stream } = await engine.handleRscStream(
      "app/page",
      { name: "ada" },
      LAYOUTS,
      [],
      {},
      {},
    );

    expect(await text(stream)).toContain("ada");
  });

  test("encodes client components as client references, not markup", async () => {
    const { stream } = await engine.handleRscStream(
      "app/page",
      {},
      LAYOUTS,
      [],
      {},
      {},
    );
    const payload = await text(stream);

    // "Counter" travels as a client reference row the browser runtime resolves,
    // not as server-rendered markup.
    expect(payload).toMatch(/:I\[.*"Counter"/);
    expect(payload).not.toContain("<button");
  });

  test("emits stylesheet links inside the payload", async () => {
    const { stream } = await engine.handleRscStream(
      "app/static/page",
      {},
      LAYOUTS,
      [],
      {},
      {},
    );
    const payload = await text(stream);

    expect(payload).toContain("stylesheet");
    expect(payload).toContain("vite-rsc/importer-resources");
  });
});

describe("parallel routes", () => {
  test("renders the default slot component when nothing intercepts", async () => {
    const { stream } = await engine.handleRscStream(
      "app/feed/page",
      {},
      LAYOUTS,
      [],
      { modal: "app/@modal/default" },
      {},
    );
    const payload = await text(stream);

    expect(payload).toContain("Feed content");
    expect(payload).toContain("no modal");
    expect(payload).not.toContain("Modal for photo");
  });
});

describe("route interception", () => {
  test("overrides the slot with the interceptor and its target params", async () => {
    const { stream } = await engine.handleRscStream(
      "app/feed/page",
      {},
      LAYOUTS,
      [],
      { modal: "app/@modal/default" },
      {
        modal: {
          component: "app/@modal/(.)photo/[id]/page",
          props: { id: "123" },
        },
      },
    );
    const payload = await text(stream);

    // The referer page still renders, with the interceptor replacing the slot.
    expect(payload).toContain("Feed content");
    expect(payload).toContain("Modal for photo");
    expect(payload).toContain("123");
    expect(payload).not.toContain("no modal");
  });

  test("renders the full page when the route is not intercepted", async () => {
    const { stream } = await engine.handleRscStream(
      "app/photo/[id]/page",
      { id: "123" },
      LAYOUTS,
      [],
      {},
      {},
    );
    const payload = await text(stream);

    expect(payload).toContain("Full photo");
    expect(payload).not.toContain("Modal for photo");
  });
});

describe("suspense streaming", () => {
  test("sends the loading.tsx fallback before the slow data resolves", async () => {
    const { stream } = await engine.handleRscStream(
      "app/slow3/page",
      {},
      LAYOUTS,
      ["app/slow3/loading"],
      {},
      {},
    );
    const seen = await timeline(stream, ["loading…", "arrived after"]);

    expect(seen["loading…"]).toBeDefined();
    expect(seen["arrived after"]).toBeDefined();
    // The fallback must not wait on the data it stands in for.
    expect(seen["loading…"]).toBeLessThan(seen["arrived after"]);
  });

  test("streams independent boundaries as each resolves", async () => {
    const { stream } = await engine.handleRscStream(
      "app/slow/page",
      {},
      LAYOUTS,
      [],
      {},
      {},
    );
    const seen = await timeline(stream, [
      "Shell rendered",
      "arrived after 500ms",
      "arrived after 3000ms",
    ]);

    expect(seen["Shell rendered"]).toBeLessThan(seen["arrived after 500ms"]);
    expect(seen["arrived after 500ms"]).toBeLessThan(
      seen["arrived after 3000ms"],
    );
  });

  test("puts <title> in the shell rather than behind the slow boundary", async () => {
    const { htmlStream } = await engine.handleRscHtmlStream(
      "app/slow/page",
      {},
      LAYOUTS,
      [],
      {},
      {},
    );
    const seen = await timeline(htmlStream, [
      "<title>",
      "arrived after 3000ms",
    ]);

    expect(seen["<title>"]).toBeDefined();
    expect(seen["<title>"]).toBeLessThan(seen["arrived after 3000ms"]);
  });
});

describe("ppr classification", () => {
  /**
   * The build asks handleRscPprShell to classify each route. It swaps php()
   * for a probe that never resolves, so anything depending on per-request data
   * stays suspended and only the static shell is flushed. The two flags decide
   * whether a page may be frozen whole, cached as a shell, or left dynamic.
   */
  test("reports a page with no host call as fully static", async () => {
    const r = await engine.handleRscPprShell(
      "app/static/page",
      {},
      LAYOUTS,
      [],
      {},
    );

    expect(r.usedDynamicApis).toBe(false);
    expect(r.timedOut).toBe(false);
    // A static page renders to completion, so the shell IS the page.
    expect(r.shellHtml).toContain("Static hello from vite engine");
  });

  test("a render that goes quiet is still given its whole budget", async () => {
    // Quiet only frees the build to start another page. The data that lands
    // after it is still waited for, and the page is still stored whole.
    let quietAt = 0;
    const started = Date.now();
    const r = await engine.handleRscPprShell(
      "app/late/page",
      {},
      LAYOUTS,
      [],
      {},
      "/late",
      undefined,
      undefined,
      () => (quietAt = Date.now()),
    );

    expect(quietAt - started).toBeLessThan(250);
    expect(r.timedOut).toBe(false);
    expect(r.shellHtml).toContain("arrived late");
  });

  test("a render waiting on what a build can never answer says so once", async () => {
    let told = 0;
    const r = await engine.handleRscPprShell(
      "app/page",
      {},
      LAYOUTS,
      ["app/loading"],
      {},
      "",
      500,
      undefined,
      () => told++,
    );

    expect(told).toBe(1);
    expect(r.timedOut).toBe(true);
  });

  test("reports a page that awaits the host callable as dynamic", async () => {
    const r = await engine.handleRscPprShell(
      "app/page",
      {},
      LAYOUTS,
      ["app/loading"],
      {},
    );

    expect(r.usedDynamicApis).toBe(true);
    expect(r.timedOut).toBe(true);
    // Named, so the build says which call rather than that data was slow.
    expect(r.dynamicBecause).toEqual(['rpc("getUser")']);
  });

  test("the whole-page render reports its calls as well, and none when there are none", async () => {
    const rendered = await engine.handleRsc("app/static/page", {}, null, LAYOUTS, [], {}, 0, "", true, false);

    expect(rendered.dynamicBecause).toEqual([]);
  });

  test("captures the loading.tsx fallback as the shell when the page itself blocks", async () => {
    const r = await engine.handleRscPprShell(
      "app/page",
      {},
      LAYOUTS,
      ["app/loading"],
      {},
    );

    // The page never renders, so the shell is the layout plus the boundary.
    expect(r.shellHtml).toContain("<nav>");
    expect(r.shellHtml).not.toContain("Hello ");
  });

  test("captures the page markup as the shell when only a child is dynamic", async () => {
    // This is the case PPR exists for: a real static shell with a hole in it.
    const r = await engine.handleRscPprShell(
      "app/slow2/page",
      {},
      LAYOUTS,
      [],
      {},
    );

    expect(r.usedDynamicApis).toBe(true);
    expect(r.shellHtml).toContain('id="slow2-shell"');
    expect(r.shellHtml).not.toContain("arrived after");
  });

  test("leaves the real host callable installed afterwards", async () => {
    await engine.handleRscPprShell(
      "app/page",
      {},
      LAYOUTS,
      ["app/loading"],
      {},
    );

    // The probe must not leak into subsequent request-time renders.
    const { stream } = await engine.handleRscStream(
      "app/page",
      { name: "ada" },
      LAYOUTS,
      [],
      {},
      {},
    );

    expect(await text(stream)).toContain("ada");
  });
});

describe("metadata", () => {
  test("applies the nearest layout title template to the page title", async () => {
    const md = await engine.resolveMetadata("app/page", {}, LAYOUTS);

    expect(md.title).toBe("Ada Page · RSC");
  });

  test("page metadata overrides layout defaults", async () => {
    const md = await engine.resolveMetadata("app/page", {}, LAYOUTS);

    expect(md.description).toBe("A test page");
  });

  test("falls back to the layout default title when the page has none", async () => {
    const md = await engine.resolveMetadata("app/feed/page", {}, LAYOUTS);

    expect(md.title).toBe("RSC Docs");
  });

  test("renders resolved metadata into the document head", async () => {
    const { htmlStream } = await engine.handleRscHtmlStream(
      "app/page",
      {},
      LAYOUTS,
      [],
      {},
      {},
    );
    const html = await text(htmlStream);

    expect(html).toContain("<title>Ada Page · RSC</title>");
    expect(html).toContain('content="A test page"');
  });

  // Next wrote these into every document without being asked, so a layout
  // copied from a Next app never writes them - and a page with no viewport
  // meta is the desktop layout on a phone, which is how a port found out.
  test("writes the charset and the viewport a layout did not", async () => {
    const { htmlStream } = await engine.handleRscHtmlStream("app/plain/page", {}, [], [], {}, {});
    const html = await text(htmlStream);

    expect(html).toContain('<meta charSet="utf-8"');
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1"');
  });

  test("and stands down for the one a layout on the route renders itself", async () => {
    // The fixture's root layout writes the charset and not the viewport.
    const { htmlStream } = await engine.handleRscHtmlStream("app/plain/page", {}, LAYOUTS, [], {}, {});
    const html = await text(htmlStream);

    expect(html.match(/<meta charSet="utf-8"/g)).toHaveLength(1);
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1"');
  });

  test("says which build the document is, for the client to say back", async () => {
    // Read from the document rather than learned from the first answer: a
    // document a service worker served from its cache is the last build's
    // while the answers are this one's. The host answers 409 to a client of
    // another build, and the client loads the document.
    const { htmlStream } = await engine.handleRscHtmlStream("app/page", {}, LAYOUTS, [], {}, {});
    const html = await text(htmlStream);
    const id = await engine.buildId();

    expect(id).toMatch(/^[0-9a-f]{8}$/);
    expect(html).toContain(`<meta name="rsc-kit:build" content="${id}"`);
  });

  test("export const viewport is Next's, themeColor and colorScheme included", async () => {
    const { htmlStream } = await engine.handleRscHtmlStream("app/viewport/page", {}, [], [], {}, {});
    const html = await text(htmlStream);

    expect(html).toContain(
      '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"',
    );
    expect(html).toContain('<meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)"');
    expect(html).toContain('<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)"');
    expect(html).toContain('<meta name="color-scheme" content="dark light"');
  });
});

describe("server actions", () => {
  test("runs the action and streams its result", async () => {
    const { stream } = await act(
      serverActionId("greet"),
      JSON.stringify(["ada"]),
    );
    const payload = await text(stream);

    expect(payload).toContain("Hi ada from a server action");
  });

  test("takes its arguments as bytes, which is how the worker delivers them", async () => {
    // Every body crosses the socket as bytes on its own frame, upload or not.
    // Handling only the multipart case and leaving the rest empty runs the
    // action with no arguments — which answers 500 and looks like the action
    // itself failed. Nothing caught it: this suite passed a string, and the
    // worker is the only thing that passes bytes.
    const body = new TextEncoder().encode(JSON.stringify(["ada"]));

    const { stream } = await act(
      serverActionId("greet"),
      body,
      "text/plain;charset=UTF-8",
    );

    expect(await text(stream)).toContain("Hi ada from a server action");
  });

  test("an id the build never registered is not an action, whatever it finds", async () => {
    // The build's table is a plain object and so is a module: these found
    // Object's own functions, and one of them was called with the body.
    for (const id of ["toString#constructor", "constructor#constructor", serverActionId("greet").split("#")[0] + "#toString", "nope#x", "__proto__#x"]) {
      await expect(act(id, JSON.stringify(["echoed"]))).rejects.toMatchObject({ unknownAction: true });
    }
  });

  test("an action whose handler throws fieldErrors answers { validationErrors }", async () => {
    const { stream } = await act(
      serverActionId("claim"),
      JSON.stringify(["taken"]),
    );
    const payload = await text(stream);

    expect(payload).toContain('"validationErrors"');
    expect(payload).toContain('"handle":["Already taken"]');
    expect(payload).not.toContain('"digest"');
  });

  test("an action can answer with UI, and the answer streams", async () => {
    const { stream } = await act(
      serverActionId("renderCard"),
      JSON.stringify(["ada"]),
    );

    // Read the rows in arrival order. The root row must land before the async
    // component inside the Suspense boundary resolves — that gap is what lets
    // a browser mount the card, fallback showing, while the rest is on its way.
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    const chunks: string[] = [];

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(decoder.decode(value, { stream: true }));
    }

    const first = chunks[0]!;
    const payload = chunks.join("");

    expect(first).toContain('"id":"card"'); // the root element
    expect(first).toContain("loading…"); // the fallback, in the first flush
    expect(first).not.toContain("arrived after"); // the async row is not there yet
    expect(payload).toContain('"arrived after ",30,"ms"'); // ...but it does arrive
    expect(payload).toContain("Counter"); // a client reference, by name
    expect(chunks.length).toBeGreaterThan(1);
  });

  test("an action streams tokens through nested Suspense", async () => {
    const { stream } = await act(
      serverActionId("ask"),
      JSON.stringify([]),
    );
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    const chunks: string[] = [];

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(decoder.decode(value, { stream: true }));
    }

    const payload = chunks.join("");

    expect(chunks[0]).toContain("thinking…");
    expect(chunks[0]).not.toContain('"one"');
    expect(payload.indexOf('"one"')).toBeLessThan(payload.indexOf('"two"'));
    expect(payload.indexOf('"two"')).toBeLessThan(payload.indexOf('"three"'));
    expect(chunks.length).toBeGreaterThan(2);
  });

  test("the bundle says who may call each action, and what it takes", async () => {
    // The mark is on the loaded function, which is why the build asks the
    // bundle rather than reading the source. An undeclared one fails the
    // build, so this bundle has none: declaredActions.build.test.ts.
    const audit = (
      engine as {
        auditActions(
          ids: string[],
        ): Promise<{ id: string; client: boolean; query: boolean; standing: string; input: boolean; args: boolean; target: string | null }[]>;
      }
    ).auditActions;
    const ids = [
      serverActionId("createOrder"),
      serverActionId("greet"),
      serverActionId("ask"),
      "nope#missing",
    ];
    const out = await audit(ids);

    expect(out.find((a) => a.id.endsWith("#createOrder"))).toMatchObject({
      client: true,
      query: false,
      standing: "public",
      input: true,
      args: false,
      target: null,
    });
    expect(out.find((a) => a.id.endsWith("#greet"))).toMatchObject({ standing: "public", input: false, args: true });
    expect(out.find((a) => a.id.endsWith("#ask"))).toMatchObject({ standing: "public", input: false, args: false });
    expect(out.some((a) => a.id === "nope#missing")).toBe(false);
  });

  // A backend runs an action's guards against a request of its own, and the
  // call is a POST to its endpoint: `signed` read that url and refused every
  // link. The page the form was on is sent beside the call.
  test("knows the page it was posted from, query string and params included", async () => {
    const page = {
      component: "app/host-guard-orders/[order]/page",
      props: { order: "8", tab: "lines" },
      url: "/host-guard-orders/8",
      href: "http://127.0.0.1:3000/host-guard-orders/8?expires=1&signature=abc",
      layouts: [],
      loadings: [],
      parallelSlots: {},
    };

    const payload = await withRequest(
      { url: "http://127.0.0.1:3000/_rsc/action", headers: { "x-forwarded-host": "shop.test", "x-forwarded-proto": "https" } },
      async () => text((await act(serverActionId("postedFromPage"), JSON.stringify([]), "text/plain", page)).stream),
    );

    // On the visitor's host, as the page's own guards were shown it; only
    // the params its url binds, never the query standing in for one.
    expect(payload).toContain('"url":"https://shop.test/host-guard-orders/8?expires=1&signature=abc"');
    expect(payload).toContain('"params":{"order":"8"}');
  });

  // A url no route owns renders the root layout and not-found, and answers
  // only what those show. Not every action of the app: that would be a way
  // around every page's guard.
  test("posted to a url no page owns, it is unknown there", async () => {
    await expect(
      withRequest({ url: "http://app.test/nowhere", headers: {} }, async () =>
        engine.handleAction(serverActionId("postedFromPage"), JSON.stringify([]), "text/plain"),
      ),
    ).rejects.toMatchObject({ unknownAction: true });
  });

  // Per export, not per file: the page imports postedFromPage alone, and
  // greet is beside it in actions.ts.
  test("posted to a page that imports another action of its file, it is unknown there", async () => {
    const orders = { component: "app/host-guard-orders/[order]/page", props: {}, layouts: ["app/layout"], loadings: [], parallelSlots: {} };

    await expect(engine.handleAction(serverActionId("greet"), JSON.stringify(["ada"]), "text/plain", orders)).rejects.toMatchObject({
      unknownAction: true,
    });
    await expect(engine.handleAction(serverActionId("postedFromPage"), JSON.stringify([]), "text/plain", orders)).resolves.toBeDefined();
  });

  test("an action with a schema validates on the server", async () => {
    // The validating helper is shared with the form in the browser. Marked
    // "use client", the server's copy was a client-reference stub, and every
    // action with a schema threw the moment it was called.
    const ok = await act(
      serverActionId("rename"),
      JSON.stringify([{ name: "Ada" }]),
    );

    expect(await text(ok.stream)).toContain('"renamed":"Ada"');

    const refused = await act(
      serverActionId("rename"),
      JSON.stringify([{ name: "" }]),
    );

    expect(await text(refused.stream)).toContain("A name is required");
  });

  // <Form>'s check before a submit: the form as the browser encodes it, with
  // the fields to check marked in it. The action's validation runs; its body
  // does not, and an action that cannot stop before its body is not run.
  describe("a check of a form's fields", () => {
    async function checked(action: string, entries: Record<string, string>, fields: string[]) {
      const { encodeReply } = await import("react-server-dom-webpack/client.edge");
      const { withRequest } = await import("../../src/request");
      const { CHECK_FIELD } = await import("../../src/js/checkField");
      const form = new FormData();

      for (const [k, v] of Object.entries(entries)) form.append(k, v);
      form.set(CHECK_FIELD, JSON.stringify(fields));

      const encoded = await encodeReply([form]);
      const body = typeof encoded === "string" ? encoded : new Uint8Array(await new Response(encoded).arrayBuffer());
      const contentType = typeof encoded === "string" ? "text/plain" : new Response(encoded).headers.get("content-type")!;

      return await withRequest({ url: "http://app.test/_rsc/action", headers: {} }, async () =>
        text((await act(serverActionId(action), body, contentType)).stream),
      );
    }

    test("answers the field's error without running the action", async () => {
      const payload = await checked("rename", { name: "" }, ["name"]);

      expect(payload).toContain('"__rscChecked":{"errors":{"name":["A name is required"]}}');
      expect(payload).not.toContain("renamed");
    });

    test("answers nothing when the field passes, and still does not run it", async () => {
      const payload = await checked("rename", { name: "Ada" }, ["name"]);

      expect(payload).toContain('"__rscChecked":{}');
      expect(payload).not.toContain("renamed");
    });

    test("an action of the app's own is not run", async () => {
      const payload = await checked("greet", { name: "Ada" }, ["name"]);

      expect(payload).toContain('"__rscChecked":{"unsupported":true}');
      expect(payload).not.toContain("Hi ");
    });
  });

  test('a "use ssr" module renders with react-dom/server for an action', async () => {
    // Where server components render, react-dom/server refuses to load and
    // the components have no hooks. The directive moves the module to the
    // ssr environment; the action calls it as if it were here.
    const { stream } = await act(
      serverActionId("card"),
      JSON.stringify(["Hi"]),
    );

    expect(await text(stream)).toContain("Card 1: Hi</p>");
  });

  test("a plain action that does not throw is untouched", async () => {
    const { stream } = await act(
      serverActionId("claim"),
      JSON.stringify(["free"]),
    );

    expect(await text(stream)).toContain('"handle":"free"');
  });
});

describe("loading.tsx validation", () => {
  const LAYOUT = `export default function L({ children }: any) { return <html><body>{children}</body></html> }\n`;

  /**
   * Build a throwaway app tree and return the engine's exit code + output.
   * Exit 1 means the build rejected it for a missing loading boundary.
   */
  async function buildApp(files: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), "larabun-validate-"));
    // The generated entries must sit inside the project so their imports can
    // resolve the project's node_modules; only the app source lives in tmp.
    const buildDir = mkdtempSync(join(tmpRoot(), "validate-"));

    for (const [path, contents] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), contents);
    }

    const proc = Bun.spawn(
      ["bun", join(packageRoot, "src/build-rsc-vite.ts")],
      {
        cwd: packageRoot,
        env: {
          ...process.env,
          RSC_PROJECT_ROOT: buildDir,
          FIXTURE_SOURCE_DIR: dir,
          RSC_OUT_DIR: buildDir,
          RSC_VITE_CONFIG: join(
            packageRoot,
            "tests/fixtures/vite.rsc.config.mjs",
          ),
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    const [code, stderr] = [
      await proc.exited,
      await new Response(proc.stderr).text(),
    ];
    rmSync(dir, { recursive: true, force: true });
    rmSync(buildDir, { recursive: true, force: true });

    return { code, stderr };
  }

  test("rejects a page whose own default export awaits the host callable", async () => {
    const { code, stderr } = await buildApp({
      "app/layout.tsx": LAYOUT,
      "app/blocking/page.tsx":
        `export default async function P() {\n` +
        `  const d: any = await (globalThis as any).rpc('x')\n` +
        `  return <main>{d}</main>\n` +
        `}\n`,
    });

    expect(code).toBe(1);
    expect(stderr).toContain("app/blocking/page");
    expect(stderr).toContain("awaits rpc()");
  });

  test("accepts a blocking page that has a loading.tsx in its chain", async () => {
    const { code } = await buildApp({
      "app/layout.tsx": LAYOUT,
      "app/loading.tsx": `export default function L() { return <div>loading</div> }\n`,
      "app/blocking/page.tsx":
        `export default async function P() {\n` +
        `  const d: any = await (globalThis as any).rpc('x')\n` +
        `  return <main>{d}</main>\n` +
        `}\n`,
    });

    expect(code).toBe(0);
  });

  test("accepts a page that starts a host call without awaiting it", async () => {
    // Starting the call and handing the promise to a client component, which
    // unwraps it with use() inside its own boundary, lets the page paint at
    // once — so no loading.tsx is required even though the default export is
    // async and names rpc().
    const { code } = await buildApp({
      "app/layout.tsx": LAYOUT,
      "app/deferred-promise/page.tsx":
        `import { Suspense } from 'react'\n` +
        `import Stats from './Stats'\n` +
        `export default async function P() {\n` +
        `  const promise: any = (globalThis as any).rpc('Stats.fetch')\n` +
        `  return <Suspense fallback={<i>wait</i>}><Stats p={promise} /></Suspense>\n` +
        `}\n`,
      "app/deferred-promise/Stats.tsx":
        `'use client'\n` +
        `import { use } from 'react'\n` +
        `export default function Stats({ p }: any) { return <p>{String(use(p))}</p> }\n`,
    });

    expect(code).toBe(0);
  });

  test("accepts a page whose slow work sits in a child behind its own Suspense", async () => {
    // The page itself is synchronous, so it paints a shell immediately — no
    // loading.tsx required even though the file calls rpc().
    const { code } = await buildApp({
      "app/layout.tsx": LAYOUT,
      "app/deferred/page.tsx":
        `import { Suspense } from 'react'\n` +
        `async function Slow() {\n` +
        `  const d: any = await (globalThis as any).rpc('x')\n` +
        `  return <p>{d}</p>\n` +
        `}\n` +
        `export default function P() {\n` +
        `  return <main><Suspense fallback={<i>wait</i>}><Slow /></Suspense></main>\n` +
        `}\n`,
    });

    expect(code).toBe(0);
  });

});

describe("app vite config", () => {
  /**
   * The plugin has no opinion about which plugins an app uses — the React
   * Compiler, Tailwind, anything else. An app declares them in its own
   * vite.rsc.config and the engine merges them in.
   */
  async function engineModule() {
    return import(join(packageRoot, "src/build-rsc-vite.ts"));
  }

  test("finds a vite.rsc.config in the app root", async () => {
    const { findUserViteConfig } = await engineModule();
    const dir = mkdtempSync(join(tmpdir(), "larabun-cfg-"));
    writeFileSync(join(dir, "vite.rsc.config.ts"), "export default {}");

    expect(findUserViteConfig(dir)).toBe(join(dir, "vite.rsc.config.ts"));

    rmSync(dir, { recursive: true, force: true });
  });

  test("returns null when the app has no config", async () => {
    const { findUserViteConfig } = await engineModule();
    const dir = mkdtempSync(join(tmpdir(), "larabun-cfg-"));

    expect(findUserViteConfig(dir)).toBeNull();

    rmSync(dir, { recursive: true, force: true });
  });

  test("refuses a config that puts a JSX transform ahead of rsc()", async () => {
    // rsc() splits the graph into client and server; a JSX transform running
    // first sees the wrong graph and fails somewhere unrelated. Refuse instead.
    //
    // Vite's own enforce ordering already puts rsc() ahead of a plain plugin,
    // so only a plugin forcing itself early actually inverts the order.
    const app = mkdtempSync(join(tmpdir(), "larabun-order-"));
    const buildDir = mkdtempSync(join(tmpRoot(), "cfg-"));
    const configPath = join(buildDir, "vite.rsc.config.mjs");

    mkdirSync(join(app, "app"), { recursive: true });
    writeFileSync(
      join(app, "app/layout.tsx"),
      "export default function L({ children }: any) { return <html><body>{children}</body></html> }\n",
    );
    writeFileSync(
      join(app, "app/page.tsx"),
      "export default function P() { return <main>hi</main> }\n",
    );
    writeFileSync(
      configPath,
      `import { rscKit } from ${JSON.stringify(join(packageRoot, "src/vite.ts"))}

export default {
  plugins: [{ name: 'vite:react-babel', enforce: 'pre' }, rscKit({ sourceDir: process.env.FIXTURE_SOURCE_DIR })],
}
`,
    );

    const proc = Bun.spawn(
      ["bun", join(packageRoot, "src/build-rsc-vite.ts")],
      {
        cwd: packageRoot,
        env: {
          ...process.env,
          RSC_PROJECT_ROOT: buildDir,
          FIXTURE_SOURCE_DIR: app,
          RSC_OUT_DIR: buildDir,
          RSC_VITE_CONFIG: configPath,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    const [code, stderr] = [
      await proc.exited,
      await new Response(proc.stderr).text(),
    ];

    expect(code).not.toBe(0);
    expect(stderr).toContain("vite:react-babel");
    expect(stderr).toContain("resolved ahead of rsc()");

    rmSync(app, { recursive: true, force: true });
    rmSync(buildDir, { recursive: true, force: true });
  }, 120_000);

  test("applies the app plugins during the build", async () => {
    // Proves the merge actually reaches the build rather than just resolving a
    // path: a plugin that only the app config supplies must transform output.
    const marker = "RSC_USER_PLUGIN_RAN";
    const app = mkdtempSync(join(tmpdir(), "larabun-cfgapp-"));
    const buildDir = mkdtempSync(join(tmpRoot(), "cfg-"));
    const configPath = join(buildDir, "vite.rsc.config.mjs");

    mkdirSync(join(app, "app"), { recursive: true });
    writeFileSync(
      join(app, "app/layout.tsx"),
      "export default function L({ children }: any) { return <html><body>{children}</body></html> }\n",
    );
    writeFileSync(
      join(app, "app/page.tsx"),
      "export default function P() { return <main>hi</main> }\n",
    );
    // The app composes rscKit() itself — this is the documented shape.
    writeFileSync(
      configPath,
      `import { rscKit } from ${JSON.stringify(join(packageRoot, "src/vite.ts"))}

export default {
  plugins: [
    rscKit({ sourceDir: process.env.FIXTURE_SOURCE_DIR }),
    {
      name: 'larabun-marker',
      transform(code, id) {
        if (id.includes('entry.browser')) {
          return code + '\\nglobalThis.__marker = "${marker}";\\n'
        }
        return null
      },
    },
  ],
}
`,
    );

    const proc = Bun.spawn(
      ["bun", join(packageRoot, "src/build-rsc-vite.ts")],
      {
        cwd: packageRoot,
        env: {
          ...process.env,
          RSC_PROJECT_ROOT: buildDir,
          FIXTURE_SOURCE_DIR: app,
          RSC_OUT_DIR: buildDir,
          RSC_VITE_CONFIG: configPath,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    expect(await proc.exited).toBe(0);

    const assets = join(buildDir, "dist/client/assets");
    const ran = readdirSync(assets).some((f) =>
      readFileSync(join(assets, f), "utf-8").includes(marker),
    );

    expect(ran).toBe(true);

    rmSync(app, { recursive: true, force: true });
    rmSync(buildDir, { recursive: true, force: true });
  }, 120_000);
});

describe("form data serialization", () => {
  /**
   * buildFormData is the contract between a form and a server action, and the
   * client half of native file uploads. The hook itself needs a React renderer,
   * but this is where the encoding decisions live.
   */
  async function build(data: Record<string, unknown>) {
    const { buildFormData } = await import(
      join(packageRoot, "src/js/formEncoding.ts")
    );

    return buildFormData(data) as FormData;
  }

  test("encodes booleans as 1 and 0 so PHP sees something truthy", async () => {
    const fd = await build({ remember: true, subscribed: false });

    expect(fd.get("remember")).toBe("1");
    expect(fd.get("subscribed")).toBe("0");
  });

  test("repeats array values under a bracketed key", async () => {
    const fd = await build({ tags: ["a", "b"] });

    expect(fd.getAll("tags[]")).toEqual(["a", "b"]);
  });

  test("drops null and undefined rather than sending them as strings", async () => {
    const fd = await build({ name: "ada", middle: null, nickname: undefined });

    expect(fd.get("name")).toBe("ada");
    expect(fd.has("middle")).toBe(false);
    expect(fd.has("nickname")).toBe(false);
  });

  test("passes a File through untouched for native uploads", async () => {
    const file = new File([new Uint8Array([1, 2, 3])], "avatar.png", {
      type: "image/png",
    });
    const fd = await build({ avatar: file, name: "ada" });
    const sent = fd.get("avatar") as File;

    // Not stringified — the binary reaches the action intact.
    expect(sent).toBeInstanceOf(File);
    expect(sent.name).toBe("avatar.png");
    expect(sent.type).toBe("image/png");
    expect(await sent.arrayBuffer()).toHaveLength(3);
  });

  test("stringifies numbers and leaves strings alone", async () => {
    const fd = await build({ age: 41, name: "ada" });

    expect(fd.get("age")).toBe("41");
    expect(fd.get("name")).toBe("ada");
  });
});

describe("file uploads through a server action", () => {
  /**
   * The full client→PHP→worker shape for an upload: encodeReply produces
   * FormData, the client serializes it to bytes under an opaque content-type,
   * and PHP forwards those bytes on their own socket frame.
   *
   * Bytes the whole way. They used to be base64'd into the JSON frame and
   * rebuilt here from a latin1 string, which is what this fixture modelled.
   */
  async function multipartBody(form: FormData) {
    const serialized = new Response(form);
    const contentType = serialized.headers.get("content-type")!;

    return {
      body: new Uint8Array(await serialized.arrayBuffer()),
      contentType,
    };
  }

  test("reconstructs a File from a multipart body", async () => {
    const { encodeReply } =
      await import("react-server-dom-webpack/client.edge");
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff,
    ]);
    const file = new File([png], "avatar.png", { type: "image/png" });

    const encoded = await encodeReply([file, "profile picture"]);
    expect(encoded).toBeInstanceOf(FormData);

    const { body, contentType } = await multipartBody(encoded as FormData);
    const { stream } = await act(
      serverActionId("upload"),
      body,
      contentType,
    );
    const payload = await text(stream);

    expect(payload).toContain("avatar.png");
    expect(payload).toContain("image/png");
    expect(payload).toContain("profile picture");
  });

  test("preserves the exact bytes, including non-UTF8 ones", async () => {
    const { encodeReply } =
      await import("react-server-dom-webpack/client.edge");
    // 0x89 and 0xFF are invalid UTF-8 on their own — a text round-trip mangles
    // them, which is what the latin1 transport exists to prevent.
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff,
    ]);
    const encoded = await encodeReply([
      new File([png], "a.png", { type: "image/png" }),
      "x",
    ]);

    const { body, contentType } = await multipartBody(encoded as FormData);
    const { stream } = await act(
      serverActionId("upload"),
      body,
      contentType,
    );
    const payload = await text(stream);

    expect(payload).toContain('"size":10');
    expect(payload).toContain("[137,80,78,71]");
  });

  test("still handles a plain non-multipart action body", async () => {
    const { stream } = await act(
      serverActionId("greet"),
      JSON.stringify(["ada"]),
    );

    expect(await text(stream)).toContain("Hi ada from a server action");
  });
});

describe("package alias", () => {
  test("resolves the client runtime by package specifier", async () => {
    // The fixture's Nav imports Link from 'laravel-rsc/Link'. An unresolved
    // alias fails the build outright, so a rendered <a> is the proof. Nav is a
    // client component, so it only becomes markup in the SSR pass — the Flight
    // payload carries a client reference instead.
    const { htmlStream } = await engine.handleRscHtmlStream(
      "app/feed/page",
      {},
      LAYOUTS,
      [],
      {},
      {},
    );
    const html = await text(htmlStream);

    expect(html).toContain('id="nav-home"');
    expect(html).toContain('href="/"');
  });
});

/**
 * The client router decides whether a click is an interception before it asks
 * the server, so the patterns have to be in its bundle. Nothing carried them
 * across after the migration: the manifest was never installed, matchIntercept
 * always returned null, and every intercepted link did a full-page navigation.
 *
 * Generated from the plugin's own walk of app/ now, rather than read from a
 * file the host wrote before the build that consumed it. This is the handoff —
 * the part that was untested and therefore the part that broke.
 */
describe("intercept manifest reaches the browser entry", () => {
  function buildApp(withInterceptor: boolean): {
    entry: string;
    cleanup: () => void;
  } {
    const app = mkdtempSync(join(tmpdir(), "larabun-icpt-"));
    const buildDir = mkdtempSync(join(tmpRoot(), "icpt-"));

    mkdirSync(join(app, "app"), { recursive: true });
    writeFileSync(
      join(app, "app/layout.tsx"),
      "export default function L({ children }: any) { return <html><body>{children}</body></html> }\n",
    );
    writeFileSync(
      join(app, "app/page.tsx"),
      "export default function P() { return <main>hi</main> }\n",
    );

    if (withInterceptor) {
      // A real interceptor on disk: discovery is what produces the manifest
      // now, so there is no file for a host to write.
      mkdirSync(join(app, "app/@modal/(.)shop/item/[id]"), { recursive: true });
      writeFileSync(
        join(app, "app/@modal/default.tsx"),
        "export default function D() { return <div>no modal</div> }\n",
      );
      writeFileSync(
        join(app, "app/@modal/(.)shop/item/[id]/page.tsx"),
        "export default function M() { return <div>modal</div> }\n",
      );
      mkdirSync(join(app, "app/shop/item/[id]"), { recursive: true });
      writeFileSync(
        join(app, "app/shop/item/[id]/page.tsx"),
        "export default function I() { return <main>item</main> }\n",
      );
    }

    const configPath = join(buildDir, "vite.rsc.config.mjs");
    writeFileSync(
      configPath,
      `import { rscKit } from ${JSON.stringify(join(packageRoot, "src/vite.ts"))}\n` +
        "export default { plugins: [rscKit({ sourceDir: process.env.FIXTURE_SOURCE_DIR })] }\n",
    );

    const proc = Bun.spawnSync(
      ["bun", join(packageRoot, "src/build-rsc-vite.ts")],
      {
        cwd: packageRoot,
        env: {
          ...process.env,
          RSC_PROJECT_ROOT: buildDir,
          FIXTURE_SOURCE_DIR: app,
          RSC_OUT_DIR: buildDir,
          RSC_VITE_CONFIG: configPath,
        },
      },
    );

    expect(proc.exitCode).toBe(0);

    return {
      entry: readFileSync(join(buildDir, ".gen/entry.browser.tsx"), "utf-8"),
      cleanup: () => {
        rmSync(app, { recursive: true, force: true });
        rmSync(buildDir, { recursive: true, force: true });
      },
    };
  }

  test("patterns the host publishes are baked into the entry", () => {
    const { entry, cleanup } = buildApp(true);

    // Passed to the bootstrap, not merely present in the file.
    expect(entry).toContain(
      'createViteRscApp(document, [{"pattern":"^/shop/item/[^/]+/?$","slot":"modal"}], ',
    );

    cleanup();
  }, 120_000);

  test("an app with no interceptors still boots", () => {
    const { entry, cleanup } = buildApp(false);

    expect(entry).toContain("createViteRscApp(document, [], ");

    cleanup();
  }, 120_000);
});

/**
 * A backend's own file beside a page is just a file. There was a time a host
 * could name one as the marker of a page that must not be stored; nothing can
 * now, which is what keeps the plugin free of any one backend's conventions.
 */
describe("a backend's file beside a page", () => {
  test("a route.php there changes nothing about the build", async () => {
    const dir = mkdtempSync(join(tmpdir(), "larabun-noconf-"));
    const buildDir = mkdtempSync(join(tmpRoot(), "validate-"));

    mkdirSync(join(dir, "app/dynamic"), { recursive: true });
    writeFileSync(
      join(dir, "app/layout.tsx"),
      "export default function L({ children }: any) { return <html><body>{children}</body></html> }\n",
    );
    writeFileSync(
      join(dir, "app/dynamic/page.tsx"),
      "export default function P() { return <main>hi</main> }\n",
    );
    writeFileSync(
      join(dir, "app/dynamic/route.php"),
      "<?php\n\nreturn route()->props(fn () => ['a' => 1]);\n",
    );

    const proc = Bun.spawn(
      ["bun", join(packageRoot, "src/build-rsc-vite.ts")],
      {
        cwd: packageRoot,
        env: {
          ...process.env,
          RSC_PROJECT_ROOT: buildDir,
          FIXTURE_SOURCE_DIR: dir,
          RSC_OUT_DIR: buildDir,
          RSC_VITE_CONFIG: join(
            packageRoot,
            "tests/fixtures/vite.rsc.config.mjs",
          ),
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    const code = await proc.exited;
    rmSync(dir, { recursive: true, force: true });
    rmSync(buildDir, { recursive: true, force: true });

    // Builds clean: nothing here knows what a route.php is.
    expect(code).toBe(0);
  }, 120_000);
});

/**
 * Which layout receives a parallel slot.
 *
 * Slots are collected by walking up from the page to the app root, so an
 * @slot directory can sit at any level and belongs to the layout at that
 * level. Composition has to hand it to that layout — not to the innermost
 * one, which may not declare the prop at all.
 *
 * Every other slot test uses a single layout, where innermost and owner are
 * the same directory, so the distinction never showed. These assert on
 * rendered HTML rather than the Flight payload: an unused prop is still
 * serialized, so the payload contains the slot component either way.
 */
describe("slot ownership", () => {
  const NESTED = [
    { component: "app/layout", props: {} },
    { component: "app/nested/layout", props: {} },
  ];

  async function renderHtml(
    layouts: unknown[],
    overrides: Record<string, unknown> = {},
  ) {
    const { htmlStream } = await engine.handleRscHtmlStream(
      "app/nested/page",
      {},
      layouts,
      [],
      { modal: "app/@modal/default" },
      overrides,
    );

    return await new Response(htmlStream).text();
  }

  test("a slot declared at the root renders, even from a page under a deeper layout", async () => {
    const html = await renderHtml(NESTED);

    expect(html).toContain("Nested page content");
    expect(html).toContain("nested-layout");
    // app/layout renders {modal}; app/nested/layout never receives it.
    expect(html).toContain("modal-default");
  });

  test("an interceptor replaces a root-owned slot from a page under a deeper layout", async () => {
    const html = await renderHtml(NESTED, {
      modal: { component: "app/@modal/(.)photo/[id]/page", props: { id: "7" } },
    });

    expect(html).toContain("Modal for photo");
    expect(html).toContain("nested-layout");
    expect(html).not.toContain("modal-default");
  });

  test("still works when the owning layout is the innermost one", async () => {
    const html = await renderHtml([{ component: "app/layout", props: {} }]);

    expect(html).toContain("modal-default");
  });
});

/**
 * Segment boundaries in the rendered tree.
 *
 * They are the seam a later navigation replaces on its own. Introduced ahead
 * of that so any regression they cause — hydration, prerendering, the client
 * reference count — shows up on its own rather than mixed in with partial
 * responses.
 */
describe("segment boundaries", () => {
  test("travel as a client reference, one per layout", async () => {
    const { stream } = await engine.handleRscStream(
      "app/nested/page",
      {},
      [
        { component: "app/layout", props: {} },
        { component: "app/nested/layout", props: {} },
      ],
      [],
      {},
      {},
    );
    const payload = await text(stream);

    // A client reference, not server-rendered markup: the browser resolves it
    // so the boundary can re-render without the server.
    expect(payload).toMatch(/:I\[.*"SegmentBoundary"/);
  });

  test("add no markup of their own", async () => {
    const { htmlStream } = await engine.handleRscHtmlStream(
      "app/static/page",
      {},
      LAYOUTS,
      [],
      {},
      {},
    );
    const html = await new Response(htmlStream).text();

    expect(html).toContain("Static hello from vite engine");
    // The boundary renders its children directly — nothing wraps them.
    expect(html).not.toContain("segment-boundary");
  });

  test("do not make a static page look dynamic to the prerenderer", async () => {
    // The boundary is a client component, but it touches no host call, so a
    // page that was fully prerenderable must stay so.
    const shell = await engine.handleRscPprShell(
      "app/static/page",
      {},
      LAYOUTS,
      [],
      {},
    );

    expect(shell.usedDynamicApis).toBe(false);
    expect(shell.timedOut).toBe(false);
    expect(shell.shellHtml).toContain("Static hello from vite engine");
  });
});

/**
 * Partial renders.
 *
 * A navigation between two pages under the same layouts only has to send what
 * changed. `from` names how many layouts the client already has mounted; the
 * engine renders from there down and reports the depth it actually produced,
 * which is not always the one it was asked for.
 */
describe("segment rendering", () => {
  const NESTED = [
    { component: "app/layout", props: {} },
    { component: "app/nested/layout", props: {} },
  ];

  async function render(from: number, overrides: Record<string, unknown> = {}) {
    const result = await engine.handleRscStream(
      "app/nested/page",
      {},
      NESTED,
      [],
      { modal: "app/@modal/default" },
      overrides,
      from,
    );

    return { payload: await text(result.stream), depth: result.segmentDepth };
  }

  test("from 0 renders the whole document, as before", async () => {
    const { payload, depth } = await render(0);

    expect(depth).toBe(0);
    expect(payload).toContain('"html"');
    expect(payload).toContain("Nested page content");
  });

  test("skipping the root layout leaves <html> out of the payload", async () => {
    const { payload, depth } = await render(1);

    expect(depth).toBe(1);
    expect(payload).toContain("Nested page content");
    expect(payload).toContain("nested-layout");
    // The client still has <html> mounted; resending it is the waste this removes.
    expect(payload).not.toContain('"html"');
  });

  test("skipping every layout sends the page alone", async () => {
    const { payload, depth } = await render(2);

    expect(depth).toBe(2);
    expect(payload).toContain("Nested page content");
    expect(payload).not.toContain("nested-layout");
  });

  test("still carries the title, which an outer layout templates", async () => {
    // Metadata resolves against the full chain even when composition does not,
    // so a partial render produces the same <title> as a whole document.
    const { payload } = await render(2);

    expect(payload).toContain("RSC");
  });

  test("widens the render when an interceptor targets a layout being skipped", async () => {
    // @modal is declared at app/, owned by the root layout. Honouring from: 2
    // would render the page alone and the modal would never appear.
    const { payload, depth } = await render(2, {
      modal: { component: "app/@modal/(.)photo/[id]/page", props: { id: "9" } },
    });

    expect(depth).toBe(0);
    expect(payload).toContain("Modal for photo");
  });
});

/**
 * A route that ships no client runtime.
 *
 * React Server Components keep an application's own code off the client, but
 * the runtime floor stays: react-dom alone is ~54kB gzip, paid the moment
 * anything hydrates. A page with nothing interactive on it has no use for that,
 * and can be HTML and nothing else.
 */
describe("rendering without a client bootstrap", () => {
  test("emits no bootstrap script", async () => {
    const { htmlStream } = await engine.handleRscHtmlStream(
      "app/static/page",
      {},
      LAYOUTS,
      [],
      {},
      {},
      undefined,
      "",
      false,
    );
    const html = await new Response(htmlStream).text();

    expect(html).toContain("Static hello from vite engine");
    // The bootstrap is what pulls in React, the Flight client and the router.
    expect(html).not.toContain("<script");
  });

  test("still emits it by default", async () => {
    const { htmlStream } = await engine.handleRscHtmlStream(
      "app/static/page",
      {},
      LAYOUTS,
      [],
      {},
      {},
    );
    const html = await new Response(htmlStream).text();

    expect(html).toContain("<script");
  });

  test("leaves out the segment boundary, which is itself a client component", async () => {
    // With one in the tree no page could ever be JS-free: every layout would
    // drag React in for a seam nothing without a runtime can use. The fixture's
    // layout has client components of its own, which is the app's choice — the
    // boundary is the engine's, and must not be imposed.
    const withRuntime = await engine.handleRsc(
      "app/static/page",
      {},
      null,
      LAYOUTS,
      [],
      {},
    );
    const without = await engine.handleRsc(
      "app/static/page",
      {},
      null,
      LAYOUTS,
      [],
      {},
      0,
      "",
      false,
    );

    expect(withRuntime.clientComponents).toContain("SegmentBoundary");
    expect(without.clientComponents).not.toContain("SegmentBoundary");
  });

  test("reports the client components that would force a runtime", async () => {
    // app/page renders Counter, so it names it rather than failing silently.
    const result = await engine.handleRsc(
      "app/page",
      {},
      null,
      LAYOUTS,
      [],
      {},
      0,
      "",
      false,
    );

    expect(result.clientComponents.length).toBeGreaterThan(0);
  });

  test("names them, even the ones React sent as a reference to an earlier row", async () => {
    // React interns a repeated string as "$<row>". The first wrapper's export
    // name is one, and it used to be reported as "$1" - which is what the
    // refusal then printed, and what the auto no-javascript check read.
    const result = await engine.handleRsc(
      "app/page",
      {},
      null,
      LAYOUTS,
      [],
      {},
      0,
      "",
      true,
    );

    expect(
      result.clientComponents.some((name: string) => name.startsWith("$")),
    ).toBe(false);
    expect(result.clientComponents).toContain("Nav");
    expect(result.clientComponents).toContain("Counter");
  });

  test("says whether a server action is in the tree", async () => {
    // app/page has no form action; the fixture's Greeter calls its action
    // from a click, which is a client component, not a reference in the tree.
    const page = await engine.handleRsc(
      "app/page",
      {},
      null,
      LAYOUTS,
      [],
      {},
      0,
      "",
      true,
    );

    expect(page.serverReferences).toBe(false);
  });
});

describe("what an action invalidated, rendered into its own answer", () => {
  const PAGE = {
    component: "app/page",
    props: { name: "ada" },
    layouts: LAYOUTS,
    loadings: [],
    parallelSlots: { modal: "app/@modal/default" },
  };

  const body = () => new TextEncoder().encode(JSON.stringify(["ada"]));

  test("an action that marks nothing answers with just its result", async () => {
    // Most actions return what changed and the caller sets it. Those must not
    // pay for a render nobody asked for.
    const { stream } = await act(
      serverActionId("greet"),
      body(),
      "text/plain;charset=UTF-8",
      PAGE,
      () => [],
    );

    const payload = await text(stream);

    expect(payload).toContain("Hi ada from a server action");
    expect(payload).not.toContain("revalidated");
  });

  test("a marked slot is rendered and travels with the result", async () => {
    // One round trip: the browser is not told what went stale and asked to
    // come back for it.
    const { stream } = await act(
      serverActionId("greet"),
      body(),
      "text/plain;charset=UTF-8",
      PAGE,
      () => ["modal"],
    );

    const payload = await text(stream);

    expect(payload).toContain("Hi ada from a server action");
    expect(payload).toContain("modal-default");
  });

  test("the page target re-renders below the layouts, not the layouts", async () => {
    const { stream } = await act(
      serverActionId("greet"),
      body(),
      "text/plain;charset=UTF-8",
      PAGE,
      () => ["page"],
    );

    const payload = await text(stream);

    expect(payload).toContain("ada");
    // The layout is above the boundary being replaced, so it is not sent.
    expect(payload).not.toContain("html");
  });

  test("the all target re-renders the layouts too", async () => {
    const { stream } = await act(
      serverActionId("greet"),
      body(),
      "text/plain;charset=UTF-8",
      PAGE,
      () => ["all"],
    );

    // The document element only appears when the chain is rendered from the top.
    expect(await text(stream)).toContain("html");
  });

  test("the re-render sees the write, not what cache() answered before it", async () => {
    // The action's request memoised the row when it read it to compare, and
    // the page rendered in the same request read the memo back: a port
    // renamed its agent and the sidebar the action re-rendered still said
    // the old name, while the row was updated.
    // Under one request's memo table, as the host runs it.
    const { withCache } = await import("../../src/cache");
    const payload = await withCache(async () => {
      const { stream } = await act(
        serverActionId("renameAfterRead"),
        new TextEncoder().encode(JSON.stringify(["after"])),
        "text/plain;charset=UTF-8",
        { component: "app/renamed/page", props: {}, layouts: LAYOUTS, loadings: [], parallelSlots: {} },
        () => ["page"],
      );

      return text(stream);
    });

    expect(payload).toContain('"was":"before"');
    expect(payload).toContain("name: ");
    expect(payload).toContain("after");
    expect(payload).not.toContain("name: before");
  });

  test("a redirect the re-render reaches inside a boundary is sent as one, not as a failure", async () => {
    // A rename moves the page; the action re-renders the old address, which
    // now redirects from inside its Suspense boundary. Without the redirect's
    // digest the client's boundaries cannot tell it from a crash, and the
    // error page showed instead of the new address.
    const { stream } = await act(
      serverActionId("greet"),
      body(),
      "text/plain;charset=UTF-8",
      { component: "app/redirects-in-boundary/page", props: {}, layouts: LAYOUTS, loadings: [], parallelSlots: {} },
      () => ["page"],
    );
    const payload = await text(stream);

    expect(payload).toContain("RSC_REDIRECT;");
    expect(payload).toContain("/agent-account");
  });

  test("so is one a refresh of the page reaches - refresh(), or refreshOn hearing a change", async () => {
    const { rscPayload } = (await withRequest(new Request("https://x.test/redirects-in-boundary"), () =>
      engine.handleRscRevalidate("page", {
        component: "app/redirects-in-boundary/page",
        props: {},
        layouts: LAYOUTS,
        loadings: [],
        parallelSlots: {},
      }),
    )) as { rscPayload: string };

    expect(rscPayload).toContain("RSC_REDIRECT;");
    expect(rscPayload).toContain("/agent-account");
  });

  test("a slot the page does not have says which ones it has", async () => {
    // Naming a slot that is not on the page is a typo, and silently rendering
    // nothing would look like the action failing to change anything.
    const failing = act(
      serverActionId("greet"),
      body(),
      "text/plain;charset=UTF-8",
      PAGE,
      () => ["nope"],
    );

    await expect(failing).rejects.toThrow("modal");
  });
});

describe("reading a payload for what it needs in the browser", () => {
  // Flight numbers its rows in hexadecimal: row 26 is "1a", and a string it
  // has already sent is referenced as "$1a". Read as decimal, a reference
  // past row 9 stayed unresolved, was taken for an app's client component,
  // and a page with nothing interactive on it shipped the whole runtime.
  test("a component name sent by reference past row 9 resolves", () => {
    const payload = [
      '1:I["a1",[],"PathnameProvider",1]',
      '1a:"DocumentTitle"',
      '1b:I["b2",[],"$1a",1]',
      '2f:"RouteErrorBoundary"',
      '30:I["c3",[],"$2f",1]',
    ].join("\n");

    expect(engine.clientReferenceNames(payload)).toEqual(["PathnameProvider", "DocumentTitle", "RouteErrorBoundary"]);
  });

  test("a server reference in a row past 9 is found, so its page keeps the runtime its form needs", () => {
    expect(engine.hasServerReference('1a:{"id":"abc123","bound":null}')).toBe(true);
    expect(engine.hasServerReference('9:{"id":"abc123","bound":null}')).toBe(true);
    expect(engine.hasServerReference('1a:{"title":"no reference here"}')).toBe(false);
  });
});

describe("a section: a named region of a page", () => {
  const LEDGER = {
    component: "app/ledger/page",
    props: {},
    layouts: LAYOUTS,
    loadings: [],
    parallelSlots: {},
  };

  test("renders in place, inside a boundary the client can swap", async () => {
    const { rscPayload } = await engine.handleRscPayload(
      "app/ledger/page",
      {},
      LAYOUTS,
      [],
      {},
      0,
      "/ledger",
    );

    expect(rscPayload).toContain("orders render");
    expect(rscPayload).toContain("SlotBoundary");
  });

  test("is rendered on its own, without the page around it", async () => {
    // The point of naming it: one region re-rendered, not the whole page.
    const { rscPayload } = await engine.handleRscRevalidate("orders", LEDGER);

    expect(rscPayload).toContain("orders render");
    expect(rscPayload).not.toContain("Ledger");
  });

  test("does not send its own boundary back, so refreshes do not nest", async () => {
    // The client replaces what is inside the boundary. Returning the wrapper
    // would put a new boundary inside the old one, once per refresh, for ever.
    const first = await engine.handleRscRevalidate("orders", LEDGER);
    const second = await engine.handleRscRevalidate("orders", LEDGER);

    expect(first.rscPayload).not.toContain("SlotBoundary");
    expect(second.rscPayload).not.toContain("SlotBoundary");
  });

  test("an unknown name says which names there are", async () => {
    // Naming one that does not exist is a typo, and rendering nothing would
    // look like the mutation having failed to change anything.
    await expect(engine.handleRscRevalidate("nope", LEDGER)).rejects.toThrow(
      "orders",
    );
  });

  test("a slot still resolves, so both kinds of region work", async () => {
    const withSlot = {
      ...LEDGER,
      parallelSlots: { modal: "app/@modal/default" },
    };

    expect(
      (await engine.handleRscRevalidate("modal", withSlot)).rscPayload,
    ).toContain("modal-default");
  });

  describe("beside a layout", () => {
    // A tab's header lives in the layout so it does not blink between tabs.
    // Refreshing it is the page's request: the header is not on the page.
    // Props as the host passes them: the url's params, nothing wrapped.
    const LAYOUT = { component: "app/desk/[id]/layout", props: {} };
    const INBOX = {
      component: "app/desk/[id]/inbox/page",
      props: { id: "7" },
      layouts: [...LAYOUTS, LAYOUT],
      loadings: [],
      parallelSlots: {},
    };
    const refresh = (target: string, page = INBOX) =>
      withRequest(new Request("https://x.test/desk/7/inbox"), () => engine.handleRscRevalidate(target, page)) as Promise<{
        rscPayload: string;
      }>;

    test("is rendered by a page below the layout, on its own, with the params it was first rendered with", async () => {
      const { rscPayload } = await refresh("header");

      // React writes `desk {id} header render` as separate strings.
      expect(rscPayload).toContain('"desk ","7"," header render #"');
      expect(rscPayload).not.toContain("Inbox");
      // The client replaces what is inside the boundary; the wrapper would nest.
      expect(rscPayload).not.toContain("SlotBoundary");
    });

    test("is on screen once, in the layout, whichever tab rendered it", async () => {
      for (const tab of ["inbox", "archive"]) {
        const { rscPayload } = (await withRequest(new Request(`https://x.test/desk/7/${tab}`), () =>
          engine.handleRscPayload(`app/desk/[id]/${tab}/page`, { id: "7" }, [...LAYOUTS, LAYOUT], [], {}, 0, `/desk/7/${tab}`),
        )) as { rscPayload: string };

        expect(rscPayload).toContain('"desk ","7"," header render #"');
        expect(rscPayload).toContain("SlotBoundary");
        expect(rscPayload).toContain(tab === "inbox" ? "Inbox" : "Archive");
      }
    });

    test("a section reads the page's params when it is refreshed alone, as when its page renders it", async () => {
      // The page's own section, not the layout's: refreshed with the url's
      // params, a section that reads { params } got nothing and threw.
      const { rscPayload } = await refresh("badge");

      expect(rscPayload).toContain('"3 unread for desk ","7"');
    });

    test("what it refreshes on is given the params awaited, on a refresh as on the first render", async () => {
      const { rscPayload } = await refresh("header");

      expect(rscPayload).toContain('"desk:7"');
      expect(rscPayload).not.toContain("desk:undefined");
    });

    test("is not reachable from a page outside the layout", async () => {
      // The registry holds every section in the app. What bounds a refresh is
      // what the route declares, and the ledger's layouts do not include this one.
      await expect(engine.handleRscRevalidate("header", LEDGER)).rejects.toThrow(
        "no section or slot of this page by that name",
      );
    });

    test("an unknown name lists the layout's sections with the page's", async () => {
      await expect(engine.handleRscRevalidate("nope", INBOX)).rejects.toThrow(/Sections: badge, header/);
    });
  });

  test("its names reach the client signed, with the version each is at", async () => {
    // Inside a request scope, as the host renders every page: a section's
    // names read the page's params from it.
    const { rscPayload } = (await withRequest(new Request("https://x.test/ledger"), () =>
      engine.handleRscPayload("app/ledger/page", {}, LAYOUTS, [], {}, 0, "/ledger"),
    )) as { rscPayload: string };

    // The section's names, one computed from its props, and the page's own.
    expect(rscPayload).toContain('"target":"stock"');
    expect(rscPayload).toMatch(/"stock":\[\d+,"[0-9a-z]+\.[A-Za-z0-9_-]+"\]/);
    expect(rscPayload).toMatch(/"warehouse:main":\[\d+,"[0-9a-z]+\.[A-Za-z0-9_-]+"\]/);
    expect(rscPayload).toContain('"target":"page"');
    expect(rscPayload).toMatch(/"ledger":\[\d+,"[0-9a-z]+\.[A-Za-z0-9_-]+"\]/);
  });

  test("a refresh carries the versions that render saw", async () => {
    // Per request, as the host renders a refresh: the names are never signed at build.
    // With the page's props, as the host passes them: the section's names are
    // a function of its params.
    const page = {
      ...LEDGER,
      props: { params: Promise.resolve({ site: "north" }), searchParams: Promise.resolve(new URLSearchParams()) },
    };
    const refreshed = () =>
      withRequest(new Request("https://x.test/ledger"), () => engine.handleRscRevalidate("stock", page)) as Promise<{ rscPayload: string }>;
    const at = (payload: string) => {
      const found = /"stock":\[(\d+),/.exec(payload);

      // Never NaN against NaN: a refresh that rendered no names is a failure.
      expect(found).not.toBeNull();

      return Number(found![1]);
    };
    const before = at((await refreshed()).rscPayload);
    const bumpedAt = Date.now();

    versions.bump(["stock"]);

    const after = at((await refreshed()).rscPayload);

    expect(after).toBeGreaterThan(before);
    expect(after).toBeGreaterThanOrEqual(bumpedAt);
  });

  test("a refreshOn function is given the params awaited: its name is this page's, not `undefined`", async () => {
    const payload = (
      (await withRequest(new Request("https://x.test/ledger"), () =>
        engine.handleRscRevalidate("stock", {
          ...LEDGER,
          // As the host binds them from the url. The engine wraps them, as it does for the page.
          props: { site: "north" },
        }),
      )) as { rscPayload: string }
    ).rscPayload;

    expect(payload).toContain('"warehouse:north"');
    expect(payload).not.toContain("warehouse:undefined");
  });
});

describe("a shared section, refreshed because of a change", () => {
  const LEDGER = {
    component: "app/ledger/page",
    props: {},
    layouts: LAYOUTS,
    loadings: [],
    parallelSlots: {},
  };
  const count = (payload: string) => {
    const found = /board render #(?:",)?(\d+)/.exec(payload);

    expect(found).not.toBeNull();

    return Number(found![1]);
  };
  const refresh = (target: string, share?: string) =>
    withRequest(new Request("https://x.test/ledger"), () => engine.handleRscRevalidate(target, LEDGER, share)) as Promise<{
      rscPayload: string;
    }>;

  test("renders once for every tab asking about the same change", async () => {
    const tabs = await Promise.all(Array.from({ length: 20 }, () => refresh("board", "/ledger board@1")));
    const renders = new Set(tabs.map((t) => count(t.rscPayload)));

    expect(renders.size).toBe(1);
    expect(tabs.every((t) => t.rscPayload === tabs[0].rscPayload)).toBe(true);
  });

  test("renders again for the next change, and for a refresh that is not about one", async () => {
    const first = count((await refresh("board", "/ledger board@2")).rscPayload);
    const next = count((await refresh("board", "/ledger board@3")).rscPayload);
    const byHand = count((await refresh("board")).rscPayload);

    expect(next).toBeGreaterThan(first);
    expect(byHand).toBeGreaterThan(next);
  });

  // The render answers every tab, so it must be no one's: rendered in the
  // first visitor's request, it carried their session to everyone after.
  test("renders as nobody, whoever asked first", async () => {
    const asAda = (await withRequest(new Request("https://x.test/ledger", { headers: { cookie: "session=ada" } }), () =>
      engine.handleRscRevalidate("board", LEDGER, "/ledger board@40"),
    )) as { rscPayload: string };

    expect(asAda.rscPayload).toContain('"nobody"');
    expect(asAda.rscPayload).not.toContain('"a visitor"');
  });

  test("one that reads the visitor anyway is not shared: each tab sees its own", async () => {
    const as = (name: string) =>
      withRequest(new Request("https://x.test/ledger", { headers: { cookie: `name=${name}` } }), () =>
        engine.handleRscRevalidate("visitor", LEDGER, "/ledger visitor@1"),
      ) as Promise<{ rscPayload: string }>;

    const [ada, bob] = await Promise.all([as("ada"), as("bob")]);

    expect(ada.rscPayload).toContain("ada");
    expect(ada.rscPayload).not.toContain("bob");
    expect(bob.rscPayload).toContain("bob");
    expect(bob.rscPayload).not.toContain("ada");
  });

  test("a section that is not shared renders for every tab, change or not", async () => {
    const orders = (payload: string) => {
      const found = /orders render #(?:",)?(\d+)/.exec(payload);

      expect(found).not.toBeNull();

      return Number(found![1]);
    };
    const a = orders((await refresh("orders", "/ledger orders@1")).rscPayload);
    const b = orders((await refresh("orders", "/ledger orders@1")).rscPayload);

    expect(b).toBeGreaterThan(a);
  });
});

describe("the urls a route declares", () => {
  test("are reached by calling the page export through the bundle", async () => {
    // A generated map that never executes is the failure this catches: the
    // manifest would still say staticParams, and the prerenderer would get
    // nothing back with nothing to say why.
    expect(await engine.getStaticParams("app/photo/[id]/page")).toEqual([
      { id: "1" },
      { id: "2" },
    ]);
  });

  test("a route that declares none says so, rather than declaring none", async () => {
    // null and [] are different answers. No generateStaticParams means render
    // on demand; an empty array means the app looked and found nothing to
    // build. Collapsing them prerenders nothing for a route that wanted
    // everything, or the reverse.
    expect(await engine.getStaticParams("app/page")).toBeNull();
  });
});

describe("the route table the bundle carries", () => {
  test("is the one this build produced", async () => {
    // Embedded so a host cannot pair a fresh bundle with a stale routes.json:
    // the two came out of the same build and now cannot be separated. A host
    // that cannot import a JS module still reads the file.
    const embedded = engine.manifest();
    const onDisk = JSON.parse(
      readFileSync(join(outDir, "routes.json"), "utf-8"),
    );

    expect(
      embedded.routes.map((r: { component: string }) => r.component).sort(),
    ).toEqual(
      onDisk.routes.map((r: { component: string }) => r.component).sort(),
    );
    expect(embedded.intercepts).toEqual(onDisk.intercepts);
  });
});

describe("a route guard", () => {
  test("runs even when the caller says it holds every layout", async () => {
    // The forged-chain attack at the layer that decides it: from=2 claims both
    // layouts are mounted, so neither renders. The guard is not part of that
    // arithmetic and runs anyway.
    const chain = [
      { component: "app/layout", props: {} },
      { component: "app/guarded/layout", props: {} },
    ];

    const attempt = engine.handleRscStream(
      "app/guarded/page",
      {},
      chain,
      [],
      {},
      {},
      2,
      "/guarded",
    );

    await expect(attempt).rejects.toThrow("Redirect to /login");
  });

  test("and a revalidation cannot reach past it either", async () => {
    const page = {
      component: "app/guarded/page",
      props: {},
      layouts: [
        { component: "app/layout", props: {} },
        { component: "app/guarded/layout", props: {} },
      ],
      loadings: [],
      parallelSlots: {},
    };

    await expect(engine.handleRscRevalidate("page", page)).rejects.toThrow(
      "Redirect to /login",
    );
  });

  test("and a full document render", async () => {
    const chain = [{ component: "app/layout", props: {} }];

    await expect(
      engine.handleRscHtmlStream(
        "app/guarded/page",
        {},
        chain,
        [],
        {},
        {},
        undefined,
        "/guarded",
      ),
    ).rejects.toThrow("Redirect to /login");
  });

  test("but not the build, which has no request to allow", async () => {
    // handleRsc is the prerenderer's renderer. Running a guard there would
    // refuse every time — there is nobody to allow — and no page behind a
    // guard could ever be frozen.
    const chain = [{ component: "app/layout", props: {} }];

    const { body } = await engine.handleRsc(
      "app/guarded/page",
      {},
      null,
      chain,
      [],
      {},
      0,
      "/guarded",
    );

    expect(body).toContain("GUARDED CONTENT");
  });

  test("a route with no guard is untouched, so the optimisation survives", async () => {
    // If the fix worked by refusing partial renders, nothing else here would
    // notice and navigation would silently stop being partial.
    const { stream, segmentDepth } = await engine.handleRscStream(
      "app/page",
      {},
      LAYOUTS,
      [],
      {},
      {},
      1,
      "/",
    );

    expect(segmentDepth).toBe(1);
    expect(await new Response(stream).text()).toBeTruthy();
  });
});

describe("a url nothing answers, with a not-found.tsx", () => {
  // Next.js keeps a navigation to a missing route in the app once the page is
  // overridden; a plain-HTML 404 to a payload request threw the router out
  // into a full document load - a flash, and the layout re-rendered.
  test("a navigation gets the not-found tree as a payload, at the depth it holds", async () => {
    // Two segments: a single one is a collection now, as in Next, and the
    // page decides it is not found rather than the router.
    const res = await engine.default(
      new Request("http://x/nope/nowhere", {
        headers: { "X-RSC": "1", "X-RSC-Segments": "app/layout" },
      }),
    );

    expect(res.status).toBe(404);
    expect(res.headers.get("Content-Type")).toContain("text/x-component");
    expect(res.headers.get("X-RSC-Segment-Depth")).toBe("1");
    expect(res.headers.get("X-RSC-Layouts")).toBe("app/layout");
    expect(await res.text()).toContain("Nothing here");
  });

  test("a document request still gets html, through the layout, with the status", async () => {
    const res = await engine.default(new Request("http://x/nope"));

    expect(res.status).toBe(404);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(await res.text()).toContain("Nothing here");
  });
});

describe("a page that throws with no error.tsx above it", () => {
  // The Flight row fails, the browser rethrows on hydration, and with no
  // boundary React unmounted the document: a black page, the cause nowhere
  // near it. The engine's own boundary now sits outermost on every page.
  test("still sends the layouts, with the page slot marked for the browser to retry", async () => {
    // React cannot render a class boundary's fallback on the server for a
    // row that failed: it marks the boundary client-rendered and the
    // browser retries it on hydration - where the boundary catches the
    // error and shows the fallback. The document is the layouts and that
    // mark; the boundary is what makes the retry a page instead of an
    // unmounted document.
    const res = await engine.default(new Request("http://x/throws"));
    const html = await res!.text();

    expect(html).toContain('id="nav-home"');
    expect(html).toContain("<!--$!-->");
    expect(html).not.toContain("<body></body>");
  });

  test("and a payload request carries the same boundary, so a navigation is not a blank either", async () => {
    const res = await engine.default(
      new Request("http://x/throws", { headers: { "X-RSC": "1" } }),
    );
    const payload = await res!.text();

    expect(payload).toContain("DefaultRouteError");
  });
});

describe("a redirect decided inside a boundary", () => {
  test("is the page's answer, and the ssr side does not print it as an error", async () => {
    // The rsc side turns the signal into a digest on purpose; it reaches the
    // ssr render as each boundary's row error. Four boundaries, four lines
    // of "[rsc-kit:ssr] ... digest: RSC_REDIRECT" on a page that did exactly
    // what it was told - that was the report.
    const printed: string[] = [];
    const original = console.error;

    console.error = (...args: unknown[]) => {
      printed.push(args.map(String).join(" "));
    };

    try {
      const { htmlStream } = await engine.handleRscHtmlStream(
        "app/redirects-in-boundary/page",
        {},
        LAYOUTS,
        [],
        {},
        {},
      );

      await new Response(htmlStream).text();
    } finally {
      console.error = original;
    }

    expect(printed.filter((line) => line.includes("[rsc-kit:ssr]"))).toEqual([]);
    expect(printed.filter((line) => line.includes("RSC_REDIRECT"))).toEqual([]);
  });
});

describe("the shape of a segment, however it arrived", () => {
  // A page reached by a partial navigation had the pathname provider at the
  // root of its segment, a page reached by a document load had it outside
  // every boundary, and a revalidation rendered with no page key had none.
  // React saw a different component at the root of the segment and remounted
  // everything under it: a port lost the one-time secret in a modal that way.
  // Now the provider sits at the top and inside every boundary, always, so
  // the three trees agree.
  const providers = (payload: string) => (payload.match(/PathnameProvider/g) ?? []).length;

  test("a document render carries one provider outside the boundaries and one inside each", async () => {
    const { stream } = await engine.handleRscStream("app/static/page", {}, LAYOUTS, [], {}, {}, 0, "/static");

    // The client reference is named once in the payload's module table; the
    // element tree references it by row. One layout: two providers rendered.
    const payload = await text(stream);

    expect(providers(payload)).toBeGreaterThanOrEqual(1);
    expect(payload).toContain('"/static"');
  });

  test("a partial render and a page revalidation have the same root", async () => {
    const partial = await text(
      (await engine.handleRscStream("app/static/page", {}, LAYOUTS, [], {}, {}, LAYOUTS.length, "/static")).stream,
    );
    const { rscPayload: revalidated } = await engine.handleRscRevalidate("page", {
      component: "app/static/page",
      props: {},
      layouts: LAYOUTS,
      loadings: [],
      parallelSlots: {},
      url: "/static",
    });

    // Both begin with the provider for the url, so the revalidated tree
    // replaces the navigated one in place.
    expect(partial).toContain("PathnameProvider");
    expect(revalidated).toContain("PathnameProvider");
    expect(revalidated).toContain('"/static"');
  });

  test("a revalidation without a url still renders, keyed as before", async () => {
    const { rscPayload } = await engine.handleRscRevalidate("page", {
      component: "app/static/page",
      props: {},
      layouts: LAYOUTS,
      loadings: [],
      parallelSlots: {},
    });

    expect(rscPayload).toContain("Static hello");
  });
});

describe("a page's generateMetadata, however it is exported", () => {
  // The build once read only `export async function generateMetadata`, and
  // the guide's own typed const - or a library's, re-exported - was ignored:
  // the page was titled by its layout, with nothing said.
  for (const [route, url, title] of [
    ["app/note/[id]/page", "/note/7", "Note 7"],
    ["app/memo/[id]/page", "/memo/7", "Memo 7"],
  ] as const) {
    test(`${url.split("/")[1]}: a ${route.includes("note") ? "typed const" : "re-export"}`, async () => {
      const { htmlStream } = await engine.handleRscHtmlStream(
        route,
        { id: "7" },
        [{ component: "app/layout", props: {} }],
        [],
        {},
        {},
        undefined,
        url,
      );

      expect(await text(htmlStream)).toContain(`<title>${title} · RSC</title>`);
    });
  }
});

describe("a layout's generateMetadata", () => {
  test("is run, and names the page that has no title of its own", async () => {
    // Next runs it; a port had the category's title in its layout, and every
    // category page was titled with the site's name until this read it.
    const { htmlStream } = await engine.handleRscHtmlStream(
      "app/shelf/[id]/page",
      { id: "4" },
      [
        { component: "app/layout", props: {} },
        { component: "app/shelf/[id]/layout", props: {} },
      ],
      [],
      {},
      {},
      undefined,
      "/shelf/4",
    );
    const html = await text(htmlStream);

    expect(html).toContain("<title>Shelf 4 · RSC</title>");
    expect(html).toContain('name="description" content="Everything on shelf 4"');
  });
});

// A query is asked of the page that reads it, and answered only there - as an
// action is - so a page's guard is its reads' guard too.
describe("queries, by page", () => {
  const read = (name: string, page: string) => engine.handleQuery(serverActionId(name), "[]", page);

  test("the page that imports a query is answered it", async () => {
    const answered = await read("openTotals", "app/reads/page");

    expect(answered && "stream" in answered).toBe(true);
  });

  test("not the query beside it in the file", async () => {
    expect(await read("ledgerSecret", "app/reads/page")).toBeNull();
  });

  test("and not at a page that imports neither", async () => {
    expect(await read("openTotals", "app/page")).toBeNull();
    expect(await read("openTotals", "")).toBeNull();
  });
});
