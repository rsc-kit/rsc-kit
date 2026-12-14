// Rendering pages at build time, against the real fixture bundle.
//
// The engine renders; the prerenderer decides what to render and what to keep.
// These assert on those decisions — which urls exist, which pages can be
// frozen, and whether what came out can actually be served back at the depth a
// client asks for.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prerender, pathKey, urlFor, urlsToBuild } from "../../src/prerender";
import { exportSite } from "../../src/export";
import { normaliseContentSecurityPolicy } from "../../src/csp";
import { createHash } from "node:crypto";
import { prerenderedFrom, writeTo } from "../../src/files";
import type { PrerenderResult } from "../../src/prerender";
import type { RouteManifest } from "../../src/manifest";

/** The fixture app minus the route that fails on purpose. */
function withoutThrowing(manifest: RouteManifest): RouteManifest {
  return {
    ...manifest,
    routes: manifest.routes.filter(
      (r) => r.component !== "app/throws-in-boundary/page" && r.component !== "app/throws/page",
    ),
  };
}

/** Only that route, for the test that wants the failure. */
function onlyThrowing(manifest: RouteManifest): RouteManifest {
  return {
    ...manifest,
    routes: manifest.routes.filter(
      (r) => r.component === "app/throws-in-boundary/page",
    ),
  };
}
import { createRscHandler } from "../../src/host";
import { buildFixtureOnce, bundlePath as goBundlePath } from "./goHost";
import { assertServerRuntime } from './serverRuntime'

assertServerRuntime('prerender.test.ts')

const packageRoot = join(import.meta.dir, "../..");
// The one shared build — see goHost.ts for why there can only be one.
const bundlePath = goBundlePath;

let engine: any;
let outDir: string;
let results: Awaited<ReturnType<typeof prerender>>;

beforeAll(async () => {
  // One build per process, through the shared helper.
  //
  // It rebuilds when any source file is newer than the bundle, which keeps the
  // reason this used to be unconditional: a fixture page added since the last
  // run would otherwise be missing, and the failure reads as the prerenderer
  // ignoring a route rather than as a stale build.
  //
  // Unconditional was also a race. This directory is shared — only one
  // @vitejs/plugin-rsc bundle can be live in a process — and a rebuild empties
  // it before rewriting it, so a file reading the bundle while this one
  // rebuilt saw ENOENT. It never reproduced locally, where the files run in
  // sequence.
  await buildFixtureOnce();

  engine = await import(bundlePath);
  engine.installHostFn(async () => ({ display: "ada" }));

  outDir = mkdtempSync(join(tmpdir(), "rsc-prerender-"));
  results = await prerender({
    engine,
    write: writeTo(outDir),
    // The build that froze these pages is the one serving them, which is
    // what the host checks before it resumes a shell.
    version: await engine.buildId(),
    // One fixture fails on purpose, for the test below. The build refuses a
    // route it cannot store, so leaving it in would fail this setup and take
    // every other test with it.
    manifest: withoutThrowing(engine.manifest()),
  });

  // Every fixture route gets a shell probe, and the slow ones are slow on
  // purpose — the budget has to cover the build plus all of them.
}, 180_000);

afterAll(() => {
  rmSync(outDir, { recursive: true, force: true });
});

const wrote = (name: string) => existsSync(join(outDir, name));
const resultFor = (url: string) => results.find((r) => r.url === url);

describe("a guarded route", () => {
  test("is frozen like any other, because the guard is a serving decision", async () => {
    // Whether the content is the same for everyone, and whether a caller may
    // see it, are different questions. The build answers the first. The host
    // runs the middleware before it hands the file over.
    const results = await prerender({
      engine: {
        handleRscPprShell: async () => ({
          shellHtml: "<p>fine</p>",
          timedOut: false,
          usedDynamicApis: false,
        }),
        handleRsc: async () => ({
          body: "<p>fine</p>",
          rscPayload: "",
          clientChunks: {},
          usedDynamicApis: false,
          clientComponents: [],
        }),
        handleRscPayload: async () => ({ rscPayload: "" }),
      } as never,
      write: async () => {},
      manifest: {
        version: 1,
        build: { output: "server", exportPath: "dist", payloadName: "" },
        routes: [
          {
            component: "app/admin/page",
            segments: [{ type: "static", value: "admin" }],
            layouts: [],
            loadings: [],
            middleware: ["app/admin/middleware"],
            slots: {},
            sections: [],
            staticParams: false,
          },
        ],
        intercepts: [],
      } as never,
    });

    expect(results[0].type).toBe("frozen");
  });
});

describe("a page that fails to render", () => {
  test("is reported with the server's own message, not React's production stand-in", async () => {
    // The shell's error is the same failure decoded by the HTML render, where
    // React's production build omits the message. Reported first, it was all
    // the build output and explain_route ever showed.
    const results = await prerender({
      engine: {
        handleRscPprShell: async () => ({
          shellHtml: "",
          timedOut: false,
          usedDynamicApis: false,
          error:
            "An error occurred in the Server Components render. The specific message is omitted in production builds.",
          renderFailure: "connect ECONNREFUSED 127.0.0.1:5432",
        }),
        handleRsc: async () => ({ body: "", rscPayload: "", clientChunks: {}, usedDynamicApis: false, clientComponents: [] }),
        handleRscPayload: async () => ({ rscPayload: "" }),
      } as never,
      write: async () => {},
      manifest: {
        version: 1,
        build: { output: "server", exportPath: "dist", payloadName: "" },
        routes: [
          {
            component: "app/orders/page",
            segments: [{ type: "static", value: "orders" }],
            layouts: [],
            loadings: [],
            middleware: [],
            slots: {},
            sections: [],
            staticParams: false,
          },
        ],
        intercepts: [],
      } as never,
    }).catch((error: { routes?: { reason?: string }[] }) => error.routes ?? []);

    expect(results[0]?.reason).toContain("ECONNREFUSED");
    expect(results[0]?.reason).not.toContain("omitted in production");
  });
});

describe("a page waiting on the backend", () => {
  const reasonFor = async (shellHtml: string) => {
    const results = await prerender({
      engine: {
        handleRscPprShell: async () => ({
          shellHtml,
          timedOut: true,
          usedDynamicApis: true,
          dynamicBecause: ['rpc("RegisterPage.props")'],
          postponed: {},
        }),
        handleRsc: async () => ({ body: "", rscPayload: "", clientChunks: {}, usedDynamicApis: true, clientComponents: [] }),
        handleRscPayload: async () => ({ rscPayload: "" }),
      } as never,
      write: async () => {},
      manifest: {
        version: 1,
        build: { output: "server", exportPath: "dist", payloadName: "" },
        routes: [
          {
            component: "app/register/page",
            segments: [{ type: "static", value: "register" }],
            layouts: [],
            loadings: [],
            middleware: [],
            slots: {},
            sections: [],
            staticParams: false,
          },
        ],
        intercepts: [],
      } as never,
    }).catch((error: { routes?: { reason?: string }[] }) => error.routes ?? []);

    return results[0]?.reason;
  };

  test("names the call, and does not say its data was slow", async () => {
    expect(await reasonFor("<p>shell</p>")).toBe('rpc("RegisterPage.props") streams per request; the rest is stored');
  });

  test("and names it when nothing can paint", async () => {
    expect(await reasonFor("")).toStartWith('waits on rpc("RegisterPage.props") before anything can paint.');
  });
});

