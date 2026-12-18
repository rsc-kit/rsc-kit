// Spans, through @opentelemetry/api and nothing else.
//
// The API is the half of OpenTelemetry a library is meant to depend on: a
// tracer it hands out is a no-op until the app registers an SDK, so a render
// in an app that never did pays for a function call and an `isRecording()`
// that answers false. The SDK, the exporter and where the spans go are the
// app's, set up in instrumentation.ts's register() - the same split Next
// makes, and the reason nothing here is configured.
//
// What is traced is what only the engine can see: which page a request was,
// how long its render streamed, the middleware that ran first, an action or
// a query by name, and each call to the backend - which carries the trace on
// to it as `traceparent`, so a Laravel or Go span joins the same trace.

import { AsyncLocalStorage } from "node:async_hooks";
import {
  context,
  isSpanContextValid,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
  type Attributes,
  type Context,
  type Span,
  type SpanOptions,
} from "@opentelemetry/api";
import type { ManifestRoute } from "./manifest.js";
import { isRedirectSignal } from "./redirectDigest.js";
import { isNotFoundSignal } from "./notFound.js";
import { ActionRefusal, ActionValidationError } from "./action.js";
import { ServerAuthenticationError, ServerAuthorizationError } from "./js/errors.js";

export { SpanKind };

const tracer = () => trace.getTracer("rsc-kit");

/**
 * Which span is the parent, kept by the engine itself.
 *
 * OpenTelemetry's own `context.active()` follows an await only once the app
 * has registered a context manager, which a Node SDK does and a Worker's or
 * an edge function's often does not - and without one every span here would
 * be a trace of its own. The engine already needs async context on every
 * host it runs on, so it keeps the chain itself, and sets OpenTelemetry's
 * too: an app's own span inside an rpc() function nests where it has one.
 *
 * On the global, so two copies of this module - the host's and the
 * engine's - agree on the chain.
 */
const parents = ((globalThis as Record<symbol, unknown>)[Symbol.for("@rsc-kit/core.trace-parent")] ??=
  new AsyncLocalStorage<Context>()) as AsyncLocalStorage<Context>;

function parentContext(): Context {
  return parents.getStore() ?? context.active();
}

/** The span and the context it is the parent in, or null when there is no SDK. */
function start(name: string, options: SpanOptions, parent: Context = parentContext()): [Span, Context] {
  const span = tracer().startSpan(name, options, parent);

  return [span, trace.setSpan(parent, span)];
}

/**
 * Runs `work` with `span` as the parent of whatever it starts. With no SDK
 * the tracer's span is a blank one - no trace id - and there is nothing to
 * carry: the work runs as it would have.
 */
function within<T>(span: Span, ctx: Context, work: () => T): T {
  if (!isSpanContextValid(span.spanContext())) return work();

  return parents.run(ctx, () => context.with(ctx, work));
}

/**
 * A page's answer, not a failure: a redirect, a missing page, a refusal the
 * visitor is shown. Marking these as errors would put every login redirect
 * in an error rate.
 */
function answered(error: unknown): boolean {
  return (
    isRedirectSignal(error) ||
    isNotFoundSignal(error) ||
    error instanceof ActionRefusal ||
    error instanceof ActionValidationError ||
    error instanceof ServerAuthenticationError ||
    error instanceof ServerAuthorizationError
  );
}

/** Ends a span on an error - recorded as one unless it was the page's answer. */
export function endFailed(span: Span, error: unknown): void {
  if (answered(error)) {
    span.setAttribute("rsc_kit.outcome", isRedirectSignal(error) ? "redirect" : isNotFoundSignal(error) ? "not_found" : "refused");
  } else {
    span.recordException(error instanceof Error ? error : String(error));
    span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
  }

  span.end();
}

/**
 * Runs `work` inside a new active span, ended when it settles. Whatever the
 * work starts - a host call, a nested render - is its child.
 */
export function inSpan<T>(
  name: string,
  attributes: Attributes,
  work: (span: Span) => Promise<T>,
  kind: SpanKind = SpanKind.INTERNAL,
): Promise<T> {
  const [span, ctx] = start(name, { kind, attributes });

  return within(span, ctx, async () => {
    try {
      const result = await work(span);

      span.end();

      return result;
    } catch (error) {
      endFailed(span, error);
      throw error;
    }
  });
}

/**
 * Like inSpan, for work that answers with a stream: the span lasts until the
 * stream does - read to the end, cancelled by a visitor who left, or failed -
 * rather than until the first byte, which is when a streamed render has
 * barely started. `streamOf` finds the stream in the result and `withStream`
 * puts the watched one back; a result with none ends the span at once.
 */
