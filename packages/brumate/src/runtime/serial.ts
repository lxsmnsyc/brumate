// The seroval plugins of brumate's values. The server writes the page state
// with them as code, and server function calls as JSON, which both sides
// read with them. The core does not import this module: a state record
// is code that makes its values with `stateValues`, so seroval loads in the
// browser only with the first server function call.

import { Feature, createPlugin } from 'seroval/shared';
import * as v from 'seroval/validator';
import {
  AbortSignalPlugin,
  CustomEventPlugin,
  DOMExceptionPlugin,
  EventPlugin,
  FormDataPlugin,
  HeadersPlugin,
  ImageDataPlugin,
  ReadableStreamPlugin,
  RequestPlugin,
  ResponsePlugin,
  URLPlugin,
  URLSearchParamsPlugin,
} from 'seroval-plugins/web';
import type {
  Plugin,
  SerovalNode,
  StreamParsePluginContext,
  SyncParsePluginContext,
} from 'seroval/shared';
import { type Internal, isInternal, isRaw, rawHTML } from './html.ts';
import type { Raw } from './html.ts';
import { functionReferences, isBlob } from './calls.ts';
import { MODIFIERS } from './events.ts';
import { HAS_BRIDGES } from './features.ts';
import {
  CHILDREN_REF,
  ElementReference,
  PARTS,
  isBinding,
  isPropWrapper,
  isSlotReference,
  onSerialOptions,
  onValuePlugin,
  stateValues,
} from './shared.ts';
import type { ChildrenReference, MemoError, PropPromise, ScopeId } from './shared.ts';
import type { ValuePlugin } from './values.ts';
import { isBridged, isStore } from './store.ts';
import type { Bridged, Store } from './store.ts';
import type { Binding, SlotReference } from './shared.ts';
import type { ComponentValue } from './shared.ts';

type ReferenceNode = { a: SerovalNode; b: SerovalNode; c?: SerovalNode; d?: SerovalNode };

/** Serializes the parts of a node that are set, joined as call arguments. */
function serializeParts(
  parts: (SerovalNode | undefined)[],
  ctx: { serialize(node: SerovalNode): string },
): string {
  const written: string[] = [];
  for (const part of parts) {
    if (part !== undefined) {
      written.push(ctx.serialize(part));
    }
  }
  return written.join(',');
}

/**
 * Returns the parse functions of a plugin. `read` returns the values of the
 * node by key, and each mode parses them in that order, so the nodes match.
 */
function parsers<T, K extends string>(
  read: (value: T) => Record<K, unknown>,
): Plugin<T, Record<K, SerovalNode>>['parse'] {
  type N = Record<K, SerovalNode>;
  function parse(value: T, ctx: SyncParsePluginContext | StreamParsePluginContext): N {
    const node = read(value) as Record<string, unknown>;
    for (const key in node) {
      node[key] = ctx.parse(node[key]);
    }
    return node as N;
  }
  return {
    sync: parse,
    stream: parse,
    async: async (value, ctx) => {
      const node = read(value) as Record<string, unknown>;
      for (const key in node) {
        // oxlint-disable-next-line no-await-in-loop -- In order, as the other modes parse, so the IDs match.
        node[key] = await ctx.parse(node[key]);
      }
      return node as N;
    },
  };
}

/** A scope ID, which is a number or a string. */
const scopeId = v.union(v.string, v.number);