describe("pages waiting out the budget", () => {
  // Pages the build can never finish - a cookie, a pattern's params - spend
  // the whole budget waiting. 574 of them held a slot each for it and took
  // 294 s, of which the rendering was about four.
  const manifestOf = (count: number) =>
    ({
      version: 1,
      build: { output: "server", exportPath: "dist", payloadName: "" },
      routes: Array.from({ length: count }, (_, i) => ({
        component: `app/p${i}/page`,
        segments: [{ type: "static", value: `p${i}` }],
        layouts: [],
        loadings: [],
        middleware: [],
        slots: {},
        sections: [],
        staticParams: false,
      })),
      intercepts: [],
    }) as never;

  // Each probe works, then waits out a budget with nothing left to do.
  const engineThatWaits = (budgetMs: number, saysQuiet: boolean) => {
    let working = 0;
    let mostWorking = 0;
    const engine = {
      handleRscPprShell: async (...args: unknown[]) => {
        const onQuiet = args[8] as (() => void) | undefined;

        working++;
        mostWorking = Math.max(mostWorking, working);
        await Bun.sleep(5);
        working--;
        if (saysQuiet) onQuiet?.();
        await Bun.sleep(budgetMs);

        return { shellHtml: "<p>shell</p>", timedOut: true, usedDynamicApis: true, postponed: {} };
      },
      handleRsc: async () => ({ body: "", rscPayload: "", clientChunks: {}, usedDynamicApis: true, clientComponents: [] }),
      handleRscPayload: async () => ({ rscPayload: "" }),
    };

    return { engine, mostWorking: () => mostWorking };
  };

  test("wait beside each other rather than in turn", async () => {
    const { engine, mostWorking } = engineThatWaits(200, true);
    const started = Date.now();
    const results = await prerender({
      engine: engine as never,
      write: async () => {},
      manifest: manifestOf(8),
      concurrency: 1,
    });

    // In turn this is 8 x 200 ms.
    expect(Date.now() - started).toBeLessThan(800);
    expect(results.every((r) => r.type === "shell")).toBe(true);
    // Rendering itself is still one at a time.
    expect(mostWorking()).toBe(1);
  });

  test("an engine that never says quiet keeps the slot, as before", async () => {
    const { engine, mostWorking } = engineThatWaits(50, false);
    const started = Date.now();

    await prerender({
      engine: engine as never,
      write: async () => {},
      manifest: manifestOf(4),
      concurrency: 1,
    });

    expect(Date.now() - started).toBeGreaterThanOrEqual(200);
    expect(mostWorking()).toBe(1);
  });
});

describe("a page with nothing to hydrate", () => {
  // The manifest for one static route.
  const manifestFor = () =>
    ({
      version: 1,
      build: { output: "server", exportPath: "dist", payloadName: "" },
      routes: [
        {
          component: "app/about/page",
          segments: [{ type: "static", value: "about" }],
          layouts: [],
          loadings: [],
          middleware: [],
          slots: {},
          sections: [],
          staticParams: false,
        },
      ],
      intercepts: [],
    }) as never;

  // An engine whose bootstrap render reports the given tree, and whose bare
  // render is distinguishable from it.
  const engineFor = (clientComponents: string[], serverReferences = false) => {
    const calls: boolean[] = [];
    const engine = {
      handleRscPprShell: async () => ({
        shellHtml: "<p>fine</p>",
        timedOut: false,
        usedDynamicApis: false,
      }),
      handleRsc: async (...args: unknown[]) => {
        const shipsJs = args[8] as boolean;
        calls.push(shipsJs);

        return {
          body: shipsJs
            ? "<body><p>fine</p><script>boot</script></body>"
            : "<body><p>fine</p></body>",
          rscPayload: shipsJs ? "with-wrappers" : "bare",
          clientChunks: {},
          usedDynamicApis: false,
          clientComponents,
          serverReferences,
        };
      },
      handleRscPayload: async () => ({ rscPayload: "" }),
    };

    return { engine: engine as never, calls };
  };

  const run = async (
    clientComponents: string[],
    serverReferences = false,
    serviceWorker = false,
  ) => {
    const written = new Map<string, string>();
    const { engine, calls } = engineFor(clientComponents, serverReferences);
    const [result] = await prerender({
      engine,
      write: async (name: string, contents: string) =>
        void written.set(name, contents),
      manifest: manifestFor(),
      serviceWorker,
    });

    return { result, calls, written };
  };

  test("is stored without the bootstrap, and says so", async () => {
    // Only the engine's own wrappers in the tree: nothing of the app's to
    // hydrate, so the document is rendered once more without the runtime.
    const { result, calls, written } = await run([
      "SegmentBoundary",
      "DocumentTitle",
      "PathnameProvider",
    ]);

    expect(result.type).toBe("frozen");
    expect(result.note).toBe("no client components, so ships no javascript");
    expect(calls).toEqual([true, false]);
    expect(written.get("about.html")).toBe("<body><p>fine</p></body>");
  });

  test("keeps the flight payload from the bootstrap render", async () => {
    // A Link elsewhere navigating here fetches the payload and expects the
    // wrappers the bootstrap render puts in.
    const { written } = await run(["SegmentBoundary"]);

    expect(written.get("about.flight")).toBe("with-wrappers");
  });

  test("keeps the runtime when the app rendered a client component", async () => {
    const { result, calls } = await run(["SegmentBoundary", "Counter"]);

    expect(result.note).toBeUndefined();
    expect(calls).toEqual([true]);
  });

  test("keeps the runtime when a server action is in the tree", async () => {
    // A form posting to a server function needs React to submit it.
    const { result, calls } = await run(["SegmentBoundary"], true);

    expect(result.note).toBeUndefined();
    expect(calls).toEqual([true]);
  });

  test("still registers the service worker, in one line, when the app has one", async () => {
    // The runtime would have registered it after load. Without the runtime
    // that line is put in its place, so a visitor who lands here first still
    // gets the worker the second visit is for.
    const { written } = await run(["SegmentBoundary"], false, true);
    const html = written.get("about.html")!;

    // Inline in the document, so it runs while the page is still parsing:
    // `load` cannot have fired yet, which is why this one may wait for it
    // where the runtime's registration - after the boot payload - cannot.
    expect(html).toContain("navigator.serviceWorker.register('/sw.js')");
    expect(html).not.toContain("boot");

    const { written: without } = await run(["SegmentBoundary"], false, false);

    expect(without.get("about.html")).not.toContain("serviceWorker");
  });

  test("inlines a small stylesheet into a page with no runtime", async () => {
    // One request and a round trip off the critical path.
    const written = new Map<string, string>();
    const { engine } = engineFor(["SegmentBoundary"]);
    const base = engine as unknown as {
      handleRsc: (...a: unknown[]) => Promise<Record<string, unknown>>;
    };
    const withLink = {
      ...base,
      handleRsc: async (...args: unknown[]) => ({
        ...(await base.handleRsc(...args)),
        body: '<head><link rel="stylesheet" href="/assets/app.css" data-precedence="x"/><link rel="stylesheet" href="/assets/big.css"/></head><body><p>fine</p></body>',
      }),
    };

    const [result] = await prerender({
      engine: withLink as never,
      write: async (name: string, contents: string) =>
        void written.set(name, contents),
      manifest: manifestFor(),
      stylesheet: (href) =>
        href === "/assets/app.css" ? "body{color:red}" : null,
    });

    const html = written.get("about.html")!;

    expect(html).toContain("<style>body{color:red}</style>");
    expect(html).not.toContain('href="/assets/app.css"');
    expect(result.note).toBe(
      "no client components, so ships no javascript; stylesheet inlined",
    );
    // Declined by the reader: left exactly as it was.
    expect(html).toContain('<link rel="stylesheet" href="/assets/big.css"/>');
  });

  test("inlines it into a page that hydrates too, keeping the link for React", async () => {
    // React finds its stylesheets by link[rel=stylesheet][href] and inserts
    // one that is missing - fetching the file again. Kept as print, it is
    // found, and it neither blocks a paint nor applies on screen.
    const written = new Map<string, string>();
    const { engine } = engineFor(["SegmentBoundary", "Counter"]);
    const base = engine as unknown as {
      handleRsc: (...a: unknown[]) => Promise<Record<string, unknown>>;
    };
    const withLink = {
      ...base,
      handleRsc: async (...args: unknown[]) => ({
        ...(await base.handleRsc(...args)),
        body: '<head><link rel="stylesheet" href="/assets/app.css" data-precedence="x"/><link rel="stylesheet" href="/assets/wide.css" media="(min-width: 60em)"/></head><body><p>fine</p></body>',
      }),
    };

    await prerender({
      engine: withLink as never,
      write: async (name: string, contents: string) =>
        void written.set(name, contents),
      manifest: manifestFor(),
      stylesheet: () => "body{color:red}",
    });

    const html = written.get("about.html")!;

    expect(html).toContain(
      '<style>body{color:red}</style><link rel="stylesheet" href="/assets/app.css" data-precedence="x" media="print">',
    );
    // A sheet with its own media query applies only sometimes: left alone.
    expect(html).toContain('<link rel="stylesheet" href="/assets/wide.css" media="(min-width: 60em)"/>');
  });
});