export function inStreamSpan<T>(
  name: string,
  attributes: Attributes,
  work: (span: Span) => Promise<T>,
  streamOf: (result: T) => ReadableStream | undefined,
  withStream: (result: T, stream: ReadableStream) => T,
  kind: SpanKind = SpanKind.INTERNAL,
): Promise<T> {
  const [span, ctx] = start(name, { kind, attributes });

  return within(span, ctx, async () => {
    let result: T;

    try {
      result = await work(span);
    } catch (error) {
      endFailed(span, error);
      throw error;
    }

    const stream = result == null ? undefined : streamOf(result);

    // Not recording - no SDK, or sampled out - is the common case, and
    // costs nothing more: the stream is handed back as it came.
    if (!stream || !span.isRecording()) {
      span.end();

      return result;
    }

    return withStream(result, endsWith(stream, span));
  });
}

/** The same bytes, with the span ended when they stop. */
export function endsWith(stream: ReadableStream, span: Span, onEnd?: () => void): ReadableStream {
  const reader = stream.getReader();
  let ended = false;
  const end = (error?: unknown) => {
    if (ended) return;
    ended = true;

    if (error === undefined) span.end();
    else endFailed(span, error);

    onEnd?.();
  };

  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();

        if (done) {
          end();
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        end(error);
        controller.error(error);
      }
    },
    cancel(reason) {
      span.setAttribute("rsc_kit.cancelled", true);
      end();

      return reader.cancel(reason);
    },
  });
}

/**
 * The span for one request, continuing a trace that arrived with it - a
 * proxy or a CDN in front that sent `traceparent`. Its name is the method
 * until the page is known; routeSpan() names it after the route.
 *
 * `keep` is the platform's waitUntil, where it has one: a Worker or a
 * serverless function is frozen once the response is over, and spans still
 * in the SDK's buffer then would never be sent. There, each request's are
 * flushed as it ends. A server's processor exports on its own schedule.
 */
export function inRequestSpan(
  request: Request,
  work: () => Promise<Response | null>,
  keep?: (work: Promise<unknown>) => void,
): Promise<Response | null> {
  const url = new URL(request.url);
  const [span, ctx] = start(
    request.method,
    {
      kind: SpanKind.SERVER,
      attributes: {
        "http.request.method": request.method,
        "url.path": url.pathname,
        "url.scheme": url.protocol.replace(/:$/, ""),
      },
    },
    propagation.extract(context.active(), request.headers, headersGetter),
  );

  if (!span.isRecording()) {
    span.end();

    return within(span, ctx, work);
  }

  let ended: () => void = () => {};

  if (keep) keep(new Promise<void>((resolve) => (ended = resolve)).then(flushSpans));

  const finish = (error?: unknown) => {
    if (error === undefined) span.end();
    else endFailed(span, error);

    ended();
  };

  return within(span, ctx, async () => {
    let response: Response | null;

    try {
      response = await work();
    } catch (error) {
      finish(error);
      throw error;
    }

    // Not this engine's to answer: a fallback behind it will.
    if (!response) {
      span.setAttribute("rsc_kit.passed_on", true);
      finish();

      return response;
    }

    span.setAttribute("http.response.status_code", response.status);

    if (response.status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });

    if (!response.body) {
      finish();

      return response;
    }

    return new Response(endsWith(response.body, span, ended), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  });
}

/** Whatever the registered SDK still holds, sent now. Never throws. */
async function flushSpans(): Promise<void> {
  const provider = trace.getTracerProvider() as { getDelegate?: () => unknown; forceFlush?: () => Promise<void> };
  const sdk = (provider.getDelegate?.() ?? provider) as { forceFlush?: () => Promise<void> };

  try {
    await sdk.forceFlush?.();
  } catch (error) {
    console.warn("[rsc-kit] sending spans failed:", error);
  }
}

const headersGetter = {
  get: (carrier: Headers, key: string) => carrier.get(key) ?? undefined,
  keys: (carrier: Headers) => [...carrier.keys()],
};

/** The route as a pattern - /posts/[id] - the low-cardinality name a span is grouped by. */
export function routePattern(route: ManifestRoute): string {
  return (
    "/" +
    route.segments
      .map((s) => (s.type === "static" ? s.value : s.type === "catchAll" ? `[...${s.value}]` : `[${s.value}]`))
      .join("/")
  );
}

/** Names the request's span after the page it matched. */
export function routeSpan(method: string, route: ManifestRoute): void {
  const span = trace.getSpan(parentContext());

  if (!span?.isRecording()) return;

  const pattern = routePattern(route);

  span.setAttribute("http.route", pattern);
  span.updateName(`${method} ${pattern}`);
}

