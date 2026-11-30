// Draft mode: one visitor - an editor - sees the page as it is now, not as the
// build stored it.
//
//   'use server'
//   import { draftMode } from '@rsc-kit/core/draft'
//
//   export async function preview(slug: string) {
//     ;(await draftMode()).enable()
//     redirect(`/${slug}`)
//   }
//
//   // in the page
//   const { isEnabled } = await draftMode()
//   const post = isEnabled ? await posts.latest(slug) : await posts.published(slug)
//
// A stored page, a kept page and a PPR shell are each the page as it was for
// everyone at some moment, and an unpublished change is in none of them. In
// draft mode the host skips all three for this visitor and renders the page
// whole, on every request, sent `private, no-store` so nothing between keeps
// it. Everyone else is served exactly as before.
//
// The switch is a cookie signed with a key made from RSC_SIGNING_SECRET - the
// secret refreshOn signs names with - so a visitor cannot write one. It carries when it
// expires, inside what is signed, so a cookie kept past its Max-Age is
// refused too.

import { DRAFT_COOKIE, DRAFT_HINT_COOKIE } from "./headers.js";
import { cookies, drafting, requestPageUrl } from "./request.js";
import { revalidate } from "./revalidate.js";
import { signFor, verifyFor } from "./changed.js";

export { DRAFT_COOKIE } from "./headers.js";

/** How long draft mode lasts unless enable() is told otherwise: an hour. */
export const DRAFT_MAX_AGE = 3600;

export interface DraftModeOptions {
  /** Seconds until the cookie, and the signature inside it, expire. An hour by default. */
  maxAge?: number;
}

export interface DraftMode {
  /**
   * Whether this request is in draft mode. False during a build, in a page
   * a cache keeps for everyone and inside `cache()` across requests: each of
   * those is the published page by construction.
   */
  readonly isEnabled: boolean;
  /**
   * Turn draft mode on for this visitor, from a server action, a route.ts or
   * middleware - anywhere a cookie can still be set. Called in an action, the
   * page it was called from renders again in draft mode in the same answer.
   */
  enable(options?: DraftModeOptions): Promise<void>;
  /** Turn it off again. Same rule about where. */
  disable(): Promise<void>;
}

/** The key's purpose, so no other signature the app hands out is one of these. */
const PURPOSE = "draft-mode";

/**
 * The visitor's draft mode, for this request.
 *
 * Asynchronous like cookies(), and for the same reason it can be: a page
 * asks it during a render, an action changes it. Asking is not a read of the
 * request - a page that only asks is still stored at build time, where the
 * answer is false.
 */
export async function draftMode(): Promise<DraftMode> {
  return {
    get isEnabled() {
      return drafting();
    },

    async enable(options = {}) {
      const maxAge = Math.floor(options.maxAge ?? DRAFT_MAX_AGE);

      if (!(maxAge > 0)) throw new Error(`[rsc-kit] draftMode().enable(): maxAge is seconds above 0, got ${options.maxAge}`);

      const expires = Math.floor(Date.now() / 1000) + maxAge;
      const value = `${expires}.${await signFor(PURPOSE, String(expires))}`;
      const jar = await cookies();
      const secure = requestPageUrl()?.startsWith("https:") ?? false;

      // Lax, not Strict: the editor follows a link from the panel - or from
      // an email - to the page, and Strict would leave the cookie behind on
      // exactly that request.
      jar.set(DRAFT_COOKIE, value, { path: "/", maxAge, httpOnly: true, sameSite: "lax", secure });
      jar.set(DRAFT_HINT_COOKIE, "1", { path: "/", maxAge, sameSite: "lax", secure });

      // Every page this tab prefetched or kept behind this one is the
      // published version: an action's answer drops them on the client, and
      // brings the page it was called from back rendered as a draft.
      revalidate("all");
    },

    async disable() {
      const jar = await cookies();

      jar.delete(DRAFT_COOKIE, { path: "/" });
      jar.delete(DRAFT_HINT_COOKIE, { path: "/" });

      // And the other way round: nothing rendered as a draft stays on the client.
      revalidate("all");
    },
  };
}

/**
 * Whether a cookie value is one enable() wrote and that has not expired.
 * Never throws: a secret that is missing, or a value someone made up, is
 * simply not draft mode.
 */
export async function validDraftCookie(value: string, now = Date.now()): Promise<boolean> {
  const dot = value.indexOf(".");

  if (dot <= 0 || value.length > 200) return false;

  const expires = Number(value.slice(0, dot));

  if (!Number.isSafeInteger(expires) || expires * 1000 <= now) return false;

  try {
    return await verifyFor(PURPOSE, String(expires), value.slice(dot + 1));
  } catch {
    return false;
  }
}

/**
 * Whether a request arrives in draft mode. The host asks this of every
 * request, so a request without the cookie is answered by a string search
 * and nothing else: no parsing, no signature.
 */
export async function requestInDraft(request: Request): Promise<boolean> {
  const header = request.headers.get("cookie");

  if (header === null || !header.includes(`${DRAFT_COOKIE}=`)) return false;

  for (const part of header.split(";")) {
    const eq = part.indexOf("=");

    if (eq === -1 || part.slice(0, eq).trim() !== DRAFT_COOKIE) continue;

    let value = part.slice(eq + 1).trim();

    try {
      value = decodeURIComponent(value);
    } catch {
      // Left as it arrived, which then fails the check.
    }

    if (await validDraftCookie(value)) return true;
  }

  return false;
}
