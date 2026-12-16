import { toJSON } from 'seroval/write';
import { deleteCookie, getCookies, setCookie } from './cookies.ts';
import type { CookieOptions } from './cookies.ts';
import { serialOptions, storePlugins } from './serial.ts';
import { answerErrors, noSpan, startSpan, Tracer } from './trace.ts';
import type { EndSpan, TraceHandler } from './trace.ts';

/**
 * What a request is for. A form post to a server function is a call, and a
 * form post to a page with `?__action=<id>` is a page.
 */
export type RequestKind = 'page' | 'endpoint' | 'call' | 'defer';

/**
 * Values that middleware hands to the components, server functions and
 * endpoints of a request, such as the user. An app adds fields to it:
 *
 * ```ts
 * declare module 'brumate/server' {
 *   interface Locals {
 *     user?: { id: string; name: string };
 *   }
 * }
 * ```
 */
// oxlint-disable-next-line typescript/no-empty-interface, typescript/no-empty-object-type -- Apps add the fields.
export interface Locals {}

/** The server function that a request calls, with its arguments as they were read. */
export interface RequestCall {
  id: string;
  args: unknown[];
}

export interface RequestEventOptions {
  kind?: RequestKind;
  /**
   * Keeps work going after the response ends, such as the `waitUntil` of
   * Cloudflare Workers. Without it, the promise runs on its own and its
   * error is logged.
   */
  waitUntil?: (promise: Promise<unknown>) => void;
  /**
   * The address of the client as the server saw it, such as the remote
   * address of the socket. `clientAddress` reads it, and looks past the
   * trusted proxies in `X-Forwarded-For` when it is one of them.
   */
  address?: string;
  /** True while the build prerenders the page. Rate limits do not count then. */
  prerender?: boolean;
  /** The `onError` of the app, which gets the errors of this request. */
  onError?: ServerErrorHandler;
  /** The `onTrace` of the app, which gets the spans of this request. */
  onTrace?: TraceHandler;
}

/** Where the server takes the error of a `waitUntil` promise that no host keeps, in place of the log. */
export const failures: { report?: (error: unknown, event: RequestEvent) => void } = {};

/** Where the server met an error: `'stream'` is a `#loading` body or a route after the response started. */
export type ServerErrorKind = RequestKind | 'stream';

/** What `onError` of `src/middleware.ts` knows about an error. */
export interface ServerErrorInfo {
  /** The request that met the error, when there is one. */
  event: RequestEvent | undefined;
  kind: ServerErrorKind;
}

/** The `onError` export of `src/middleware.ts`. */
export type ServerErrorHandler = (error: unknown, info: ServerErrorInfo) => unknown;

/** The `onError` of a request, with the errors it got, so an error read in two places counts once. */
export interface ErrorSink {
  handler: ServerErrorHandler;
  handled: WeakSet<object>;
}

/** The sink of a handler, or none without one. */
export function errorSink(handler: ServerErrorHandler | undefined): ErrorSink | undefined {
  return handler && { handler, handled: new WeakSet() };
}

/**
 * A request that the server handles: a server function call, a form post,
 * a page render, or a call of middleware or an endpoint. Its methods read
 * the request and change the response. Get it with `getEvent()`.
 */
/** A step of the render of a page, for the Server tab of the devtools. */
export interface TraceEntry {
  kind: 'render' | 'stream' | 'memo' | 'call' | 'body';
  label: string;
  start: number;
  /** Undefined while it runs. */
  end?: number;
  failed?: boolean;
}

const noTrace = noSpan;

/** Ends an entry of the trace when a value settles, if it is a promise, or at once. */
export function traceValue<T>(value: T, end: EndSpan): T {
  const thenable = value as unknown as PromiseLike<unknown> | null | undefined;
  if (thenable && typeof thenable.then === 'function') {
    thenable.then(
      () => end(),
      (error: unknown) => end(true, error),
    );
  } else {
    end();
  }
  return value;
}

/** The headers that tell who the user is. */
const PERSONAL = new Set(['cookie', 'authorization']);

/**
 * Calls `read` when code reads the headers that tell who the user is, by
 * name or by going through all the headers.
 */
function watchPersonal(headers: Headers, read: () => void): void {
  const get = headers.get.bind(headers);
  const has = headers.has.bind(headers);
  Object.assign(headers, {
    get: (name: string) => {
      if (PERSONAL.has(name.toLowerCase())) {
        read();
      }
      return get(name);
    },
    has: (name: string) => {
      if (PERSONAL.has(name.toLowerCase())) {
        read();
      }
      return has(name);
    },
  });
  for (const method of ['entries', 'forEach', 'values', Symbol.iterator] as const) {
    const all = (headers[method] as (...args: unknown[]) => unknown).bind(headers);
    Object.defineProperty(headers, method, {
      value: (...args: unknown[]) => {
        read();
        return all(...args);
      },
      configurable: true,
    });
  }
}