/**
 * The headers that carry the active trace on to the backend: `traceparent`
 * and whatever else the registered propagator writes. Empty with no SDK.
 */
export function traceHeaders(): Record<string, string> {
  const carrier: Record<string, string> = {};

  propagation.inject(parentContext(), carrier);

  return carrier;
}

type Engine = import("./host.js").RscEngine;

/**
 * The engine with a span around each thing it does for a request. Only the
 * methods a request reaches are wrapped; the rest are the engine's own, on
 * its prototype. Each render's span lasts as long as its stream, so a host
 * call made while a Suspense boundary is still streaming is its child.
 */
export function tracedEngine(engine: Engine): Engine {
  // Defined, not assigned: an engine is often a module namespace - the
  // built server's `import * as engine` - whose exports are read-only, and
  // assigning over an inherited read-only property throws.
  const traced: Engine = Object.create(engine);
  const set = <K extends keyof Engine>(key: K, value: Engine[K]) =>
    Object.defineProperty(traced, key, { value, writable: true, enumerable: true, configurable: true });
  const page = (component: string, output: string): Attributes => ({ "rsc_kit.page": component, "rsc_kit.render.output": output });

  set("handleRscStream", (component, ...rest) =>
    inStreamSpan(
      "rsc-kit.render",
      page(component, "payload"),
      () => engine.handleRscStream(component, ...rest),
      (r) => r.stream,
      (r, stream) => ({ ...r, stream }),
    ),
  );

  set("handleRscHtmlStream", (component, ...rest) =>
    inStreamSpan(
      "rsc-kit.render",
      page(component, "html"),
      () => engine.handleRscHtmlStream(component, ...rest),
      (r) => r.htmlStream,
      (r, htmlStream) => ({ ...r, htmlStream }),
    ),
  );

  const formPost = engine.handleRscFormPost;

  if (formPost) {
    set("handleRscFormPost", (component, ...rest) =>
      inStreamSpan(
        "rsc-kit.render",
        { ...page(component, "html"), "rsc_kit.form_post": true },
        () => formPost.call(engine, component, ...rest),
        (r) => r.htmlStream,
        (r, htmlStream) => ({ ...r, htmlStream }),
      ),
    );
  }

  const resume = engine.handleRscResume;

  if (resume) {
    set("handleRscResume", (component, ...rest) =>
      inStreamSpan(
        "rsc-kit.render",
        page(component, "resume"),
        () => resume.call(engine, component, ...rest),
        (r) => r.htmlStream,
        (r, htmlStream) => ({ ...r, htmlStream }),
      ),
    );
  }

  const revalidate = engine.handleRscRevalidate;

  if (revalidate) {
    set("handleRscRevalidate", (target, ...rest) =>
      inSpan("rsc-kit.render", { "rsc_kit.render.output": "section", "rsc_kit.section": target }, () => revalidate.call(engine, target, ...rest)),
    );
  }

  const middleware = engine.runRouteMiddleware;

  if (middleware) {
    set("runRouteMiddleware", (component, props) =>
      inSpan("rsc-kit.middleware", { "rsc_kit.page": component }, () => middleware.call(engine, component, props)),
    );
  }

  set("handleAction", (actionId, ...rest) =>
    inStreamSpan(
      "rsc-kit.action",
      { "rsc_kit.action": actionId },
      () => engine.handleAction(actionId, ...rest),
      (r) => r.stream,
      (r, stream) => ({ ...r, stream }),
    ),
  );

  const query = engine.handleQuery;

  if (query) {
    set("handleQuery", (id, ...rest) =>
      inStreamSpan(
        "rsc-kit.query",
        { "rsc_kit.query": id },
        async (span) => {
          const result = await query.call(engine, id, ...rest);

          // A refusal is answered with its status, and is not a failure.
          if (result && "status" in result) span.setAttribute("rsc_kit.status", result.status);

          return result;
        },
        (r) => (r && "stream" in r ? r.stream : undefined),
        (r, stream) => ({ ...(r as { stream: ReadableStream; cacheControl: string }), stream }),
      ),
    );
  }

  const api = engine.handleApiRoute;

  if (api) {
    set("handleApiRoute", (name, request, ...rest) =>
      inStreamSpan(
        "rsc-kit.api_route",
        { "rsc_kit.api_route": name },
        async (span) => {
          const response = await api.call(engine, name, request, ...rest);

          span.setAttribute("http.response.status_code", response.status);

          return response;
        },
        (r) => r.body ?? undefined,
        (r, body) => new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers }),
      ),
    );
  }

  return traced;
}