describe("which urls exist", () => {
  test("a route with no params is one url", () => {
    expect(
      urlFor({ segments: [{ type: "static", value: "feed" }] } as never, {}),
    ).toBe("/feed");
  });

  test("a parameterised route takes its values from the params", () => {
    expect(
      urlFor(
        {
          segments: [
            { type: "static", value: "photo" },
            { type: "param", value: "id" },
          ],
        } as never,
        { id: "7" },
      ),
    ).toBe("/photo/7");
  });

  test("the root is stored as index", () => {
    // '' is not a filename.
    expect(pathKey("/")).toBe("index");
    expect(pathKey("/photo/7")).toBe("photo/7");
  });

  test("a route that declares its urls contributes one entry each", async () => {
    const entries = await urlsToBuild(engine.manifest(), engine);
    const photos = entries.filter(
      (e) => e.route.component === "app/photo/[id]/page",
    );

    expect(photos.map((e) => e.url).sort()).toEqual(["/photo/1", "/photo/2"]);
  });

  test("a parameterised route that declares none contributes nothing", async () => {
    // Not an error: rendering on demand is a legitimate answer, and the
    // alternative is guessing at slugs the app never listed.
    const manifest = engine.manifest();
    const entries = await urlsToBuild(manifest, {
      ...engine,
      getStaticParams: async () => null,
    } as never);

    expect(
      entries.some((e) => e.route.component === "app/photo/[id]/page"),
    ).toBe(false);
  });

  test("a route the manifest says declares none is not even asked", async () => {
    // The flag exists so a host can plan a build without running app code.
    // Reaching for the export anyway makes it decorative — and the fixture has
    // no undeclared parameterised route to notice with, so this states the
    // table rather than borrowing one.
    const asked: string[] = [];
    const route = (component: string, staticParams: boolean) => ({
      component,
      segments: [
        { type: "static" as const, value: component.split("/")[1] },
        { type: "param" as const, value: "id" },
      ],
      layouts: [],
      loadings: [],
      middleware: [],
      slots: {},
      sections: [],
      staticParams,
    });

    await urlsToBuild(
      {
        version: 1,
        build: { output: "server", exportPath: "dist", payloadName: "" },
        routes: [
          route("app/declared/[id]/page", true),
          route("app/undeclared/[id]/page", false),
        ],
        intercepts: [],
      },
      {
        getStaticParams: async (component: string) => {
          asked.push(component);

          return [{ id: "1" }];
        },
      } as never,
    );

    expect(asked).toEqual(["app/declared/[id]/page"]);
  });

  test("a layout's list reaches every page beneath it, and a page's is asked once per value", async () => {
    // app/[locale]/layout.tsx lists the locales; app/[locale]/posts/[slug]
    // lists the slugs of the locale it is given, as Next passes them.
    const asked: [string, Record<string, string>][] = [];
    const route = (component: string, segments: { type: "static" | "param"; value: string }[]) => ({
      component,
      segments,
      layouts: ["app/layout", "app/[locale]/layout"],
      loadings: [],
      middleware: [],
      slots: {},
      sections: [],
      staticParams: true,
    });
    const lists: Record<string, (params: Record<string, string>) => Record<string, string>[]> = {
      "app/[locale]/layout": () => [{ locale: "en" }, { locale: "fr" }],
      "app/[locale]/posts/[slug]/page": ({ locale }) => [{ slug: `${locale}-one` }, { slug: `${locale}-two` }],
    };

    const entries = await urlsToBuild(
      {
        version: 1,
        build: { output: "server", exportPath: "dist", payloadName: "" },
        routes: [
          route("app/[locale]/about/page", [{ type: "param", value: "locale" }, { type: "static", value: "about" }]),
          route("app/[locale]/posts/[slug]/page", [{ type: "param", value: "locale" }, { type: "static", value: "posts" }, { type: "param", value: "slug" }]),
        ],
        intercepts: [],
      },
      {
        getStaticParams: async (component: string, params: Record<string, string> = {}) => {
          asked.push([component, params]);

          return lists[component]?.(params) ?? null;
        },
      } as never,
    );

    expect(entries.map((e) => e.url)).toEqual([
      "/en/about",
      "/fr/about",
      "/en/posts/en-one",
      "/en/posts/en-two",
      "/fr/posts/fr-one",
      "/fr/posts/fr-two",
    ]);
    // The page is handed each locale the layout chose.
    expect(asked.filter(([c]) => c.endsWith("[slug]/page")).map(([, p]) => p)).toEqual([{ locale: "en" }, { locale: "fr" }]);
    // A file that lists nothing is asked once, not once per value above it.
    expect(asked.filter(([c]) => c === "app/[locale]/about/page")).toHaveLength(1);
  });

  test("interceptors are never urls of their own", async () => {
    const entries = await urlsToBuild(engine.manifest(), engine);

    expect(entries.some((e) => e.route.component.includes("(."))).toBe(false);
  });
});

describe("a page whose data comes from the host", () => {
  // The bug this pins produced a blank page with nothing in the console.
  //
  // A build renders with no host installed, so rpc() cannot be answered. The
  // dispatcher used an optional call, so it returned undefined instead — and
  // undefined is a value: the component rendered with it, the render
  // succeeded, and the page was frozen holding "initial":"$undefined". The
  // browser then hydrated against an undefined prop, the client component read
  // a property of it, React unmounted the document, and the page went white.
  //
  // Neither half is enough on its own. The dispatcher has to refuse, and the
  // freeze path has to probe so the refusal is recorded as "needs a request"
  // rather than as a broken build.
  test("is not frozen holding undefined", async () => {
    const frozen = results.find((r) => r.url === "/");

    expect(frozen?.type).not.toBe("frozen");
  });

  test("a host call with no host installed refuses, rather than answering undefined", async () => {
    // The half that made the failure silent. An optional call answered every
    // rpc() with undefined, which is a value: the component rendered with it,
    // the render succeeded, and the page was frozen holding it.
    //
    // Asserted on the global rather than on a payload, because "$undefined"
    // appears in a Flight payload for ordinary reasons — a positional gap in
    // an array is one — and grepping for it cannot tell those apart.
    const previous = (globalThis as Record<string, unknown>).rpc;

    try {
      engine.installHostFn(null);

      // Any render installs the dispatcher; this is the cheapest one.
      await engine.handleRsc(
        "app/static/page",
        {},
        null,
        [],
        [],
        {},
        0,
        "/static",
        true,
      );

      const call = (
        globalThis as unknown as { rpc: (name: string) => Promise<unknown> }
      ).rpc;

      await expect(call("Anything")).rejects.toThrow(
        /No host callable is installed/,
      );
    } finally {
      (globalThis as Record<string, unknown>).rpc = previous;
      engine.installHostFn(async () => ({ display: "ada" }));
    }
  });
});