export class RequestEvent {
  readonly request: Request;
  /** What the request is for. */
  readonly kind: RequestKind;
  /** For a call, and a page that a form posted to, the server function and its arguments. */
  call?: RequestCall;
  /** Values for this request, which middleware writes and the rest of the request reads. */
  readonly locals: Locals = {};
  /** The address of the client as the server saw it, when the server passed it. */
  readonly address?: string;
  /** True while the build prerenders the page. */
  readonly prerender: boolean;
  /**
   * The Content Security Policy nonce of the render, from its `nonce` option. Undefined without
   * one. A component that writes an inline script with `raw()` gives it this nonce.
   */
  nonce?: string;
  /**
   * The pattern of the route files that matched the path, such as
   * `/todos/[id]`. `handleRoute` sets it. Undefined for a path that no route
   * matches.
   */
  route?: string;
  /** Headers to add to the response, such as `cache-control`. */
  readonly headers: Headers = new Headers();
  /** The status that `setStatus` set. */
  status?: number;
  /** Server functions that `refresh` named, whose memos the client loads again. */
  refreshed?: Set<unknown>;
  /** Cookies that this request set, or deleted with undefined, so later reads see them. */
  cookies?: Map<string, string | undefined>;
  /**
   * True once the request read its cookies or its `authorization` header, or
   * set a cookie, such as for a session. The answer then depends on the user,
   * so a page with `cache` is not cached for everyone.
   */
  personal = false;
  /**
   * In development, what the render of the page did and when, in
   * milliseconds from its start, for the Server tab of the devtools.
   */
  trace?: TraceEntry[];
  /** When the trace started, by `performance.now()`. */
  traceStart = 0;

  /** Makes the spans for `onTrace`, when the app has one. */
  readonly tracer: Tracer | undefined;

  /**
   * Starts an entry of the trace, for the devtools in development and for
   * `onTrace`, and returns what ends it. Without either it makes nothing.
   */
  traced(kind: TraceEntry['kind'], label: string): EndSpan {
    const trace = this.trace;
    const end = this.tracer ? startSpan(this, `brumate.${kind}`, label) : noTrace;
    if (!trace) {
      return end;
    }
    const entry: TraceEntry = { kind, label, start: performance.now() - this.traceStart };
    trace.push(entry);
    return (failed, error) => {
      entry.end = performance.now() - this.traceStart;
      if (failed) {
        entry.failed = true;
      }
      end(failed, error);
    };
  }

  /**
   * The tags of the `cached` functions that the request called, with the
   * version that each had then, so `revalidate` drops the page that it renders.
   */
  readonly cacheTags: Map<string, string | undefined> = new Map();
  private readonly controller = new AbortController();
  /**
   * Aborts when the request no longer needs an answer: the request's own
   * signal aborts, or the reader of the response went away, such as a
   * browser that left the page while it streamed. Pass it on, such as to
   * `fetch(url, { signal })`, so work that nobody waits for stops.
   */
  readonly signal: AbortSignal = this.controller.signal;
  /** Where the errors of the request go, when the app has an `onError`. */
  readonly errors: ErrorSink | undefined;
  private readonly keepGoing?: (promise: Promise<unknown>) => void;

  constructor(request: Request, options: RequestEventOptions = {}) {
    this.request = request;
    this.kind = options.kind ?? 'page';
    this.keepGoing = options.waitUntil;
    this.address = options.address;
    this.prerender = options.prerender ?? false;
    this.errors = errorSink(options.onError);
    if (options.onTrace) {
      this.tracer = new Tracer(options.onTrace, request.headers.get('traceparent'));
    }
    watchPersonal(request.headers, () => {
      this.personal = true;
    });
    const outer = request.signal;
    if (outer?.aborted) {
      this.controller.abort(outer.reason);
    } else {
      outer?.addEventListener('abort', () => this.abort(outer.reason), { once: true });
    }
  }

  /** Aborts `signal`, such as when the response's reader went away. The server calls it. */
  abort(reason?: unknown): void {
    if (!this.signal.aborted) {
      this.controller.abort(reason);
    }
  }