/** The index of a file in the form: a whole number from 0. */
function isIndex(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/** An array whose items are not checked: the plugin that reads them checks them. */
function isArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

/** The arguments of a handler: an array, or null when only modifiers follow. */
function isArgs(value: unknown): value is unknown[] | null {
  return value === null || Array.isArray(value);
}

// In the page state, each value is a call of `stateValues`, which the code of a record gets as `$b`.

// No plugin here matches a plain object, so each one sets skipPlainObjects and seroval
// does not run its test on object literals. Raw HTML is a class instance for this reason.
const ElementPlugin = createPlugin<ElementReference, ReferenceNode>({
  tag: 'brumate/element',
  skipPlainObjects: true,
  test: (value) => value instanceof ElementReference,
  parse: parsers((value) => ({ a: value.scope, b: value.anchor })),
  serialize: (node, ctx) => `$b.e(${ctx.serialize(node.a)},${ctx.serialize(node.b)})`,
  deserialize: (node, ctx) =>
    stateValues.e(ctx.deserialize<number>(node.a), ctx.deserialize<number>(node.b)),
  validate: { a: scopeId, b: v.number },
});

const SlotPlugin = createPlugin<SlotReference, ReferenceNode>({
  tag: 'brumate/slot',
  skipPlainObjects: true,
  test: (value) => isSlotReference(value),
  parse: parsers((value) => ({ a: value.scope, b: value.slot })),
  serialize: (node, ctx) => `$b.l(${ctx.serialize(node.a)},${ctx.serialize(node.b)})`,
  deserialize: (node, ctx) =>
    stateValues.l(ctx.deserialize<number>(node.a), ctx.deserialize<number>(node.b)),
  validate: { a: scopeId, b: v.number },
});

/** A binding that a rest prop holds: its value, and the scope and the slot it writes. */
const BindingPlugin = createPlugin<Binding, ReferenceNode>({
  tag: 'brumate/binding',
  skipPlainObjects: true,
  test: (value) => isBinding(value),
  parse: parsers((value) => {
    const node: Record<string, unknown> = { a: value.value, b: value.ref.scope, c: value.ref.slot };
    // The setter of `$bind(name, fn)`.
    if (value.set !== undefined) {
      node.d = value.set;
    }
    return node as Record<'a' | 'b' | 'c' | 'd', unknown>;
  }),
  serialize: (node, ctx) => `$b.b(${serializeParts([node.a, node.b, node.c, node.d], ctx)})`,
  deserialize: (node, ctx) =>
    stateValues.b(
      ctx.deserialize(node.a),
      ctx.deserialize<number>(node.b!),
      ctx.deserialize<number>(node.c!),
      node.d === undefined ? undefined : ctx.deserialize(node.d),
    ),
  validate: { b: scopeId, c: v.number },
});

const FunctionPlugin = createPlugin<object, ReferenceNode>({
  tag: 'brumate/function',
  skipPlainObjects: true,
  // An object is a call of a `#template`, which the browser makes again from its reference.
  test: (value) =>
    (typeof value === 'function' || typeof value === 'object') &&
    value !== null &&
    functionReferences.has(value),
  parse: parsers((value) => {
    const reference = functionReferences.get(value)!;
    // The arguments of a handler that `$handler` made go with it.
    const node: Record<string, unknown> = { a: reference.ref, b: reference.scope };
    // The modifiers of its wrappers, so a spread in markup that the browser renders writes them.
    const modifiers = (value as { [MODIFIERS]?: string[] })[MODIFIERS];
    if (reference.args !== undefined || modifiers) {
      node.c = reference.args ?? null;
    }
    if (modifiers) {
      node.d = modifiers;
    }
    return node as Record<'a' | 'b' | 'c' | 'd', unknown>;
  }),
  serialize: (node, ctx) => `$b.f(${serializeParts([node.a, node.b, node.c, node.d], ctx)})`,
  deserialize: (node, ctx) =>
    stateValues.f(
      ctx.deserialize<string>(node.a),
      ctx.deserialize<number>(node.b),
      node.c === undefined ? undefined : ctx.deserialize<unknown[] | null>(node.c),
      node.d === undefined ? undefined : ctx.deserialize<string[]>(node.d),
    ),
  validate: { a: v.string, b: scopeId, c: isArgs, d: v.array(v.string) },
});

/** A handler that merges the handlers of one event, as the parts that refer to client functions. */
const MergedPlugin = createPlugin<object, { a: SerovalNode }>({
  tag: 'brumate/merged',
  skipPlainObjects: true,
  test: (value) => typeof value === 'function' && PARTS in value,
  parse: parsers((value) => {
    const parts: object[] = [];
    for (const part of (value as { [PARTS]: object[] })[PARTS]) {
      if (functionReferences.has(part)) {
        parts.push(part);
      }
    }
    return { a: parts };
  }),
  serialize: (node, ctx) => `$b.m(${ctx.serialize(node.a)})`,
  deserialize: (node, ctx) => stateValues.m(ctx.deserialize(node.a)),
  validate: { a: isArray },
});

/**
 * A value of an attribute that brumate writes, which a live rest prop can hold. The ones that
 * reach the page state are the scoped style attribute and `b-v`. The error "holds a Internal"
 * no longer catches any other, so a new one needs a check of its own.
 */
const InternalPlugin = createPlugin<Internal, { a: SerovalNode }>({
  tag: 'brumate/internal',
  skipPlainObjects: true,
  test: (value) => isInternal(value),
  parse: parsers((value) => ({ a: value.value })),
  serialize: (node, ctx) => `$b.i(${ctx.serialize(node.a)})`,
  deserialize: (node, ctx) => stateValues.i(ctx.deserialize(node.a)),
});

/** Children of a component, as the export that renders them in the browser. */
const ChildrenPlugin = createPlugin<object, ReferenceNode>({
  tag: 'brumate/children',
  skipPlainObjects: true,
  // Children with no export of their own hold the key with no reference, and send their HTML.
  test: (value) =>
    typeof value === 'object' &&
    value !== null &&
    (value as { [CHILDREN_REF]?: unknown })[CHILDREN_REF] !== undefined,
  parse: parsers((value) => {
    const reference = (value as { [CHILDREN_REF]: ChildrenReference })[CHILDREN_REF];
    const node: Record<string, unknown> = { a: reference.ref, b: reference.scope };
    // The scope and the anchor of the insert where the server rendered them.
    if (reference.at !== undefined) {
      node.c = reference.at;
      node.d = reference.anchor;
    }
    return node as Record<'a' | 'b' | 'c' | 'd', unknown>;
  }),
  serialize: (node, ctx) => `$b.n(${serializeParts([node.a, node.b, node.c, node.d], ctx)})`,
  deserialize: (node, ctx) =>
    stateValues.n(
      ctx.deserialize<string>(node.a),
      ctx.deserialize<ScopeId>(node.b!),
      node.c === undefined ? undefined : ctx.deserialize<ScopeId>(node.c),
      node.d === undefined ? undefined : ctx.deserialize<number>(node.d),
    ),
  validate: { a: v.string, b: scopeId, c: scopeId, d: v.number },
});

/**
 * A memo that failed on the server. The page state holds its error, so a read in the browser
 * throws it, as a memo that failed there. The server writes the error that is safe to send. See
 * `stateValue`.
 */
const MemoErrorPlugin = createPlugin<MemoError, { e: SerovalNode }>({
  tag: 'brumate/memo-error',
  skipPlainObjects: true,
  // The server marks the errors it holds, so the copies of the runtime agree on them.
  test: (value) =>
    typeof value === 'object' && value !== null && Symbol.for('brumate.held') in value,
  parse: parsers((value) => ({ e: value.error })),
  serialize: (node, ctx) => `$b.x(${ctx.serialize(node.e)})`,
  deserialize: (node, ctx) => stateValues.x(ctx.deserialize(node.e)),
});

/** A promise prop in the page state. See `PropPromise`. */
const PropPromisePlugin = createPlugin<PropPromise, { p: SerovalNode }>({
  tag: 'brumate/prop-promise',
  skipPlainObjects: true,
  test: isPropWrapper,
  parse: parsers((value) => ({ p: value.promise })),
  serialize: (node, ctx) => `$b.q(${ctx.serialize(node.p)})`,
  deserialize: (node, ctx) => stateValues.q(ctx.deserialize(node.p)),
});

/**
 * The raw HTML that a page printed between markers: the token of each value, the tokens that its
 * state record wrote, and in development the component of each token, for the error of the
 * browser when it cannot read one.
 */
export interface Printed {
  tokens: WeakMap<object, string>;
  /** The value of each token, so a token can be left out again. */
  values: Map<string, object>;
  used: Set<string>;
  names?: Map<string, string>;
}

/** The raw HTML that the page being serialized printed. Set only around its state record. */
let printed: Printed | undefined;

/** Sets the raw HTML that the page printed with markers, for the state records that follow. */
export function setPrinted(value: Printed | undefined): void {
  printed = value;
}

/** HTML, such as the `children` of a component, so the client can insert it again. */
const RawPlugin = createPlugin<Raw, { h: SerovalNode; t?: SerovalNode; n?: SerovalNode }>({
  tag: 'brumate/raw',
  skipPlainObjects: true,
  test: isRaw,
  // HTML that the page printed is read back from the page, by its token. See `setPrinted`.
  parse: parsers((value): Record<'h' | 't' | 'n', unknown> => {
    const token = printed?.tokens.get(value);
    if (token === undefined) {
      return { h: rawHTML(value) } as Record<'h' | 't' | 'n', unknown>;
    }
    printed!.used.add(token);
    const name = printed!.names?.get(token);
    return (name === undefined ? { t: token } : { t: token, n: name }) as Record<
      'h' | 't' | 'n',
      unknown
    >;
  }),
  serialize: (node, ctx) =>
    node.t === undefined
      ? `$b.r(${ctx.serialize(node.h)})`
      : `$b.d(${ctx.serialize(node.t)}${node.n === undefined ? '' : `,${ctx.serialize(node.n)}`})`,
  // Data from the browser holds the HTML: only the page reads a token back.
  deserialize: (node, ctx) => stateValues.r(ctx.deserialize<string>(node.h)),
  validate: { h: v.string },
});

/** A component in the page state, such as the value of a dynamic tag. See `stateValues.c`. */
const ComponentPlugin = createPlugin<ComponentValue, { c: SerovalNode }>({
  tag: 'brumate/component',
  skipPlainObjects: true,
  test: (value) =>
    typeof value === 'function' && typeof (value as Partial<ComponentValue>).brumateId === 'string',
  parse: parsers((value) => ({ c: value.brumateId })),
  serialize: (node, ctx) => `$b.c(${ctx.serialize(node.c)})`,
  deserialize: (node, ctx) => stateValues.c(ctx.deserialize<string>(node.c)),
  validate: { c: v.string },
});

/**
 * A store of `brumate/store`: only its value crosses, and where `$toStore` made it, so the
 * browser makes a new store that the provider writes. Readers subscribe as their scopes resume.
 */
const StorePlugin = createPlugin<Store<unknown>, ReferenceNode>({
  tag: 'brumate/store',
  skipPlainObjects: true,
  test: isStore,
  parse: parsers((value) => {
    const node: Record<string, unknown> = { a: value.v };
    if (value.o) {
      node.b = value.o[0];
      node.c = value.o[1];
      if (value.o[2] !== undefined) {
        node.d = value.o[2];
      }
    }
    return node as Record<'a' | 'b' | 'c' | 'd', unknown>;
  }),
  serialize: (node, ctx) => `$b.s(${serializeParts([node.a, node.b, node.c, node.d], ctx)})`,
  deserialize: (node, ctx) =>
    stateValues.s(
      ctx.deserialize(node.a),
      node.b === undefined ? undefined : ctx.deserialize<ScopeId>(node.b),
      node.c === undefined ? undefined : ctx.deserialize<number>(node.c),
      node.d === undefined ? undefined : ctx.deserialize<number>(node.d),
    ),
  validate: { b: scopeId, c: v.number, d: v.number },
});

/**
 * The index of a file or a blob, and what a part of multipart form data does
 * not keep: the type (an empty one arrives as `application/octet-stream`),
 * whether the value was a blob or a file (every part arrives as a file), and
 * the name (some characters are escaped) and `lastModified` of a file. Calls
 * from pages before these fields send only the index.
 */
type UploadNode = { i: SerovalNode; t?: SerovalNode; n?: SerovalNode; l?: SerovalNode };

function isFile(value: Blob): value is File {
  const file = value as Partial<File>;
  return typeof file.name === 'string' && typeof file.lastModified === 'number';
}

/**
 * Files and blobs, which go only in the arguments of a call, as parts of
 * multipart form data named `file<index>`. The node holds the index. The
 * call passes `sent`, which gets each blob, and the server passes the form
 * that it `received`, whose files the indexes read. Without them, as in the
 * page state and in the answer of a call, a blob throws.
 */
export function uploadPlugin(sent?: Blob[], received?: FormData): Plugin<Blob, UploadNode> {
  return createPlugin<Blob, UploadNode>({
    tag: 'brumate/upload',
    skipPlainObjects: true,
    test: isBlob,
    // Only the fields that are set go in the node, so `K` names just the index.
    parse: parsers<Blob, 'i'>((value) => {
      if (!sent) {
        throw new Error('A file or a blob can only be sent in the arguments of a server function');
      }
      const index = sent.push(value) - 1;
      if (isFile(value)) {
        return { i: index, t: value.type, n: value.name, l: value.lastModified };
      }
      return { i: index, t: value.type };
    }) as Plugin<Blob, UploadNode>['parse'],
    serialize: () => {
      throw new Error('A file or a blob can only be sent in the arguments of a server function');
    },
    deserialize: (node, ctx) => {
      const file = received?.get(`file${ctx.deserialize<number>(node.i)}`);
      if (!(file instanceof Blob)) {
        throw new TypeError('A file of the call is missing');
      }
      // A page before the metadata fields sends only the index.
      if (node.t === undefined) {
        return file;
      }
      const type = ctx.deserialize<string>(node.t);
      // The new blob or file refers to the bytes of the part instead of copying them.
      if (node.n === undefined) {
        return new Blob([file], { type });
      }
      const name = ctx.deserialize<string>(node.n);
      const lastModified = node.l === undefined ? undefined : ctx.deserialize<number>(node.l);
      return new File([file], name, { type, lastModified });
    },
    validate: { i: isIndex, t: v.string, n: v.string, l: v.number },
  });
}

/**
 * The plugin of `AbortSignal` from seroval-plugins, which sends whether the
 * signal aborted and its reason. The one of seroval-plugins waits for a live
 * signal to abort, so a call with one would not be sent, and a page or an
 * answer with one would not end.
 */
const SignalPlugin: typeof AbortSignalPlugin = {
  ...AbortSignalPlugin,
  parse: {
    sync: AbortSignalPlugin.parse.sync,
    stream: AbortSignalPlugin.parse.sync,
    async: async (value, ctx) => (value.aborted ? { reason: await ctx.parse(value.reason) } : {}),
  },
};

/**
 * The plugin of `Request` from seroval-plugins, whose body streams in the
 * stream mode. A request with a stream body needs `duplex: 'half'`, or its
 * constructor throws, so the plugin adds it.
 */
const BodyRequestPlugin: typeof RequestPlugin = {
  ...RequestPlugin,
  serialize: (node, ctx) =>
    `new Request(${ctx.serialize(node.url)},Object.assign(${ctx.serialize(node.options)},{duplex:"half"}))`,
  deserialize: (node, ctx) =>
    new Request(
      ctx.deserialize(node.url) as string,
      {
        ...(ctx.deserialize(node.options) as RequestInit),
        duplex: 'half',
      } as RequestInit,
    ),
};

/**
 * The error of a store of `bridge()` whose data the page state cannot send. It holds the store as
 * `value`, so the server finds the context or the prop that sends it.
 */
export class BridgeDataError extends Error {
  value: Bridged<unknown, unknown>;

  constructor(value: Bridged<unknown, unknown>, cause: unknown) {
    super(`get of the bridge "${value.id}" gives data that cannot be sent`, { cause });
    this.value = value;
  }
}

/** Reads the data of a bridged store for the page state. */
function bridgeData(value: Bridged<unknown, unknown>): unknown {
  if (value.id === undefined) {
    throw new BridgeDataError(
      value,
      new Error(
        'The bridge has no name. Keep bridge() in a module-level export of a script file, as "export const name = bridge({ … })", so the compiler names it',
      ),
    );
  }
  return value.get();
}

/** The node of a bridged store: its data and its name. An error of the data names the store. */
function bridgeNode(
  value: Bridged<unknown, unknown>,
  parse: (data: unknown) => SerovalNode,
): ReferenceNode {
  try {
    return { a: parse(bridgeData(value)), b: parse(value.id), c: parse(value.set ? 1 : 0) };
  } catch (error) {
    throw error instanceof BridgeDataError ? error : new BridgeDataError(value, error);
  }
}

/**
 * A store of `bridge()`: only the data that `get` reads crosses, and the name of the bridge, so
 * the browser makes the library's store again from the data at the first subscriber.
 */
function makeBridgePlugin(): Plugin<Bridged<unknown, unknown>, ReferenceNode> {
  return createPlugin<Bridged<unknown, unknown>, ReferenceNode>({
    tag: 'brumate/bridge',
    skipPlainObjects: true,
    test: isBridged,
    parse: {
      sync: (value, ctx) => bridgeNode(value, (data) => ctx.parse(data)),
      stream: (value, ctx) => bridgeNode(value, (data) => ctx.parse(data)),
      async: async (value, ctx) => {
        try {
          const data = bridgeData(value);
          return {
            a: await ctx.parse(data),
            b: await ctx.parse(value.id),
            c: await ctx.parse(value.set ? 1 : 0),
          };
        } catch (error) {
          throw error instanceof BridgeDataError ? error : new BridgeDataError(value, error);
        }
      },
    },
    serialize: (node, ctx) =>
      `$b.g(${ctx.serialize(node.a)},${ctx.serialize(node.b)},${ctx.serialize(node.c!)})`,
    deserialize: (node, ctx) =>
      stateValues.g(
        ctx.deserialize(node.a),
        ctx.deserialize<string>(node.b),
        ctx.deserialize<number>(node.c!),
      ),
  });
}

/** The classes that an error keeps, by name. */
const ERROR_CLASSES: Record<string, ErrorConstructor> = {
  Error,
  EvalError,
  RangeError,
  ReferenceError,
  SyntaxError,
  TypeError,
  URIError,
};

/**
 * The mark of an error that goes whole. A symbol of the registry, so the copies of the runtime
 * agree on it, as for `brumate.held`.
 */
const WHOLE = Symbol.for('brumate.whole');

/**
 * Marks an error, and the errors it holds as `cause` or in `errors`, to go whole to the browser,
 * as seroval writes it: the own fields, the `cause` and the `errors` of an `AggregateError`. Only
 * the errors of development that the dev tools show use it: a held memo error, the error of a
 * `#catch` and the reason of a promise prop.
 */
export function sendWholeError(error: Error): void {
  const pending: unknown[] = [error];
  while (pending.length > 0) {
    const next = pending.pop();
    if (next instanceof Error && !(WHOLE in next)) {
      try {
        Object.defineProperty(next, WHOLE, { value: true });
      } catch {
        // A frozen error stays as it is, so the browser gets the class, name and message.
        continue;
      }
      pending.push(next.cause);
      const errors = (next as Partial<AggregateError>).errors;
      if (Array.isArray(errors)) {
        pending.push(...errors);
      }
    }
  }
}

/**
 * An error: its class, its name and its message only. seroval would also write the own fields,
 * the `cause` and the `errors` of an `AggregateError`, which can hold a connection string or a
 * token, and the page and every answer go to the browser. A subclass keeps the class that it
 * extends, and its name when that differs. An `AggregateError` is an `Error` named so.
 */
const ErrorPlugin = createPlugin<Error, { m: SerovalNode; c?: SerovalNode; n?: SerovalNode }>({
  tag: 'brumate/error',
  skipPlainObjects: true,
  test: (value) => value instanceof Error && !(WHOLE in value),
  parse: parsers((value) => {
    const node: Record<string, unknown> = { m: String(value.message) };
    // The class is left out for an `Error`, the most common one.
    let kept = 'Error';
    for (const name in ERROR_CLASSES) {
      if (name !== 'Error' && value instanceof ERROR_CLASSES[name]!) {
        kept = name;
        node.c = name;
        break;
      }
    }
    const name = String(value.name);
    if (name !== kept) {
      node.n = name;
    }
    return node as Record<'m' | 'c' | 'n', unknown>;
  }),
  // `c` is always a name from `ERROR_CLASSES`, which the parse above sets.
  serialize: (node, ctx) => {
    const error = `new ${node.c === undefined ? 'Error' : `globalThis[${ctx.serialize(node.c)}]`}(${ctx.serialize(node.m)})`;
    return node.n === undefined ? error : `Object.assign(${error},{name:${ctx.serialize(node.n)}})`;
  },
  deserialize: (node, ctx) => {
    const kept = node.c === undefined ? 'Error' : ctx.deserialize<string>(node.c);
    const error = new (Object.hasOwn(ERROR_CLASSES, kept) ? ERROR_CLASSES[kept]! : Error)(
      ctx.deserialize<string>(node.m),
    );
    if (node.n !== undefined) {
      error.name = ctx.deserialize<string>(node.n);
    }
    return error;
  },
  validate: { m: v.string, c: v.string, n: v.string },
});

/** The plugins after the plugin of uploads, which a call makes for its files. */
// oxlint-disable-next-line typescript/no-explicit-any -- Plugin is invariant, so any is needed to hold every plugin.
const valuePlugins: Plugin<any, any>[] = [
  ElementPlugin,
  SlotPlugin,
  BindingPlugin,
  FunctionPlugin,
  MergedPlugin,
  InternalPlugin,
  MemoErrorPlugin,
  PropPromisePlugin,
  ChildrenPlugin,
  RawPlugin,
  ComponentPlugin,
  StorePlugin,
  ...(HAS_BRIDGES ? [makeBridgePlugin()] : []),
  // The web values of seroval-plugins. Requests and responses need the async or stream modes,
  // so a page state or a call result that holds one streams. The plugin of uploads takes files
  // and blobs, so those of seroval-plugins, which would put their bytes in the JSON, are left out.
  SignalPlugin,
  CustomEventPlugin,
  DOMExceptionPlugin,
  EventPlugin,
  FormDataPlugin,
  HeadersPlugin,
  ImageDataPlugin,
  ReadableStreamPlugin,
  BodyRequestPlugin,
  ResponsePlugin,
  URLPlugin,
  URLSearchParamsPlugin,
  // After the plugin of `DOMException`, which is an `Error` in some runtimes.
  ErrorPlugin,
];

/**
 * The plugins of a call with files: `sent` gets the files that the call
 * sends, and `received` is the form that the server got them in.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- Plugin is invariant, so any is needed to hold every plugin.
export function callPlugins(sent?: Blob[], received?: FormData): Plugin<any, any>[] {
  return [uploadPlugin(sent, received), ...valuePlugins];
}

/** The plugins of the page state, of answers and of calls without files. */
// oxlint-disable-next-line typescript/no-explicit-any -- Plugin is invariant, so any is needed to hold every plugin.
export const plugins: Plugin<any, any>[] = callPlugins();

/**
 * Stops a sync mode at a value that only streams: an async iterable, such
 * as a `ReadableStream`. seroval writes one in a sync mode as a stream that
 * never gets its values, without an error.
 */
const StreamGuardPlugin = createPlugin<object, Record<string, never>>({
  tag: 'brumate/stream-guard',
  test: (value) =>
    (typeof ReadableStream !== 'undefined' && value instanceof ReadableStream) ||
    (typeof value === 'object' && value !== null && Symbol.asyncIterator in value),
  parse: {
    sync: () => {
      throw new Error('A stream needs the async or stream mode');
    },
  },
  serialize: () => '',
  deserialize: () => ({}),
});

/**
 * The plugins for the sync modes, which must throw for a value that only
 * streams, so the page state streams instead, and a call with a stream in
 * its arguments is not shared with another. The guard comes first, so it
 * takes a `ReadableStream` before the plugin of `ReadableStream`, which the
 * plugins of `Request` and `Response` bring in.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- Plugin is invariant, so any is needed to hold every plugin.
export const syncPlugins: Plugin<any, any>[] = [StreamGuardPlugin, ...plugins];

/**
 * The plugins for values that stay on the server: cached results, replays of idempotent posts
 * and the keys of shared calls. They keep an error whole, since only what goes to the browser
 * loses the `cause` and the fields, and a replay goes through the plugins of the answer again.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- Plugin is invariant, so any is needed to hold every plugin.
export const storePlugins: Plugin<any, any>[] = syncPlugins.filter(
  (plugin) => plugin !== ErrorPlugin,
);

/**
 * The seroval plugin of a plugin of the app. The page state writes its value
 * as `$b.u(tag, data)`, so the record does not need the class in scope.
 */
function appPlugin(plugin: ValuePlugin): Plugin<unknown, { d: SerovalNode }> {
  return createPlugin<unknown, { d: SerovalNode }>({
    tag: `app:${plugin.tag}`,
    test: plugin.test,
    parse: parsers((value) => ({ d: plugin.toData(value) })),
    serialize: (node, ctx) => `$b.u(${JSON.stringify(plugin.tag)},${ctx.serialize(node.d)})`,
    deserialize: (node, ctx) => plugin.fromData(ctx.deserialize(node.d)),
  });
}

// The plugins of the app come before brumate's, in each list, as the entry adds them. The
// plugin of uploads stays first in a call, and the guard of streams first in the sync modes.
onValuePlugin((plugin) => {
  const added = appPlugin(plugin);
  valuePlugins.unshift(added);
  plugins.splice(1, 0, added);
  syncPlugins.splice(2, 0, added);
  storePlugins.splice(2, 0, added);
});

/**
 * Features that are off in both directions:
 *
 * - Errors keep their name and message only. A stack trace would show the
 *   server's files and code to the browser.
 * - Regular expressions are not sent. A pattern from a client could take
 *   the server a long time to match, and reading one is refused as well.
 */
const BRUMATE_DISABLED = Feature.ErrorPrototypeStack | Feature.RegExp;

export let disabledFeatures: number = BRUMATE_DISABLED;
let depthLimit: number | undefined;

/** The options of every call of seroval: the features that are off, and the depth limit of the entry. */
export function serialOptions(): { disabledFeatures: number; depthLimit?: number } {
  return depthLimit === undefined ? { disabledFeatures } : { disabledFeatures, depthLimit };
}

onSerialOptions((options) => {
  disabledFeatures = options.disabledFeatures ?? BRUMATE_DISABLED;
  depthLimit = options.depthLimit;
  // oxlint-disable-next-line no-bitwise -- The features are flags.
  const enabled = BRUMATE_DISABLED & ~disabledFeatures;
  if (enabled !== 0) {
    console.warn(
      `The serial entry turns on ${enabled & Feature.RegExp ? 'RegExp' : 'ErrorPrototypeStack'}, which brumate turns off: ${enabled & Feature.RegExp ? 'a pattern from a client can take the server a long time to match' : 'a stack shows the files and code of the server to the browser'}.`,
    );
  }
});