describe("which pages can be frozen", () => {
  test("a page that renders without reaching for anything is written", () => {
    expect(resultFor("/static")?.type).toBe("frozen");
    expect(wrote("static.html")).toBe(true);
    expect(wrote("static.flight")).toBe(true);
  });

  test("a page that reaches for the host ships a shell instead", () => {
    // Not frozen whole — that would bake one request's data into every
    // response — but not given up on either. The probe's timeout is the
    // ordinary path here: React flushed everything that does not depend on
    // the host, and that markup is the shell.
    expect(resultFor("/")?.type).toBe("shell");
    expect(wrote("index.html")).toBe(false);
    expect(wrote("index.ppr.html")).toBe(true);
  });

  test("so does one whose slow work sits behind Suspense", () => {
    expect(resultFor("/slow")?.type).toBe("shell");
  });

  test("a page holding a browser-only component is still frozen whole", () => {
    // use(browser()) is not a reason to give up on a page. React stops the
    // server render at that component and leaves the nearest Suspense
    // fallback in the html; everything around it rendered, so there is a
    // finished document to store.
    //
    // The distinction worth keeping: this is not the same as a page that
    // reached for the request. That one cannot be frozen because its content
    // depends on who is asking. This one simply has a hole the browser fills.
    expect(resultFor("/browser-only")?.type).toBe("frozen");
    expect(wrote("browser-only.html")).toBe(true);
  });

  test("and the html carries the fallback, not an empty first render", () => {
    const html = readFileSync(join(outDir, "browser-only.html"), "utf-8");

    expect(html).toContain("Loading draft");
    // The value only the browser can read never appears on the server side of
    // the boundary, which is the whole point of asking for the bailout.
    expect(html).not.toContain('id="draft"');
  });

  test("the shell holds the fallbacks, not the data behind them", () => {
    const shell = readFileSync(join(outDir, "slow.ppr.html"), "utf-8");

    expect(shell).toContain("slow-shell");
    expect(shell).toContain("loading slow");
    // The data never resolved during the probe, and must not appear as though
    // it had — a frozen shell claiming one request's answer is worse than no
    // shell at all.
    expect(shell).not.toContain("from hono");
  });

  test("an aborted render is closed, so the document is valid", () => {
    // The render is cut off mid-stream once the shell is out, which leaves
    // <body> and <html> open.
    const shell = readFileSync(join(outDir, "slow.ppr.html"), "utf-8");

    expect(shell.trimEnd()).toEndWith("</html>");
  });

  test("a page that blocks before anything paints has no shell to ship", async () => {
    // With no boundary above the blocking work, nothing is flushed — so there
    // is nothing to freeze and it can only render on demand. The build refuses
    // this shape anyway, which is why the fixture has to be told to forget its
    // loading.tsx to produce it.
    const manifest = engine.manifest();
    const bare = {
      ...manifest,
      routes: manifest.routes
        .filter((r: { component: string }) => r.component === "app/page")
        .map((r: object) => ({ ...r, loadings: [] })),
    };

    // The build refuses rather than reporting a category: a route that cannot
    // be stored and has not said so is an error with the fix named.
    const attempt = prerender({ engine, manifest: bare, write: () => {} });

    await expect(attempt).rejects.toThrow(/could not be prerendered/);
    await expect(attempt).rejects.toThrow(/loading.tsx/);
  }, 30_000);
});