  /**
   * Keeps work going after the response ends, such as a log line or
   * analytics. On a host that stops a function when its response ends, the
   * server passes the promise to the host, through the `waitUntil` option.
   * Elsewhere the promise runs on its own, and its error is logged.
   */
  waitUntil(promise: Promise<unknown>): void {
    if (this.keepGoing) {
      this.keepGoing(promise);
    } else {
      promise.catch((error: unknown) => (failures.report ?? console.error)(error, this));
    }
  }

  /**
   * Sets the status of the page response, such as 404 for a page that shows
   * that nothing was found. It works while the first render of a page runs.
   * Markup that streams later, such as a `#loading` body, cannot change it,
   * because the response has started by then.
   */
  setStatus(status: number): void {
    this.status = status;
  }

  /**
   * Asks the client to load again the memos that call a server function, such
   * as a list after a server function adds to it. The compiler gives those
   * memos client code, so they can load.
   */
  refresh(fn: (...args: never[]) => unknown): void {
    this.refreshed ??= new Set();
    this.refreshed.add(unwrap(fn));
  }

  /** The cookies of the request, with the ones that this request set or deleted. */
  getCookies(): Record<string, string> {
    return getCookies(this);
  }

  /** A cookie of the request, or the value that this request set. */
  getCookie(name: string): string | undefined {
    return getCookies(this)[name];
  }

  /**
   * Sets a cookie on the response. It is `HttpOnly`, `SameSite=Lax` and on
   * the path `/` unless the options say otherwise, and `Secure` on HTTPS.
   * Markup that streams later, such as a `#loading` body, cannot set cookies,
   * because the response has started.
   */
  setCookie(name: string, value: string, options: CookieOptions = {}): void {
    setCookie(this, name, value, options);
  }

  /** Deletes a cookie. Pass the `path` and `domain` that it was set with, if they were not the defaults. */
  deleteCookie(name: string, options: Pick<CookieOptions, 'path' | 'domain'> = {}): void {
    deleteCookie(this, name, options);
  }
}

/**
 * The event of the code that runs now. The runtime sets it while it calls a
 * server function, middleware, an endpoint or a memo, and clears it as soon
 * as the call returns, which is at its first `await`. One request at a time
 * runs until an `await`, so it is never the event of another request.
 */
let current: RequestEvent | undefined;
/** The results of server function calls of the render that runs now, by function and arguments. */
let currentCalls: Map<string, unknown> | undefined;

// `batched` of `brumate/batch` reads at once while the server answers, also in a test that
// runs server code in a DOM. A symbol of the registry, so the browser code needs no import.
(globalThis as Record<symbol, unknown>)[Symbol.for('brumate.inRequest')] = (): boolean =>
  current !== undefined || currentCalls !== undefined;

// The call results of the render that runs now, one object for the render, under a symbol of the
// registry so every copy of the runtime agrees. A memo of a module shares a failed load with the
// render that read it, and loads again for another render.
const RENDER = Symbol.for('brumate.render');

/**
 * Runs a callback with an event, so `getEvent()` in its code before its first
 * `await` returns it. Returns what the callback returns, such as its promise.
 * `calls`, while a page renders, lets calls with the same arguments share a result.
 */
export function withEvent<T>(
  event: RequestEvent | undefined,
  callback: () => T,
  calls?: Map<string, unknown>,
): T {
  const outer = current;
  const outerCalls = currentCalls;
  const global = globalThis as Record<symbol, unknown>;
  const outerRender = global[RENDER];
  current = event;
  currentCalls = calls;
  global[RENDER] = calls;
  try {
    return callback();
  } finally {
    current = outer;
    currentCalls = outerCalls;
    global[RENDER] = outerRender;
  }
}

/** The event of the request being handled, or undefined, without throwing as `getEvent` does. */
export function currentEvent(): RequestEvent | undefined {
  return current;
}

/**
 * Returns the event of the request that the server handles: in a server
 * function, middleware or an endpoint, or while a component renders.
 *
 * Call it before the first `await` of the function, and keep it in a
 * variable. After an `await`, other requests may have run, so it throws.
 *
 * ```ts
 * async function save(todo: Todo) {
 *   'use server';
 *   const event = getEvent();
 *   await db.save(todo);
 *   event.setCookie('saved', todo.id);
 * }
 * ```
 */
export function getEvent(): RequestEvent {
  if (!current) {
    throw new Error(
      'getEvent() works in server functions, middleware and endpoints before their first await, and while a component renders. Call it at the start of the function, keep the event in a variable, and pass it to helpers',
    );
  }
  return current;
}

/**
 * Middleware that runs for every request of the app: pages, endpoints,
 * server function calls, form posts and the requests for `#defer` bodies.
 * It answers the request itself, or calls `next` for the answer and returns
 * it, changed or not. `event.kind` says what the request is for.
 */
