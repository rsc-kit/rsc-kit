/**
 * Which of these an error is, readable by every copy of this module.
 *
 * The app's code and the server's are bundled apart, so an app can hold one
 * copy of these classes while the rpc() client throws from another - and
 * instanceof compares classes, so a server component's
 * `error instanceof ServerAuthenticationError` never matched an rpc() that
 * failed because the visitor was signed out. Each instance is marked under a
 * registry symbol both copies share, and instanceof reads the mark.
 */
const KIND = Symbol.for("rsc-kit.error-kind");

function mark(error: Error, kind: string): void {
  Object.defineProperty(error, KIND, { value: kind });
}

function isKind(value: unknown, kind: string): boolean {
  return typeof value === "object" && value !== null && (value as Record<symbol, unknown>)[KIND] === kind;
}

export class ServerValidationError extends Error {
  /** Whichever copy of this module threw it; see KIND. */
  static [Symbol.hasInstance](value: unknown): boolean {
    return isKind(value, "ServerValidationError");
  }

  public readonly errors: Record<string, string[]>;

  constructor(message: string, errors: Record<string, string[]>) {
    super(message);
    this.name = "ServerValidationError";
    mark(this, "ServerValidationError");
    this.errors = errors;
  }

  /** The messages about one input or another, by field name - a nested one dot-joined. */
  get fieldErrors(): Record<string, string[]> {
    const { "": _form, ...fields } = this.errors;

    return fields;
  }

  /** The messages about the input as a whole, kept under "" in `errors`. */
  get formErrors(): string[] {
    return this.errors[""] ?? [];
  }
}

/**
 * The redirect the last action answered with, for the one caller that asks.
 *
 * An action that redirects resolves - the navigation is already under way
 * and the caller has nothing to do - which leaves a form that wants to know
 * whether to say "saved" with no way to tell a redirect from a void answer.
 * callServer notes the destination here; <Form> clears it before its action
 * runs and reads it, always, right after its await - so a form only ever sees
 * a redirect its own action made. A note nobody reads (an action called
 * outside a Form) is cleared by the next form's submit instead of being taken
 * for that form's redirect. Nothing else needs to read it.
 */
let lastRedirect: string | null = null;

export function noteRedirected(location: string): void {
  lastRedirect = location;
}

/**
 * Whether a redirect came back to the page the action was called from - Laravel's
 * back(), Fortify's answer to enabling two-factor. That is the save succeeding
 * with the page re-rendered under the form, not the visitor being taken away,
 * so a form or a button settles it as a success. `from` is the path and query
 * the page had when the action was called; the hash is not the page.
 */
export function redirectedBack(location: string, from: string): boolean {
  const to = new URL(location, window.location.href);

  return to.origin === window.location.origin && to.pathname + to.search === from;
}

/** The redirect the action just performed, if it did - read once. */
export function redirectedTo(): string | null {
  const location = lastRedirect;

  lastRedirect = null;

  return location;
}

export class ServerRedirectError extends Error {
  /** Whichever copy of this module threw it; see KIND. */
  static [Symbol.hasInstance](value: unknown): boolean {
    return isKind(value, "ServerRedirectError");
  }

  public readonly location: string;
  /** What the action revalidated before it redirected. */
  public readonly revalidated: string[];

  constructor(location: string, revalidated: string[] = []) {
    super(`Server action redirected to ${location}`);
    this.name = "ServerRedirectError";
    mark(this, "ServerRedirectError");
    this.location = location;
    this.revalidated = revalidated;
  }
}

export class ServerAuthenticationError extends Error {
  /** Whichever copy of this module threw it; see KIND. */
  static [Symbol.hasInstance](value: unknown): boolean {
    return isKind(value, "ServerAuthenticationError");
  }

  constructor(message: string = "Unauthenticated.") {
    super(message);
    this.name = "ServerAuthenticationError";
    mark(this, "ServerAuthenticationError");
  }
}

export class ServerAuthorizationError extends Error {
  /** Whichever copy of this module threw it; see KIND. */
  static [Symbol.hasInstance](value: unknown): boolean {
    return isKind(value, "ServerAuthorizationError");
  }

  constructor(message: string = "This action is unauthorized.") {
    super(message);
    this.name = "ServerAuthorizationError";
    mark(this, "ServerAuthorizationError");
  }
}

export class ServerDumpError extends Error {
  /** Whichever copy of this module threw it; see KIND. */
  static [Symbol.hasInstance](value: unknown): boolean {
    return isKind(value, "ServerDumpError");
  }

  constructor() {
    super("Server returned a dump response.");
    this.name = "ServerDumpError";
    mark(this, "ServerDumpError");
  }
}