describe("routes whose urls were never listed", () => {
  const withoutParams = () => {
    const manifest = withoutThrowing(engine.manifest());

    return {
      ...manifest,
      routes: manifest.routes.map((r) => ({
        ...r,
        staticParams: false,
        clientJs: true,
      })),
    };
  };

  test("ship one shell for the whole pattern", async () => {
    // Nothing in a shell varies by param, so the same markup serves every url
    // the route matches. This is most of PPR's value — the routes you can
    // enumerate are the ones you could already freeze whole.
    const dir = mkdtempSync(join(tmpdir(), "rsc-pattern-"));
    const results = await prerender({
      engine,
      manifest: withoutParams(),
      write: writeTo(dir),
    });

    expect(
      results.find((r) => r.component === "app/item/[id]/page")?.type,
    ).toBe("shell");
    expect(existsSync(join(dir, "item/_id_.ppr.html"))).toBe(true);

    // The shell holds the fallback, never the placeholder the build invented.
    const shell = readFileSync(join(dir, "item/_id_.ppr.html"), "utf-8");

    expect(shell).toContain("item-fallback");
    expect(shell).not.toContain("item-detail");

    // And the segment boundaries every other document has, one Activity per
    // layout. This shell is rendered without a page key, and used to be
    // rendered without the Activities too; the client hydrating it from the
    // real url's payload then mismatched at the first one, and React 19.2
    // retries that mismatch forever - the tab froze on every document load
    // of a parameterised route.
    const route = withoutParams().routes.find((r) => r.component === "app/item/[id]/page")!;

    expect(shell.split("<!--&-->").length - 1).toBe(route.layouts.length);

    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  test("a shell is written with the state needed to resume it", async () => {
    // The shell is produced by React's prerender rather than by aborting a
    // render, so it comes with `postponed` — where the render stopped. That is
    // what lets an origin finish the holes later, into the same response,
    // instead of the client fetching a payload and filling them after
    // hydration.
    //
    // The failure this pins is silent and specific: if the flight stream is
    // ever closed before the prerender ends, the boundary waiting on it errors
    // rather than staying pending, an errored boundary is finished rather than
    // postponed, and `postponed` comes back null. The shell still looks
    // perfect. Only resuming it fails, much later and somewhere else.
    const dir = mkdtempSync(join(tmpdir(), "rsc-postponed-"));
    const results = await prerender({
      engine,
      manifest: withoutParams(),
      write: writeTo(dir),
    });

    expect(
      results.find((r) => r.component === "app/item/[id]/page")?.type,
    ).toBe("shell");

    const stateFile = join(dir, "item/_id_.postponed.json");

    expect(existsSync(stateFile)).toBe(true);

    const postponed = JSON.parse(readFileSync(stateFile, "utf-8"));

    // React's own shape. Asserting on it rather than on truthiness, because an
    // empty object is falsy in none of the ways that matter and would sail
    // through a looser check.
    expect(postponed).toHaveProperty("resumableState");
    expect(postponed).toHaveProperty("nextSegmentId");

    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  test("a page whose render failed is never frozen", async () => {
    // The failure mode this exists for: a rejection inside a Suspense boundary
    // does not reach the caller. React catches it, keeps the fallback, and the
    // render finishes — so the probe saw a page with nothing left to do and no
    // error, and froze the loading state as a finished static page.
    //
    // A build machine that could not reach the database therefore produced a
    // permanently-loading page, stored, and reported success.
    const dir = mkdtempSync(join(tmpdir(), "rsc-throws-"));
    const results = await prerender({
      engine,
      manifest: onlyThrowing(engine.manifest()),
      write: writeTo(dir),
    }).catch(
      (e: {
        routes?: { component: string; type: string; reason?: string }[];
      }) => e.routes ?? [],
    );

    const page = (
      results as { component: string; type: string; reason?: string }[]
    ).find((r) => r.component === "app/throws-in-boundary/page");

    expect(page?.type).toBe("blocked");
    expect(page?.reason).toContain("connection refused");

    // And nothing on disk for it. Freezing the fallback would serve that
    // fallback to everyone until the next build.
    expect(existsSync(join(dir, "throws-in-boundary.html"))).toBe(false);
    expect(existsSync(join(dir, "throws-in-boundary.ppr.html"))).toBe(false);

    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  test("a page that finishes postpones nothing", async () => {
    // The other half of the same statement: a fully static page has no
    // unfinished boundaries, so there is no resumable state and no file. A
    // host reads that absence as "serve this whole and do not try to resume".
    const dir = mkdtempSync(join(tmpdir(), "rsc-nopostpone-"));
    const results = await prerender({
      engine,
      manifest: withoutParams(),
      write: writeTo(dir),
    });

    const frozen = results.filter((r) => r.type === "frozen");

    expect(frozen.length).toBeGreaterThan(0);

    // A frozen page finished, so it has no resumable state and no file. A host
    // reads that absence as "serve this whole; there is nothing to resume".
    for (const page of frozen) {
      const key =
        page.url === "/"
          ? "index"
          : page.url.replace(/^\//, "").replace(/\/$/, "");

      expect(existsSync(join(dir, `${key}.postponed.json`))).toBe(false);
    }

    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  test("get a shell even when the page awaits its params at the top level", async () => {
    // The photo page awaits its id with no boundary of its own — but the root
    // loading.tsx is one, so the await suspends into that fallback and the
    // shell is stored for the pattern. This is what awaiting params buys: a
    // route that lists no urls is no longer given up on.
    const dir = mkdtempSync(join(tmpdir(), "rsc-pattern-"));
    const results = await prerender({
      engine,
      manifest: withoutParams(),
      write: writeTo(dir),
    });
    const photo = results.find((r) => r.component === "app/photo/[id]/page");

    expect(photo?.type).toBe("shell");

    // Never the placeholder the build had to invent for the pattern.
    const shell = readFileSync(join(dir, "photo/_id_.ppr.html"), "utf-8");

    expect(shell).not.toContain("Full photo _");

    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  test("a title read from the params is not baked into the pattern's shell", async () => {
    // A port's training-sessions/[id] shell said "Training Session" - the
    // page's generateMetadata run against the placeholder - over a payload
    // for /new that said "New Training Session". Next treats params as
    // dynamic under PPR and postpones the metadata; here the shell carries
    // the layouts' title, and the host writes the page's in when it serves
    // the shell for a url it does know.
    //
    // Now the generated metadata streams under its own boundary, so the
    // shell has a hole where the head's page tags go - no title of the
    // placeholder's - and the resume fills it with the real one.
    const dir = mkdtempSync(join(tmpdir(), "rsc-pattern-"));

    await prerender({ engine, manifest: withoutParams(), write: writeTo(dir) });

    const shell = readFileSync(join(dir, "photo/_id_.ppr.html"), "utf-8");

    expect(shell).not.toContain("Photo _");
    expect(shell).not.toContain("numbered _");
    expect(shell).not.toContain("<title>");

    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  test("a listed url's shell keeps the title its params produce", () => {
    // The build rendered it for a real id, so the title is real too.
    const frozen = readFileSync(join(outDir, "photo/1.html"), "utf-8");

    expect(frozen).toContain("<title>Photo 1 · RSC</title>");
  });
});

describe("a route with nothing to hydrate", () => {
  test("keeps the runtime while a shared layout puts a client component in the tree", () => {
    // The fixture's root layout renders <Nav>, which is exactly how a page
    // that looks plain ends up with the runtime: inherited, not written. There
    // is nothing to declare against it - "use client" is the opt-in, wherever
    // in the tree it is - so this page is stored whole, with the runtime, and
    // the line says nothing about javascript.
    const plain = resultFor("/plain");

    expect(plain?.type).toBe("frozen");
    expect(plain?.note).toBeUndefined();
  });

  test("renders to html with no bootstrap when nothing needs one", async () => {
    // The floor this buys back is React itself, on a page with nothing to
    // hydrate. Rendered without the fixture's layout, since that layout is
    // what pulls a client component in - and with nothing declared, because
    // there is nothing to declare.
    const manifest = engine.manifest();
    const dir = mkdtempSync(join(tmpdir(), "rsc-plain-"));

    const results = await prerender({
      engine,
      write: writeTo(dir),
      manifest: {
        ...manifest,
        routes: manifest.routes
          .filter(
            (r: { component: string }) => r.component === "app/plain/page",
          )
          .map((r: object) => ({ ...r, layouts: [], loadings: [], slots: {} })),
      },
    });

    expect(results[0].type).toBe("frozen");

    const html = readFileSync(join(dir, "plain.html"), "utf-8");

    expect(html).toContain("A page that ships no JavaScript");
    expect(html).not.toMatch(/<script/);

    rmSync(dir, { recursive: true, force: true });
  }, 30_000);
});

describe("what gets written", () => {
  test("a variant for every depth a client might already hold", () => {
    // Without them every navigation to a prerendered route is a whole
    // document, which replaces the root and unmounts the pages retained
    // behind it — so going back does not restore the form you were filling in.
    expect(wrote("static.seg1.flight")).toBe(true);
  });

  test("the layout chain, so a host knows what the variants are for", async () => {
    const meta = JSON.parse(
      readFileSync(join(outDir, "static.meta.json"), "utf-8"),
    );

    expect(meta.layouts).toEqual(["app/layout"]);
    // Stamped with the build that froze it, which is what lets the host
    // refuse to resume a shell some other build wrote.
    expect(meta.version).toBe(await engine.buildId());
  });

  test("the page a layout declares a slot for is rendered into it", () => {
    // A frozen page whose layout declares a parallel slot comes out whole
    // apart from that region, and nothing says so — the file is written, the
    // build succeeds, and the modal is simply absent for ever.
    expect(readFileSync(join(outDir, "static.html"), "utf-8")).toContain(
      "modal-default",
    );
  });

  test("the document carries the bootstrap that makes it interactive", () => {
    const html = readFileSync(join(outDir, "static.html"), "utf-8");

    expect(html).toContain("<html");
    expect(html).toMatch(/<script/);
  });
});

describe("serving what was written", () => {
  const handler = () =>
    createRscHandler({
      engine,
      prerendered: prerenderedFrom(outDir),
    });

  test("a plain request gets the frozen document", async () => {
    const res = await handler()(new Request("http://x/static"));

    expect(res?.status).toBe(200);
    expect(await res!.text()).toContain("<html");
  });

  test("a client holding the layout gets the segment, not the document", async () => {
    const res = await handler()(
      new Request("http://x/static", {
        headers: { "X-RSC": "1", "X-RSC-Segments": "app/layout" },
      }),
    );

    expect(res?.headers.get("X-RSC-Segment-Depth")).toBe("1");
  });

  test("a client holding nothing gets the whole document payload", async () => {
    const res = await handler()(
      new Request("http://x/static", { headers: { "X-RSC": "1" } }),
    );

    expect(res?.headers.get("X-RSC-Segment-Depth")).toBe("0");
  });

  test("a client claiming a chain this route does not have gets the document", async () => {
    // Its layouts differ, so nothing is shared and no variant applies.
    const res = await handler()(
      new Request("http://x/static", {
        headers: { "X-RSC": "1", "X-RSC-Segments": "app/other/layout" },
      }),
    );

    expect(res?.headers.get("X-RSC-Segment-Depth")).toBe("0");
  });

  test("a page with only a shell serves the shell", async () => {
    const res = await handler()(new Request("http://x/slow"));

    expect(await res!.text()).toContain("loading slow");
  });

  test("the payload that fills a shell is rendered now, never served frozen", async () => {
    // Answering with a frozen payload hands back the same fallbacks the shell
    // already shows, and the page never finishes loading.
    const handle = createRscHandler({
      engine,
      prerendered: prerenderedFrom(outDir),
      rpc: { slowData: async () => ({ value: "resolved at request time" }) },
    });

    const body = await (await handle(
      new Request("http://x/slow", { headers: { "X-RSC": "1" } }),
    ))!.text();

    expect(body).toContain("resolved at request time");
  }, 20_000);

  test("a url that was not frozen still renders", async () => {
    // A partial prerender is a valid state, not a broken one.
    const res = await handler()(new Request("http://x/feed"));

    expect(res?.status).toBe(200);
    expect(res?.headers.get("Content-Type")).toStartWith("text/html");
  });
});

describe("exporting the site as files", () => {
  const exportable: PrerenderResult[] = [
    { url: "/", component: "app/page", type: "frozen", reason: null },
    { url: "/docs", component: "app/docs/page", type: "frozen", reason: null },
  ];

  const forExport = (payloadName = "index.rsc"): RouteManifest => ({
    version: 1,
    build: { output: "export", exportPath: "dist", payloadName },
    routes: [],
    intercepts: [],
  });

  /**
   * A prerender output and a site, both in memory.
   *
   * No temp directories: the export reads and writes through functions, so a
   * Map is a complete substitute for a disk and the test says what it means
   * without cleanup that can outlive a failure.
   */
  function inMemory(frozen: string[]) {
    const source = new Map<string, string>();

    for (const key of frozen) {
      source.set(`${key}.html`, `<html><body>${key}</body></html>`);
      source.set(`${key}.flight`, `payload:${key}`);
    }

    const site = new Map<string, string>();

    return {
      source,
      site,
      read: (name: string) => source.get(name) ?? null,
      write: (path: string, contents: string) => {
        site.set(path, contents);
      },
    };
  }

  test("lays each route out as a directory with an index", async () => {
    // So urls stay extensionless: /docs, not /docs.html.
    const io = inMemory(["index", "docs"]);

    const { pages } = await exportSite({
      results: exportable,
      ...io,
      manifest: forExport(),
    });

    expect(pages).toBe(2);
    expect(io.site.get("index.html")).toContain("index");
    expect(io.site.get("docs/index.html")).toContain("docs");
  });

  test("carries the policy as a <meta>, with each page's own hashes, since a file host sends no header", async () => {
    const io = inMemory([]);

    io.source.set("index.html", '<html><head><meta charset="utf-8"><script>boot()</script></head><body></body></html>');
    io.source.set("index.flight", "payload");

    const manifest = forExport();

    manifest.build.contentSecurityPolicy = normaliseContentSecurityPolicy({
      directives: { "default-src": "'self'", "frame-ancestors": "'none'" },
    });

    await exportSite({ results: exportable.slice(0, 1), ...io, manifest });

    const digest = createHash("sha256").update("boot()").digest("base64");

    // frame-ancestors only works as a header, so the <meta> leaves it out.
    expect(io.site.get("index.html")).toBe(
      '<html><head><meta charset="utf-8">' +
        `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'sha256-${digest}'; style-src 'self'">` +
        "<script>boot()</script></head><body></body></html>",
    );
  });

  test("puts the payload beside it, under the name the client asks for", async () => {
    // A static host cannot read the header that would otherwise select a
    // payload, so the client was built to ask for a file instead.
    const io = inMemory(["index"]);

    await exportSite({
      results: exportable.slice(0, 1),
      ...io,
      manifest: forExport("index.rsc"),
    });

    expect(io.site.get("index.rsc")).toBe("payload:index");
  });

  test("refuses a site that is not fully static, naming what is not", async () => {
    // The failure it prevents is silent both ways: a shell serves a page that
    // loads and stays empty, and a missing route is a 404 at a url that
    // worked yesterday.
    const io = inMemory(["index"]);

    const results: PrerenderResult[] = [
      ...exportable.slice(0, 1),
      {
        url: "/dashboard",
        component: "app/dashboard/page",
        type: "shell",
        reason: null,
      },
    ];

    const refusal = exportSite({ results, ...io, manifest: forExport() });

    await expect(refusal).rejects.toThrow(/\/dashboard/);
    await expect(refusal).rejects.toThrow(
      /nothing on a static host will fill it/,
    );
  });

  test("exports the rest when told to, and still says what it left out", async () => {
    const io = inMemory(["index"]);

    const { pages, refused } = await exportSite({
      results: [
        ...exportable.slice(0, 1),
        {
          url: "/dashboard",
          component: "app/dashboard/page",
          type: "shell",
          reason: null,
        },
      ],
      ...io,
      manifest: forExport(),
      force: true,
    });

    expect(pages).toBe(1);
    expect(refused.map((r) => r.url)).toEqual(["/dashboard"]);
  });

  test("leaves a guarded page out when told to export the rest - never writes what it says it left out", async () => {
    // A guarded page is frozen - its content is the same for everyone
    // allowed to see it - but a static host cannot run the guard. Forced, the
    // export reported it left out and wrote it anyway: the page, published.
    const io = inMemory(["index", "account"]);
    const manifest = forExport();

    manifest.routes = [{ component: "app/account/page", middleware: ["app/account/middleware.ts"] }] as never;

    const { pages, refused } = await exportSite({
      results: [
        ...exportable.slice(0, 1),
        { url: "/account", component: "app/account/page", type: "frozen", reason: null },
      ],
      ...io,
      manifest,
      force: true,
    });

    expect(refused.map((r) => r.url)).toEqual(["/account"]);
    expect(pages).toBe(1);
    expect([...io.site.keys()].some((path) => path.startsWith("account/"))).toBe(false);
  });

  test("refuses a build whose client asks for payloads the wrong way", async () => {
    // Exporting a server build ships a client that asks with a header no
    // static host reads, so every navigation quietly falls back to a full
    // page load. The files would all be present and correct.
    const io = inMemory(["index"]);

    await expect(
      exportSite({
        results: exportable.slice(0, 1),
        ...io,
        manifest: forExport(""),
      }),
    ).rejects.toThrow(/output: 'export'/);
  });

  test("brings a payload for every depth a client might hold", async () => {
    // Addressed by name, because a file server cannot vary on a header.
    // Without them every navigation on the exported site is a whole document,
    // which replaces the root and unmounts whatever was retained behind it.
    const io = inMemory(["docs"]);

    io.source.set("docs.seg1.flight", "from depth 1");
    io.source.set("docs.seg2.flight", "from depth 2");

    await exportSite({
      results: exportable.slice(1),
      ...io,
      manifest: forExport(),
    });

    expect(io.site.get("docs/index.rsc")).toBe("payload:docs");
    expect(io.site.get("docs/index.seg1.rsc")).toBe("from depth 1");
    expect(io.site.get("docs/index.seg2.rsc")).toBe("from depth 2");
  });

  test("says so when the output it was told about is not there", async () => {
    // The results and the output disagree — a build half-cleaned, or two runs
    // pointed at different directories. Writing a site with holes it does not
    // know about is worse than stopping.
    const io = inMemory([]);

    await expect(
      exportSite({
        results: exportable.slice(0, 1),
        ...io,
        manifest: forExport(),
      }),
    ).rejects.toThrow(/Nothing to export/);
  });

  test("brings the browser bundle along when asked", async () => {
    const io = inMemory(["index"]);
    let copied = false;

    await exportSite({
      results: exportable.slice(0, 1),
      ...io,
      manifest: forExport(),
      assets: () => {
        copied = true;
      },
    });

    expect(copied).toBe(true);
  });
});

describe("a frozen page and a request for less than one", () => {
  const withFrozen = (engine: unknown) =>
    createRscHandler({
      engine: engine as never,
      prerendered: prerenderedFrom(outDir),
    });

  test("a request naming a region is not answered with the whole page", async () => {
    // /static is frozen, so a whole-page payload is sitting right there. Handed
    // back for a revalidate request, the client puts an entire page inside the
    // named region.
    const res = await withFrozen(engine)(
      new Request("http://x/static", {
        headers: { "X-RSC": "1", "X-RSC-Revalidate": "modal" },
      }),
    );

    expect(res?.headers.get("X-RSC-Revalidate")).toBe("modal");
    expect(res?.headers.get("X-RSC-Segment-Depth")).toBeNull();
  }, 20_000);
});

describe("a frozen page and an interception", () => {
  test("an intercepted request is not answered with the frozen page", async () => {
    // The modal would be replaced by the whole page it was opening over.
    const handle = createRscHandler({
      engine,
      prerendered: prerenderedFrom(outDir),
      manifest: {
        ...engine.manifest(),
        intercepts: [
          {
            component: "app/@modal/(.)photo/[id]/page",
            slot: "modal",
            segments: [{ type: "static", value: "static" }],
            marker: "(.)",
          },
        ],
      },
    });

    const res = await handle(
      new Request("http://x/static", {
        headers: {
          "X-RSC": "1",
          "X-RSC-Intercept": "modal",
          "X-RSC-Referer": "/feed",
        },
      }),
    );

    expect(res?.headers.get("X-RSC-Revalidate")).toBe("modal");
  }, 20_000);
});

describe("a page leaning on the root loading.tsx", () => {
  test("is stored, but says the fallback is not its own", async () => {
    // The masking case. Nothing fails — the page has a shell — so without this
    // the build reports it exactly like a page whose boundary is right, and
    // every page in the app shows the same fallback while this one waits.
    const results = await prerender({
      engine,
      manifest: withoutThrowing(engine.manifest()),
      write: () => {},
    });
    const inherited = results.find((r) => r.component === "app/inherited/page");

    expect(inherited?.type).toBe("shell");
    expect(inherited?.warning).toMatch(/root loading\.tsx/);
  }, 90_000);

  test("a query read with nothing closer is named, and the page is told it is all fallback", async () => {
    // useSearchParams() throws on the server; the root loading.tsx catches
    // it, so the stored page is that fallback and nothing else. Stored, so
    // nothing fails - which is exactly why the route line has to say so.
    const results = await prerender({
      engine,
      manifest: withoutThrowing(engine.manifest()),
      write: () => {},
    });
    const query = results.find((r) => r.component === "app/query/page");

    expect(query?.type).toBe("frozen");
    expect(query?.warning).toMatch(/useSearchParams\(\) in QueryReader/);
    expect(query?.warning).toMatch(/root loading\.tsx/);
  }, 90_000);

  test("a query read with its own boundary is a note, not a warning", async () => {
    const results = await prerender({
      engine,
      manifest: withoutThrowing(engine.manifest()),
      write: () => {},
    });
    const boxed = results.find((r) => r.component === "app/query-boxed/page");

    expect(boxed?.type).toBe("frozen");
    expect(boxed?.warning).toBeUndefined();
    expect(boxed?.note).toMatch(/useSearchParams\(\) in QueryReader/);
  }, 90_000);

  test("and a page with its own boundary says nothing", async () => {
    // slow/ has its own loading.tsx; slow2/ has an inline <Suspense>. Neither
    // is leaning on the root, and a warning on either would be noise.
    const results = await prerender({
      engine,
      manifest: withoutThrowing(engine.manifest()),
      write: () => {},
    });

    for (const component of ["app/slow/page", "app/slow2/page"]) {
      expect(
        results.find((r) => r.component === component)?.warning,
      ).toBeUndefined();
    }
  }, 90_000);
});

describe("a page whose only fallback is its own", () => {
  test("is not told it leans on the root", async () => {
    // No root loading.tsx at all; the page's own is the only one in the
    // chain. "Exactly one loading" used to be read as "the root one", and
    // this page was told to put a boundary where the waiting is - which is
    // where it already was.
    const shellOnly = {
      handleRscPprShell: async (
        _c: unknown,
        _p: unknown,
        _l: unknown,
        loadings: string[],
      ) => ({
        // With its fallback: a shell. Without any fallback: nothing paints.
        shellHtml: loadings.length
          ? "<html><body><p>Loading…</p></body></html>"
          : "",
        timedOut: true,
        usedDynamicApis: false,
        dynamicBecause: ["cookies()"],
      }),
      handleRsc: async () => ({
        body: "",
        rscPayload: "",
        clientChunks: {},
        usedDynamicApis: true,
        clientComponents: [],
      }),
      handleRscPayload: async () => ({ rscPayload: "" }),
    };
    const [result] = await prerender({
      engine: shellOnly as never,
      write: async () => {},
      manifest: {
        version: 1,
        build: { output: "server", exportPath: "dist", payloadName: "" },
        routes: [
          {
            component: "app/dynamic/page",
            segments: [{ type: "static", value: "dynamic" }],
            layouts: ["app/layout"],
            loadings: ["app/dynamic/loading"],
            middleware: [],
            slots: {},
            sections: [],
            staticParams: false,
          },
        ],
        intercepts: [],
      } as never,
    });

    expect(result.type).toBe("shell");
    expect(result.warning).toBeUndefined();
  });
});

describe("a page that froze a value which will not be the same tomorrow", () => {
  test("says so, and does not stop the build", async () => {
    // The silent footgun: a page calling new Date() renders perfectly, freezes
    // that instant, and serves it to everyone until the next build. Nothing
    // fails, so nothing reports it.
    //
    // Detected the way the host call already is — by watching what the render
    // reaches for. React itself calls none of these during a render, so a
    // recorded call came from application code.
    const { watchNondeterminism, whileRendering } =
      await import("../../src/nondeterminism");
    const stop = watchNondeterminism();

    // The values are used deliberately: a bare `new Date()` is dropped by the
    // transpiler as a construction with no observable effect, which made this
    // test fail while the real detection worked.
    const [, found] = await whileRendering(async () => {
      const at = new Date().toISOString();
      const n = Math.random();

      return `${at}${n}`;
    });

    stop();

    expect(found).toContain("new Date()");
    expect(found).toContain("Math.random()");

    // Restored: the watcher is installed around a build, not left on.
    const before = Date.now();
    const [, after] = await whileRendering(async () =>
      new Date(before).toISOString(),
    );

    // A date built from an argument is as deterministic as the argument.
    expect(after).not.toContain("new Date()");
  });

  test("and does not fire for React itself", async () => {
    // If React called these during a render, every page would warn and the
    // signal would be worthless. Measured rather than assumed.
    const { watchNondeterminism, whileRendering } =
      await import("../../src/nondeterminism");
    const stop = watchNondeterminism();

    const [, found] = await whileRendering(async () => {
      // Nothing. A render that reaches for nothing must report nothing.
    });

    stop();

    expect(found).toEqual([]);
  });
});

describe("a build with a backend to ask", () => {
  // What rpc() answers is the same for everyone unless the backend says the
  // call read the visitor, so the build asks, and stores what it is told.
  const build = async (component: string, answer: (name: string, args: unknown[]) => any, api = false) => {
    const { installBuildAnswerer } = await import("../../src/buildScope");
    const { prerenderApiRoutes } = await import("../../src/apiPrerender");
    const asked: string[] = [];
    const files: Record<string, string> = {};
    const write = async (name: string, contents: string | Uint8Array) => {
      files[name] = String(contents);
    };
    const uninstall = installBuildAnswerer({
      ask: async (name, args) => {
        asked.push(name);

        return answer(name, args);
      },
    });
    const manifest = engine.manifest();

    try {
      if (api) {
        const only = { ...manifest, apis: manifest.apis.filter((a: any) => a.name === component) };

        return { results: await prerenderApiRoutes(engine, only, write), files, asked };
      }

      const only = { ...manifest, routes: manifest.routes.filter((r: any) => r.component === component) };
      const results = await prerender({ engine, write, manifest: only }).catch((error) => {
        if (!error.routes) throw error;

        return error.routes as PrerenderResult[];
      });

      return { results, files, asked };
    } finally {
      uninstall();
    }
  };

  const ok = (result: unknown) => ({ status: 200, reply: { result }, text: "" });

  test("stores a page whose data is the same for everyone, and says what it holds", async () => {
    const { results, files } = await build("app/page", () => ok({ display: "everyone" }));

    expect(results[0]).toMatchObject({
      type: "frozen",
      note: expect.stringContaining('rpc("getUser") answered at build time, and stored'),
    });
    expect(files["index.html"]).toContain("everyone");
    // The navigation's payload as well as the document's.
    expect(files["index.flight"]).toContain("everyone");
    expect(files["index.seg1.flight"]).toContain("everyone");
  });

  test("streams a call that read the visitor, and names what it read", async () => {
    const { results, files } = await build("app/slow2/page", () => ({ visitor: ["the session"] }));

    expect(results[0]).toMatchObject({
      type: "shell",
      reason: 'rpc("slowData") (the session) streams per request; the rest is stored',
    });
    expect((results[0] as { note?: string }).note).toBeUndefined();
    expect(files["slow2.ppr.html"]).toContain("slow2-fallback");
    expect(files["slow2.postponed.json"]).toBeDefined();
  });

  test("stores what is for everyone in a page that also reads the visitor", async () => {
    const { results, files } = await build("app/batched/page", (name) =>
      name === "Me.session" ? { visitor: ["a cookie"] } : ok(name === "getUser" ? { display: "everyone" } : []),
    );

    expect(results[0]?.type).toBe("shell");
    expect(results[0]?.reason).toContain('rpc("Me.session") (a cookie) streams');
    expect((results[0] as { note?: string }).note).toContain('rpc("Orders.recent")');
    expect((results[0] as { note?: string }).note).toContain('rpc("getUser")');
    expect(files["batched.ppr.html"]).toContain("everyone");
  });

  test("a refusal to someone not signed in is a visitor's, not a failure", async () => {
    const { results } = await build("app/slow2/page", () => ({
      status: 401,
      reply: { error: "Unauthenticated.", unauthenticated: true },
      text: "",
    }));

    expect(results[0]?.reason).toContain('rpc("slowData") (who is signed in) streams');
  });

  test("waiting for the backend is not counted against a page", async () => {
    // Longer than the two seconds a page has to finish.
    const { results, files } = await build("app/slow2/page", async () => {
      await Bun.sleep(2_600);

      return ok({ value: "worth the wait" });
    });

    expect(results[0]?.type).toBe("frozen");
    expect(files["slow2.html"]).toContain("worth the wait");
  }, 20_000);

  test("a backend that failed the call fails the build, with its error", async () => {
    const { results } = await build("app/slow2/page", () => ({
      status: 500,
      reply: { error: "no such table: plans" },
      text: "",
    }));

    expect(results[0]).toMatchObject({ type: "blocked" });
    expect(results[0]?.reason).toContain("no such table: plans");

    const { renderFailureAdvice } = await import("../../src/prerender");

    expect(renderFailureAdvice(results)).toContain("the backend failed a call the build made");
  });

  test("a page that caught the failure is not stored saying so", async () => {
    const { results } = await build("app/shrugs/page", () => ({ status: 500, reply: { error: "no such table: plans" }, text: "" }));

    expect(results[0]).toMatchObject({
      type: "blocked",
      reason: 'could not be rendered at build time: rpc("Plans.all") failed: no such table: plans',
    });
  });

  test("stores an api route the backend answered, and not one that needs a visitor or failed", async () => {
    const stored = await build("app/api/plans/route", () => ok(["free"]), true);

    expect(stored.results[0]).toMatchObject({ type: "frozen", reason: 'rpc("Plans.all") answered at build time, and stored' });
    expect(stored.files["api/plans.api.json"]).toContain("free");

    const visitor = await build("app/api/plans/route", () => ({ visitor: ["the session"] }), true);

    expect(visitor.results[0]).toMatchObject({ type: "dynamic", reason: 'dynamic — called rpc("Plans.all") (the session)' });
    expect(visitor.files).toEqual({});

    const failed = await build("app/api/plans/route", () => ({ status: 500, reply: { error: "down" }, text: "" }), true);

    expect(failed.results[0]).toMatchObject({ type: "dynamic", reason: 'rpc("Plans.all") failed: down' });
  }, 20_000);

  test("where there is no render to leave a hole in, a visitor's call is an error", async () => {
    const { answerAtBuild, installBuildAnswerer } = await import("../../src/buildScope");
    const uninstall = installBuildAnswerer({ ask: async () => ({ visitor: ["the session"] }) });

    await expect(answerAtBuild(["Posts.mine"])).rejects.toThrow('rpc("Posts.mine") reads the session, and a build has no visitor');
    uninstall();
  });

  test("the probe for a nearer boundary does not make the page stream", async () => {
    const { results } = await build("app/inherited/page", () => ok({ value: "v" }));

    expect(results[0]?.type).toBe("frozen");
  });

  test("with nothing to ask, a call suspends as it always did", async () => {
    const manifest = engine.manifest();
    const [result] = await prerender({
      engine,
      write: async () => {},
      manifest: { ...manifest, routes: manifest.routes.filter((r: any) => r.component === "app/slow2/page") },
    });

    expect(result).toMatchObject({ type: "shell", reason: 'rpc("slowData") streams per request; the rest is stored' });
  });
});

describe("a revalidate page", () => {
  const route = (extra: Record<string, unknown> = {}) => ({
    component: "app/news/page",
    segments: [{ type: "static", value: "news" }],
    layouts: ["app/layout"],
    loadings: [],
    middleware: [],
    slots: {},
    sections: [],
    staticParams: false,
    revalidate: 60,
    ...extra,
  });

  const manifest = (...routes: unknown[]) =>
    ({
      version: 1,
      build: { output: "server", exportPath: "dist", payloadName: "" },
      routes,
      intercepts: [],
    }) as never;

  const shell = (over: Record<string, unknown> = {}) => ({
    shellHtml: "<p>news</p>",
    timedOut: false,
    usedDynamicApis: false,
    ...over,
  });

  const build = async (routes: unknown[], probe: () => unknown = () => shell()) => {
    const files = new Map<string, string>();
    const results = await prerender({
      engine: {
        handleRscPprShell: async () => probe(),
        handleRsc: async () => ({
          body: "<html>news</html>",
          rscPayload: "whole",
          clientChunks: {},
          usedDynamicApis: false,
          clientComponents: [],
        }),
        handleRscPayload: async (_c: string, _p: unknown, _l: unknown, _lo: unknown, _s: unknown, depth: number) => ({
          rscPayload: `depth ${depth}`,
        }),
        getStaticParams: async () => [{ slug: "a" }],
      } as never,
      write: async (name, content) => {
        files.set(name, String(content));
      },
      version: "build-1",
      manifest: manifest(...routes),
    }).catch((error: { routes?: PrerenderResult[] }) => {
      if (!error.routes) throw error;

      return error.routes;
    });

    return { results, files };
  };

  test("is rendered at build into a copy beside what it read and when", async () => {
    const before = Date.now();
    const { results, files } = await build([route()]);

    expect(results[0]).toMatchObject({ url: "/news", type: "kept", revalidate: 60 });
    expect(files.get("news.isr.html")).toBe("<html>news</html>");
    expect(files.get("news.isr.flight")).toBe("whole");
    expect(files.get("news.isr.seg1.flight")).toBe("depth 1");
    // Never as a frozen page: that is served until the next deploy.
    expect(files.has("news.html")).toBe(false);
    expect(files.has("news.flight")).toBe(false);

    const meta = JSON.parse(files.get("news.isr.json")!);

    expect(meta).toMatchObject({ revalidate: 60, tags: [], version: "build-1", layouts: ["app/layout"], component: "app/news/page" });
    expect(meta.builtAt).toBeGreaterThanOrEqual(before);
    expect(meta.builtAt).toBeLessThanOrEqual(Date.now());
  });

  test("keeps the tags of every cache() answer it used, so a changed(tag) after the build is a miss", async () => {
    const { noteCacheTags } = await import("../../src/request");
    const { results, files } = await build([route()], () => {
      noteCacheTags(["posts", "authors"]);

      return shell();
    });

    expect(results[0].note).toContain("posts, authors");
    expect(JSON.parse(files.get("news.isr.json")!).tags).toEqual(["posts", "authors"]);
  });

  test("that says prerender = false is left to its first visit", async () => {
    const { results, files } = await build([route({ prerender: false })]);

    expect(results).toEqual([]);
    expect(files.size).toBe(0);
  });

  test("behind middleware is left to its first visit: the build has no visitor to guard", async () => {
    const { results } = await build([route({ middleware: ["app/news/middleware"] })]);

    expect(results).toEqual([]);
  });

  test("with [params] is built for the urls it lists, and the rest are first visits", async () => {
    const params = { segments: [{ type: "static", value: "news" }, { type: "dynamic", value: "slug" }] };

    expect((await build([route({ ...params, component: "app/news/[slug]/page" })])).results).toEqual([]);

    const { results, files } = await build([route({ ...params, component: "app/news/[slug]/page", staticParams: true })]);

    expect(results.map((r) => [r.url, r.type])).toEqual([["/news/a", "kept"]]);
    expect(files.has("news/a.isr.html")).toBe(true);
  });

  test("that reads the visitor fails the build, naming both ways out", async () => {
    const { cookies } = await import("../../src/request");
    const { results, files } = await build([route()], () => {
      void cookies();

      return shell({ timedOut: true });
    });

    expect(results[0]).toMatchObject({ type: "blocked", revalidate: 60 });
    expect(results[0].reason).toContain("cookies()");
    expect(files.size).toBe(0);

    const { NotPrerenderable } = await import("../../src/prerender");
    const error = new NotPrerenderable(results as PrerenderResult[]);

    expect(error.message).toContain("export const prerender = false");
    expect(error.message).toContain("await connection()");
  });

  test("that calls connection() is per request, never kept, and not refused", async () => {
    const { connection } = await import("../../src/request");
    const { results, files } = await build([route()], () => {
      void connection();

      return shell({ timedOut: true });
    });

    expect(results[0]).toMatchObject({ type: "dynamic" });
    expect(files.size).toBe(0);
  });

  test("that asks a backend the build does not have is rendered on its first visit", async () => {
    const { results, files } = await build([route()], () =>
      shell({ timedOut: true, usedDynamicApis: true, dynamicBecause: ['rpc("News.latest")'] }),
    );

    expect(results[0]).toMatchObject({ type: "dynamic", revalidate: 60 });
    expect(results[0].reason).toContain("no backend to ask");
    expect(results[0].reason).toContain("first visit");
    expect(files.size).toBe(0);
  });

  test("that redirects at build stores nothing, not even the redirect", async () => {
    const { redirect } = await import("../../src/redirect");
    const { results, files } = await build([route()], () => redirect("/elsewhere" as never));

    expect(results[0]).toMatchObject({ type: "dynamic" });
    expect(results[0].reason).toContain("/elsewhere");
    expect(files.size).toBe(0);
  });

  test("that throws at build is left to its first visit, saying why: the build may have no database", async () => {
    const thrown = await build([route()], () => shell({ error: "boom" }));
    const caught = await build([route()], () => shell({ renderFailure: "connect ECONNREFUSED 127.0.0.1:5432" }));

    expect(thrown.results[0]).toMatchObject({ type: "dynamic", revalidate: 60 });
    expect(thrown.results[0].reason).toContain("threw at build (boom)");
    expect(caught.results[0].reason).toContain("threw at build (connect ECONNREFUSED 127.0.0.1:5432)");
    expect(caught.results[0].reason).toContain("first visit");
    expect(thrown.files.size + caught.files.size).toBe(0);
  });

  test("RSC_PRERENDER_REVALIDATE=0 leaves every revalidate page to its first visit", async () => {
    process.env.RSC_PRERENDER_REVALIDATE = "0";

    try {
      const { results, files } = await build([route()]);

      expect(results).toEqual([]);
      expect(files.size).toBe(0);
    } finally {
      delete process.env.RSC_PRERENDER_REVALIDATE;
    }
  });

  test("is not part of a static export, which has no server to refresh it", async () => {
    const exported = await urlsToBuild(
      { ...(manifest(route()) as object), build: { output: "export", exportPath: "dist", payloadName: "" } } as never,
      {} as never,
    );

    expect(exported).toEqual([]);
  });
});