export type EntryMiddleware = (
  event: RequestEvent,
  next: () => Promise<Response>,
) => Response | Promise<Response>;

/**
 * Types the middleware of the entry file, `src/middleware.ts`, which the
 * Vite plugin runs for every request:
 *
 * ```ts
 * export default defineMiddleware(async (event, next) => {
 *   event.locals.user = await readUser(event);
 *   return next();
 * });
 * ```
 */
export function defineMiddleware(middleware: EntryMiddleware): EntryMiddleware {
  return middleware;
}

/**
 * Runs the middleware of the entry, when there is one, around an answer.
 * `getEvent()` works in the middleware before its first `await`.
 */
export function runEntry(
  middleware: EntryMiddleware | undefined,
  event: RequestEvent,
  answer: () => Promise<Response>,
): Promise<Response> {
  if (!middleware) {
    return answer();
  }
  return Promise.resolve(withEvent(event, () => middleware(event, answer)));
}

/**
 * Wraps a server function, so its calls while a page renders share a result
 * when their arguments are the same. Calls from the browser, which are
 * requests of their own, always run, so a function that changes something
 * runs each time.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- Server functions take any arguments.
/** Marks the functions that `idempotent` made. A symbol of the registry. */
export const IDEMPOTENT: unique symbol = Symbol.for('brumate.idempotent') as never;

/** The IDs of the server functions that `idempotent` made, which `dedupe` records. */
export const idempotentIds: Set<string> = new Set();

/** The ID of each function that `idempotent` made, once the server registered it. */
export const idempotentId: WeakMap<object, string> = new WeakMap();

const CALL_HOOK = Symbol.for('brumate.callHook');

export function dedupe<F extends (...args: any[]) => unknown>(fn: F, id: string): F {
  // A form of a function that `idempotent` made gets a key when it renders.
  if (IDEMPOTENT in fn) {
    idempotentIds.add(id);
    idempotentId.set(fn, id);
  }
  const wrapper = ((...args: unknown[]) => {
    const cache = currentCalls;
    if (!cache) {
      // The dev server records the calls that a call made, with this hook.
      const hook = (globalThis as { [CALL_HOOK]?: (id: string, run: () => unknown) => unknown })[
        CALL_HOOK
      ];
      return hook ? hook(id, () => fn(...args)) : fn(...args);
    }
    let key: string;
    try {
      key = `${id} ${JSON.stringify(toJSON(args, { plugins: storePlugins, ...serialOptions() }))}`;
    } catch {
      // Arguments that cannot be compared, such as a promise.
      return fn(...args);
    }
    if (!cache.has(key)) {
      cache.set(key, traceValue(fn(...args), current?.traced('call', id) ?? noTrace));
    }
    return cache.get(key);
  }) as F;
  Object.defineProperty(wrapper, ORIGINAL, { value: fn });
  return wrapper;
}

/**
 * The function that `dedupe` wrapped, on its wrapper. A symbol of the
 * registry, so two copies of the runtime agree on it.
 */
const ORIGINAL = Symbol.for('brumate.original');

/**
 * The server function itself, for a wrapper that `dedupe` made. `refresh`
 * and `$action` compare server functions, and the registry holds them unwrapped.
 */
export function unwrap<T>(fn: T): T {
  return ((fn as Record<symbol, T | undefined> | null)?.[ORIGINAL] ?? fn) as T;
}

/**
 * An error whose message reaches the client. A server function call that
 * throws it rejects with the message, and the response has its status.
 * Other errors reach the client as a generic message, so server details stay
 * on the server.
 */
export class ServerError extends Error {
  readonly status: number;

  constructor(message: string, options: { status?: number } = {}) {
    super(message);
    this.name = 'ServerError';
    this.status = options.status ?? 400;
  }
}

/** Thrown by `redirect`. */
export class Redirect extends Error {
  readonly location: string;
  readonly status: number;

  constructor(location: string, status: number) {
    super(`Redirect to ${location}`);
    this.name = 'Redirect';
    this.location = location;
    this.status = status;
  }
}

/**
 * Stops a server function and sends the browser to another page. While a
 * page renders, the error reaches the caller of `render`, which can
 * answer with a redirect.
 */
export function redirect(location: string, status = 303): never {
  throw new Redirect(location, status);
}

export function isRedirect(error: unknown): error is Redirect {
  return error instanceof Redirect;
}

// A `ServerError` and a redirect are answers, so they do not make a span fail.
answerErrors.push(ServerError, Redirect);
