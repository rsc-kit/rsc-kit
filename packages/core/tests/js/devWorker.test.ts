import { describe, expect, test } from "bun:test";

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEV_WORKER, retireServiceWorker } from "../../src/vite.js";

/**
 * A worker a production run registered on localhost outlives that run and
 * answers the dev server's documents from its cache. The dev server serves,
 * at the same url, a worker that removes it.
 */
describe("the worker the dev server serves", () => {
  test("takes over at once, drops the caches, unregisters, and reloads the pages it held", () => {
    expect(DEV_WORKER).toContain("skipWaiting()");
    expect(DEV_WORKER).toContain("startsWith('rsc-kit-')");
    expect(DEV_WORKER).toContain("caches.delete(k)");
    expect(DEV_WORKER).toContain("clients.claim()");
    expect(DEV_WORKER).toContain("registration.unregister()");
    expect(DEV_WORKER).toContain("page.navigate(page.url)");
  });

  test("is plain script, not a module, so any browser installs it", () => {
    expect(DEV_WORKER).not.toContain("import ");
    expect(DEV_WORKER).not.toContain("export ");
  });
});

/**
 * An app that had `offline` on and turned it off: every browser that visited
 * still has the worker, and only a worker at the same url replaces it.
 */
describe("a build without offline", () => {
  test("writes the worker that removes the old one", () => {
    const dir = mkdtempSync(join(tmpdir(), "rsc-retire-"));

    expect(retireServiceWorker(dir)).toBe(true);
    expect(readFileSync(join(dir, "sw.js"), "utf8")).toBe(DEV_WORKER);
  });

  test("leaves an app's own public/sw.js as it is", () => {
    const dir = mkdtempSync(join(tmpdir(), "rsc-retire-"));

    writeFileSync(join(dir, "sw.js"), "// the app's own");

    expect(retireServiceWorker(dir)).toBe(false);
    expect(readFileSync(join(dir, "sw.js"), "utf8")).toBe("// the app's own");
  });

  test("writes nothing where there is no client output", () => {
    const dir = join(tmpdir(), "rsc-retire-missing-" + Date.now());

    expect(retireServiceWorker(dir)).toBe(false);
    expect(existsSync(dir)).toBe(false);
  });
});