export class ServerSessionExpiredError extends Error {
  /** Whichever copy of this module threw it; see KIND. */
  static [Symbol.hasInstance](value: unknown): boolean {
    return isKind(value, "ServerSessionExpiredError");
  }

  constructor(message: string = "Your session has expired. Please refresh the page.") {
    super(message);
    this.name = "ServerSessionExpiredError";
    mark(this, "ServerSessionExpiredError");
  }
}

/**
 * Turn a failed server-action response into the error it describes.
 *
 * A server action that does not succeed answers with JSON or a redirect
 * header rather than a Flight stream. Passing one of those to the Flight
 * decoder does not produce the server's message — it produces an internal
 * parser failure ("enqueueModel is not a function") or a truncated read
 * ("Connection closed."), which is what reached onError before this existed.
 *
 * Returns without throwing when the response is a stream to be decoded.
 */
export async function throwForFailedAction(response: Response): Promise<void> {
  // Before the status: a redirect the action asked for is a 204 with the
  // destination in this header - an ok answer with no Flight in it - and
  // an expired session's is a 401. Read first, the header decides for both.
  // Read after `ok`, the 204 fell through to the Flight decoder with an
  // empty body, and the form waited forever.
  const location = response.headers.get("X-RSC-Redirect");

  if (location !== null && location !== "") {
    throw new ServerRedirectError(
      location,
      response.headers.get("X-RSC-Revalidate")?.split(",") ?? [],
    );
  }

  // A refusal is a payload whatever its status - a rate limit's is a 429 -
  // and the decoder reads it as the action's answer.
  if (response.ok || isPayload(response)) return;

  if (response.status === 422) {
    const payload = (await response.json().catch(() => null)) as
      | { message?: string; errors?: Record<string, string[]> }
      | null;

    throw new ServerValidationError(
      payload?.message ?? "Validation failed",
      payload?.errors ?? {},
    );
  }

  if (response.status === 413) {
    throw new Error("Server action refused: the body is over the host's maxActionBody");
  }

  // In development the renderer says what failed, and the overlay shows it
  // (devErrorOverlay.ts, installed by the dev browser entry only - a hook,
  // so none of it is in the runtime every production page loads).
  await (globalThis as { __rscKitDevActionError?: (r: Response) => Promise<void> }).__rscKitDevActionError?.(response);

  throw new Error(`Server action failed with ${response.status}`);
}

/**
 * A 429 that is not the app's answer - a CDN's rate limit, a proxy's, a
 * host's edge holding a client the app refused - as the refusal it is:
 * shown on the form, never as "Something went wrong". `retryAfter` is its
 * `Retry-After` in seconds, null when it gave none, and is what tells it
 * apart from an app's own refusal: words drawn in a language of their own
 * (press's tooManyAttempts) replace this English with it.
 */
export function limitedResult(response: Response): { serverError: string; retryAfter: number | null } {
  // Seconds, as every CDN sends it. An HTTP date is read as no wait given.
  const header = response.headers.get("Retry-After");
  const seconds = Number(header);
  const retryAfter = header && seconds >= 0 ? Math.ceil(seconds) : null;

  return {
    serverError:
      retryAfter === null
        ? "Too many attempts. Try again later."
        : `Too many attempts. Try again in ${retryAfter} second${retryAfter === 1 ? "" : "s"}.`,
    retryAfter,
  };
}

/**
 * Reject a payload response that is not one.
 *
 * The page a PPR route serves is a static shell: real HTML, status 200, with
 * its Suspense fallbacks showing. Everything below them arrives in a second
 * request. If that request fails there is nothing on screen to say so — the
 * skeletons simply stay, for ever — and handing the failure body to the Flight
 * decoder reports the decoder's confusion rather than the status.
 */
export function throwForFailedPayload(response: Response): void {
  if (response.ok) return;

  // A 404 that is a payload is the not-found page, rendered: a url a
  // pattern's shell answered with a 200 and a page that, run for real,
  // found no row - a subcategory under the wrong category. The page is
  // what the visitor should see; refusing it left the shell's content on
  // screen with nothing hydrated behind it, and every tap dead.
  if (isPayload(response)) return;

  throw new Error(`${response.url} answered ${response.status}`);
}

/** Whether a response is a Flight payload, whatever its status. */
export function isPayload(response: Response): boolean {
  return (response.headers.get("Content-Type") ?? "").includes("text/x-component");
}

/**
 * Announce a failure that nothing else will.
 *
 * Dispatched as well as logged: an app that wants to replace a stuck skeleton
 * with something honest has no other way to find out.
 */
export function reportClientFailure(scope: string, error: unknown): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("rsc-client-error", { detail: { scope, error } }));
  }

  console.error(`[rsc-kit] ${scope}`, error);
}
