import { describe, expect, test } from "bun:test";
import { sameApiUrl, samePageUrl, unroutableSegment } from "../../src/vite";

const page = (component: string, segments: { type: "static" | "param" | "catchAll" | "host"; value: string }[]) => ({ component, segments });

describe("two pages at one url", () => {
  test("a route group inside another is still the url its pages are at", () => {
    const said = samePageUrl([page("app/(home)/page", []), page("app/(preview)/(home)/page", [])]);

    expect(said).toContain("app/(home)/page and app/(preview)/(home)/page are both the page at /");
  });

  test("a parameter's name does not make a different url", () => {
    const said = samePageUrl([
      page("app/posts/[id]/page", [{ type: "static", value: "posts" }, { type: "param", value: "id" }]),
      page("app/(blog)/posts/[slug]/page", [{ type: "static", value: "posts" }, { type: "param", value: "slug" }]),
    ]);

    expect(said).toContain("both the page at /posts/[slug]");
  });

  test("different urls, a parameter beside a static segment, and a catch-all beside a parameter are fine", () => {
    expect(
      samePageUrl([
        page("app/(home)/page", []),
        page("app/(preview)/home/page", [{ type: "static", value: "home" }]),
        page("app/posts/new/page", [{ type: "static", value: "posts" }, { type: "static", value: "new" }]),
        page("app/posts/[id]/page", [{ type: "static", value: "posts" }, { type: "param", value: "id" }]),
        page("app/posts/[...rest]/page", [{ type: "static", value: "posts" }, { type: "catchAll", value: "rest" }]),
      ]),
    ).toBeNull();
  });
});

describe("a url the router cannot give to one file", () => {
  test("a route.ts where a page is, and two route.ts in one place, are refused", () => {
    expect(
      sameApiUrl(
        [{ component: "app/feed/page", segments: [{ type: "static", value: "feed" }] }],
        [{ name: "app/(api)/feed/route", segments: [{ type: "static", value: "feed" }] }],
      ),
    ).toContain("app/feed/page and app/(api)/feed/route both answer /feed");
    expect(
      sameApiUrl([], [
        { name: "app/items/[id]/route", segments: [{ type: "static", value: "items" }, { type: "param", value: "id" }] },
        { name: "app/(v2)/items/[slug]/route", segments: [{ type: "static", value: "items" }, { type: "param", value: "slug" }] },
      ]),
    ).toContain("both answer /items/[slug]");
    expect(sameApiUrl([{ component: "app/page", segments: [] }], [{ name: "app/api/route", segments: [{ type: "static", value: "api" }] }])).toBeNull();
  });

  test("a directory after a catch-all, and an optional catch-all, are refused by name", () => {
    expect(
      unroutableSegment([
        { file: "app/files/[...path]/edit/page", segments: [{ type: "static", value: "files" }, { type: "catchAll", value: "path" }, { type: "static", value: "edit" }] },
      ]),
    ).toContain("put the catch-all last");
    // What [[...rest]] was built as: a parameter for one segment, named [...rest].
    expect(unroutableSegment([{ file: "app/docs/[[...rest]]/page", segments: [{ type: "param", value: "[...rest]" }] }])).toContain("optional catch-all");
    expect(unroutableSegment([{ file: "app/files/[...path]/page", segments: [{ type: "static", value: "files" }, { type: "catchAll", value: "path" }] }])).toBeNull();
  });
});
