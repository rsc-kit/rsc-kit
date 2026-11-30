// One render of a shared section per change, however many tabs ask for it.
//
// A name moves; every tab showing a section that refreshes on it asks for
// that section within a moment of each other. For a section declared
// `shared` - the same for everyone allowed to see the page - those asks are
// for the same thing, and the first one's render answers the rest. Keyed on
// the change that triggered the ask (`stock@5`), so an answer is never older
// than the change it was asked for, and a refresh that is not about a change
// - refresh() by hand, an action's - is never shared at all.

import { versionSource } from "./changed.js";

/** At most this many names in one change a render is shared for. */
const MAX_NAMES = 32;

/**
 * The change a refresh says it was asked for (`X-RSC-Changed`, as
 * `stock@5,orders@2`), as the engine reads it now - or null when the share
 * must not happen.
 *
 * The header is the visitor's text. Keyed on it, a request could name a
 * version before it existed (`stock@<tomorrow>`) and have its render - of
 * the data as it is now - answer every tab that later asked about that
 * change. So each name's version is checked against the source the tabs
 * heard it from, and the key is what the engine read there: a version not
 * current names no change to share, and the tab gets a render of its own.
 */
export async function sharedChange(changedBy: string): Promise<string | null> {
  const claimed: Record<string, number> = {};
  const parts = changedBy.split(",");

  if (parts.length > MAX_NAMES) return null;

  for (const part of parts) {
    const at = part.lastIndexOf("@");
    const name = part.slice(0, at).trim();
    const version = part.slice(at + 1).trim();

    if (at <= 0 || !/^\d{1,16}$/.test(version)) return null;

    claimed[name] = Number(version);
  }

  let moved: Record<string, number>;

  try {
    moved = await versionSource().changed(claimed, 0);
  } catch {
    return null;
  }

  if (Object.keys(moved).length > 0) return null;

  return Object.keys(claimed)
    .sort()
    .map((name) => JSON.stringify(name) + "@" + claimed[name])
    .join(",");
}

/** How long one change's render is kept for tabs still arriving. */
export const SHARED_RENDER_MS = 10_000;

/** At most this many renders are held at once; the oldest is dropped first. */
const MAX_HELD = 500;

const held = new Map<string, { payload: Promise<string>; at: number }>();

/**
 * The render for `key`: the one already done or under way, or `render`'s.
 * A render that fails is not kept - the next tab tries again.
 */
export function shareRender(
  key: string,
  render: () => Promise<string>,
): Promise<string> {
  const now = Date.now();
  const found = held.get(key);

  if (found && now - found.at < SHARED_RENDER_MS) return found.payload;

  for (const [k, entry] of held)
    if (now - entry.at >= SHARED_RENDER_MS) held.delete(k);
  while (held.size >= MAX_HELD) held.delete(held.keys().next().value as string);

  const payload = render();

  held.set(key, { payload, at: now });
  payload.catch(() => {
    if (held.get(key)?.payload === payload) held.delete(key);
  });

  return payload;
}
