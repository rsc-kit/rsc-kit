// What a page's metadataBase makes of its urls.
//
// The base may come from the environment - metadataBase: process.env.APP_URL
// - and an environment does not always have it: a host that sets the variable
// at runtime and not for the build renders its stored pages with none. The
// same line has to work in both, so a base that is not there is no base, and
// the urls stay as written. Only a share url left relative is worth a word:
// Slack, X and iMessage show no card for one, and nothing else says so.

const warned = new Set<string>();

function warnOnce(key: string, message: string): void {
  if (warned.has(key)) return;

  warned.add(key);
  console.warn(message);
}

/** The base a metadataBase names, or null for none - unset, empty, or not a url. */
export function metadataBaseOf(value: unknown): URL | null {
  if (value == null || value === "") return null;

  try {
    return new URL(value instanceof URL ? value.href : String(value));
  } catch {
    // Every page would otherwise throw from its <head> over one variable.
    warnOnce(
      "invalid:" + String(value),
      `[rsc-kit] metadataBase ${JSON.stringify(String(value))} is not a url, so share urls are left relative. ` +
        "Write it in full, with https://.",
    );

    return null;
  }
}

/**
 * A url made absolute against the base, or left as written when there is
 * none. `share` marks the ones a scraper reads - og:image, og:url,
 * twitter:image, canonical and hreflang - whose relative form is a broken
 * card; an icon is read by the browser, which resolves it against the page.
 */
export function againstBase(value: unknown, base: URL | null, share = false): string {
  const text = String(value instanceof URL ? value.href : value);

  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return text;

  if (base) return new URL(text, base).href;

  if (share && process.env.NODE_ENV !== "production") {
    warnOnce(
      "relative",
      `[rsc-kit] The share url ${JSON.stringify(text)} is relative and nothing sets a metadataBase, so link previews ` +
        "on Slack, X and iMessage show no card. Set one in the root layout's metadata - metadataBase: process.env.APP_URL, " +
        "or the site's address - or write the url in full.",
    );
  }

  return text;
}

/** Forgets what has been warned about. For tests. */
export function resetMetadataBaseWarnings(): void {
  warned.clear();
}

/**
 * The share urls a stored page's <head> left relative, as `tag "url"`. Read
 * from the html the build wrote, so it reports what a scraper will get - a
 * metadataBase reading a variable the build did not have shows up here and
 * nowhere else, since a stored page is not rendered again.
 */
export function relativeShareUrls(html: string): string[] {
  const end = html.indexOf("</head>");
  const head = end === -1 ? html : html.slice(0, end);
  const found: string[] = [];

  for (const [, element, attributes] of head.matchAll(/<(meta|link)\b([^>]*)>/gi)) {
    const attr: Record<string, string> = {};

    for (const [, name, value] of attributes.matchAll(/([\w:-]+)="([^"]*)"/g)) attr[name.toLowerCase()] = value;

    let tag: string | null = null;
    let url: string | undefined;

    if (element.toLowerCase() === "meta") {
      const key = attr.property ?? attr.name ?? "";

      if (/^(og:image|og:url|twitter:image)(:(secure_)?url)?$/.test(key)) [tag, url] = [key, attr.content];
    } else if (attr.rel === "canonical") {
      [tag, url] = ["canonical", attr.href];
    } else if (attr.rel === "alternate" && attr.hreflang) {
      [tag, url] = [`hreflang ${attr.hreflang}`, attr.href];
    }

    if (tag && url !== undefined && !/^[a-z][a-z0-9+.-]*:/i.test(url)) found.push(`${tag} ${JSON.stringify(url)}`);
  }

  return found;
}
