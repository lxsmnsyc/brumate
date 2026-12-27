/* oxlint-disable typescript/no-wrapper-object-types, unicorn/no-instanceof-builtins -- Boxed values are values of the format. */
import * as fc from 'fast-check';

// Generated values for the page state, and the oracle that compares two values. The oracle comes
// from docs/website/docs/reference-serialization.md: what is sent is the same value after the
// round trip, `-0` and `NaN` included, and shared and cyclic references stay shared and cyclic.

/** Strings that break a script, a comment, a CDATA section or a JavaScript string literal. */
const hostileFragments = [
  '<',
  '>',
  '</script>',
  '</SCRIPT>',
  '<script>',
  '<!--',
  '-->',
  '<!',
  ']]>',
  '<![CDATA[',
  '\\',
  '\\u003c',
  '\\x3C',
  '"',
  "'",
  '`',
  '${x}',
  '\n',
  '\r\n',
  ' ',
  ' ',
  '\0',
  '\ud800',
  '\udc00',
  '\ud83d',
  '😀',
  '</',
  '<\\/script>',
  'a',
  ' ',
];

/** A string made of fragments that are hard to write in a script, and of random text. */
export function arbitraryHostileString(): fc.Arbitrary<string> {
  return fc
    .array(fc.oneof(fc.constantFrom(...hostileFragments), fc.string({ unit: 'binary' })), {
      maxLength: 6,
    })
    .map((parts) => parts.join(''));
}

/** A key of an object, including the names that an object already has. */
function arbitraryKey(): fc.Arbitrary<string> {
  return fc.oneof(
    { weight: 3, arbitrary: fc.constantFrom('a', 'b', 'c', 'd', 'e') },
    { weight: 1, arbitrary: fc.constantFrom('__proto__', 'constructor', 'toString', 'prototype') },
    { weight: 1, arbitrary: fc.constantFrom('0', '1', '2', '10') },
    { weight: 1, arbitrary: arbitraryHostileString() },
  );
}

/** A number, with `-0`, `NaN` and the infinities. */
function arbitraryNumber(): fc.Arbitrary<number> {
  return fc.oneof(
    fc.double({ noDefaultInfinity: false, noNaN: false }),
    fc.constantFrom(-0, 0, NaN, Infinity, -Infinity, Number.MAX_VALUE, Number.MIN_VALUE),
    fc.integer(),
  );
}

/** A value with no children. The same value may be at many places of the graph. */
function arbitraryLeaf(binary: boolean): fc.Arbitrary<unknown> {
  const url = fc
    .oneof(
      fc.webUrl(),
      arbitraryHostileString().map((text) => `https://example.com/?q=${text}`),
    )
    .map((href) => new URL(href));
  const search = fc
    .array(fc.tuple(arbitraryHostileString(), arbitraryHostileString()), { maxLength: 3 })
    .map((pairs) => new URLSearchParams(pairs));
  const error = fc
    .tuple(
      fc.constantFrom(
        Error,
        TypeError,
        RangeError,
        SyntaxError,
        EvalError,
        ReferenceError,
        URIError,
      ),
      arbitraryHostileString(),
      fc.option(arbitraryHostileString(), { nil: undefined }),
    )
    // A subclass of the app sets its own name, so a name that is not the one of the class is made.
    .map(([Class, message, name]) => {
      const made = new Class(message);
      if (name !== undefined) {
        made.name = name;
      }
      return made;
    });
  const aggregate = fc
    .tuple(arbitraryHostileString(), fc.array(arbitraryHostileString(), { maxLength: 2 }))
    .map(
      ([message, errors]) =>
        new AggregateError(
          errors.map((text) => new Error(text)),
          message,
        ),
    );
  const boxed = fc.oneof(
    arbitraryNumber().map((value) => Object(value) as Number),
    arbitraryHostileString().map((value) => Object(value) as String),
    fc.boolean().map((value) => Object(value) as Boolean),
    fc.bigInt({ min: -(2n ** 70n), max: 2n ** 70n }).map((value) => Object(value) as BigInt),
  );
  const headers = fc
    .array(fc.tuple(fc.constantFrom('a', 'b', 'x-c', 'set-cookie'), headerValue()), {
      maxLength: 3,
    })
    .map((pairs) => {
      const made = new Headers();
      for (const [name, value] of pairs) {
        made.append(name, value);
      }
      return made;
    });
  const form = fc
    .array(fc.tuple(arbitraryHostileString(), arbitraryHostileString()), { maxLength: 3 })
    .map((pairs) => {
      const made = new FormData();
      for (const [name, value] of pairs) {
        made.append(name, value);
      }
      return made;
    });
  const event = fc
    .record({
      type: arbitraryHostileString(),
      bubbles: fc.boolean(),
      cancelable: fc.boolean(),
      composed: fc.boolean(),
    })
    .map(({ type, ...init }) => new Event(type, init));
  const custom = fc
    .record({
      type: arbitraryHostileString(),
      detail: fc.oneof(arbitraryHostileString(), arbitraryNumber(), fc.constant(null)),
      bubbles: fc.boolean(),
    })
    .map(({ type, ...init }) => new CustomEvent(type, init));
  const exception = fc
    .tuple(
      arbitraryHostileString(),
      fc.constantFrom('AbortError', 'NotFoundError', 'DataCloneError', 'Custom'),
    )
    .map(([message, name]) => new DOMException(message, name));
  const signal = fc.oneof(
    fc.constant(undefined).map(() => new AbortController().signal),
    arbitraryHostileString().map((reason) => AbortSignal.abort(reason)),
  );
  const image = fc
    .tuple(fc.integer({ min: 1, max: 3 }), fc.integer({ min: 1, max: 3 }))
    .chain(([width, height]) =>
      fc
        .uint8Array({ minLength: width * height * 4, maxLength: width * height * 4 })
        .map((data) => new ImageData(new Uint8ClampedArray(data), width, height)),
    );
  const bytes = fc.uint8Array({ maxLength: 8 });
  const views = fc.oneof(
    fc.array(arbitraryNumber(), { maxLength: 4 }).map((list) => new Float64Array(list)),
    fc.array(arbitraryNumber(), { maxLength: 4 }).map((list) => new Float32Array(list)),
    fc.bigInt64Array({ maxLength: 3 }),
    fc.bigUint64Array({ maxLength: 3 }),
    fc.int8Array({ maxLength: 4 }),
    fc.int16Array({ maxLength: 4 }),
    fc.int32Array({ maxLength: 4 }),
    fc.uint16Array({ maxLength: 4 }),
    fc.uint32Array({ maxLength: 4 }),
    fc.uint8ClampedArray({ maxLength: 4 }),
    bytes,
    bytes.map((array) => array.buffer.slice(0) as ArrayBuffer),
    bytes.chain((array) =>
      fc
        .tuple(fc.nat(array.length), fc.nat(array.length))
        .map(
          ([from, length]) =>
            new DataView(array.buffer, from, Math.min(length, array.length - from)),
        ),
    ),
  );
  // An array of an ArrayBuffer and views onto it, at places of their own, so the views share it.
  const shared = fc
    .record({
      bytes: fc.uint8Array({ minLength: 16, maxLength: 16 }),
      floats: arbitraryNumber(),
      at: fc.nat(3),
      length: fc.integer({ min: 0, max: 4 }),
    })
    .map(({ bytes: content, floats, at, length }) => {
      const buffer = content.buffer.slice(0) as ArrayBuffer;
      const doubles = new Float64Array(buffer, 8, 1);
      doubles[0] = floats;
      return [
        buffer,
        doubles,
        new Uint8Array(buffer, at, length),
        new DataView(buffer, at, length),
        new Int16Array(buffer, 2 * (at % 2), 2),
      ];
    });
  const binaryLeaves = binary
    ? [
        { weight: 3, arbitrary: views },
        { weight: 1, arbitrary: shared },
        { weight: 1, arbitrary: image },
        { weight: 1, arbitrary: form },
      ]
    : [];
  return fc.oneof(
    { weight: 4, arbitrary: arbitraryNumber() },
    { weight: 2, arbitrary: fc.bigInt({ min: -(2n ** 70n), max: 2n ** 70n }) },
    { weight: 4, arbitrary: arbitraryHostileString() },
    { weight: 1, arbitrary: fc.boolean() },
    { weight: 1, arbitrary: fc.constant(null) },
    { weight: 1, arbitrary: fc.constant(undefined) },
    { weight: 2, arbitrary: fc.date({ noInvalidDate: false }) },
    {
      weight: 1,
      arbitrary: fc.constantFrom(new Date(-8.64e15), new Date(8.64e15), new Date(Number.NaN)),
    },
    { weight: 1, arbitrary: url },
    { weight: 1, arbitrary: search },
    { weight: 2, arbitrary: error },
    { weight: 1, arbitrary: aggregate },
    { weight: 1, arbitrary: boxed },
    { weight: 1, arbitrary: headers },
    { weight: 1, arbitrary: event },
    { weight: 1, arbitrary: custom },
    { weight: 1, arbitrary: exception },
    { weight: 1, arbitrary: signal },
    ...binaryLeaves,
  );
}

/** A header value: a visible string, since a header cannot hold a line break. */
function headerValue(): fc.Arbitrary<string> {
  return fc
    .array(fc.constantFrom('<', '</script>', '<!--', 'a', 'b', '"', "'", '\\', '&', '-'), {
      maxLength: 4,
    })
    .map((parts) => parts.join(''));
}

/** An item of a container: a leaf, a reference to a node of the graph, or a hole. */
export type Slot = { leaf: unknown } | { ref: number } | { hole: true };

/** A container of the graph. Its items refer to other nodes by number, so they can share and cycle. */
export type NodeSpec =
  | { kind: 'array'; length: number; items: Slot[] }
  | { kind: 'object'; nullProto: boolean; entries: [string, Slot][] }
  | { kind: 'map'; entries: [Slot, Slot][] }
  | { kind: 'set'; items: Slot[] };

/** A graph of values: containers that refer to each other, and the nodes that the state holds. */
export interface GraphSpec {
  nodes: NodeSpec[];
  /** The values of the slots of the state: a leaf, or a node of the graph. */
  roots: Slot[];
}

function arbitrarySlot(count: number, holes: boolean, binary: boolean): fc.Arbitrary<Slot> {
  const options: fc.Arbitrary<Slot>[] = [
    arbitraryLeaf(binary).map((leaf): Slot => ({ leaf })),
    fc.nat(count - 1).map((ref): Slot => ({ ref })),
  ];
  if (holes) {
    options.push(fc.constant<Slot>({ hole: true }));
  }
  return fc.oneof(
    { weight: 3, arbitrary: options[0]! },
    { weight: 2, arbitrary: options[1]! },
    ...options.slice(2).map((arbitrary) => ({ weight: 1, arbitrary })),
  );
}

function arbitraryNode(count: number, binary: boolean): fc.Arbitrary<NodeSpec> {
  const slot = arbitrarySlot(count, false, binary);
  return fc.oneof(
    fc
      .array(arbitrarySlot(count, true, binary), { maxLength: 5 })
      .chain((items) =>
        fc
          .nat(3)
          .map((extra): NodeSpec => ({ kind: 'array', length: items.length + extra, items })),
      ),
    fc
      .record({
        nullProto: fc.boolean(),
        entries: fc.uniqueArray(fc.tuple(arbitraryKey(), slot), {
          selector: ([key]) => key,
          maxLength: 4,
        }),
      })
      .map((node): NodeSpec => ({
        kind: 'object',
        nullProto: node.nullProto,
        entries: node.entries,
      })),
    fc
      .array(fc.tuple(slot, slot), { maxLength: 3 })
      .map((entries): NodeSpec => ({ kind: 'map', entries })),
    fc.array(slot, { maxLength: 4 }).map((items): NodeSpec => ({ kind: 'set', items })),
  );
}

export interface GraphOptions {
  /** Values whose code holds a `<` of its own: typed arrays, buffers, images and form data. Default true. */
  binary?: boolean;
  /** Graphs where a `Map` or a `Set` can reach itself. Default false. See `reachesItself`. */
  keyedCycles?: boolean;
}

/** The nodes that a slot refers to. */
function referencesOf(node: NodeSpec): number[] {
  const slots: Slot[] = [];
  if (node.kind === 'array' || node.kind === 'set') {
    slots.push(...node.items);
  } else if (node.kind === 'object') {
    slots.push(...node.entries.map(([, slot]) => slot));
  } else {
    for (const [key, value] of node.entries) {
      slots.push(key, value);
    }
  }
  const refs: number[] = [];
  for (const slot of slots) {
    if ('ref' in slot) {
      refs.push(slot.ref);
    }
  }
  return refs;
}

/** True when a `Map` or a `Set` of the graph holds, at any depth, itself. */
export function reachesItself(spec: GraphSpec): boolean {
  for (const [start, node] of spec.nodes.entries()) {
    if (node.kind !== 'map' && node.kind !== 'set') {
      continue;
    }
    const seen = new Set<number>();
    const todo = [...referencesOf(node)];
    for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
      if (next === start) {
        return true;
      }
      if (!seen.has(next)) {
        seen.add(next);
        todo.push(...referencesOf(spec.nodes[next]!));
      }
    }
  }
  return false;
}

/** A graph of one to six nodes and one to four roots, with shared references and cycles. */
export function arbitraryGraph(options: GraphOptions = {}): fc.Arbitrary<GraphSpec> {
  const binary = options.binary ?? true;
  const graph = fc.integer({ min: 1, max: 6 }).chain((count) =>
    fc.record({
      nodes: fc.array(arbitraryNode(count, binary), { minLength: count, maxLength: count }),
      roots: fc.array(arbitrarySlot(count, false, binary), { minLength: 1, maxLength: 4 }),
    }),
  );
  return options.keyedCycles ? graph : graph.filter((spec) => !reachesItself(spec));
}

/** Builds the values of a graph. Nodes come first, empty, so an item can refer to any of them. */
export function buildGraph(spec: GraphSpec): unknown[] {
  const made: object[] = [];
  for (const node of spec.nodes) {
    if (node.kind === 'array') {
      const array: unknown[] = [];
      array.length = node.length;
      made.push(array);
    } else if (node.kind === 'object') {
      made.push(node.nullProto ? Object.create(null) : {});
    } else if (node.kind === 'map') {
      made.push(new Map());
    } else {
      made.push(new Set());
    }
  }
  function read(slot: Slot): unknown {
    return 'leaf' in slot ? slot.leaf : made[(slot as { ref: number }).ref % made.length];
  }
  for (const [index, node] of spec.nodes.entries()) {
    const target = made[index]!;
    if (node.kind === 'array') {
      for (const [at, slot] of node.items.entries()) {
        if (!('hole' in slot)) {
          (target as unknown[])[at] = read(slot);
        }
      }
    } else if (node.kind === 'object') {
      for (const [key, slot] of node.entries) {
        // `__proto__` is an own property here, as `JSON.parse` makes it.
        Object.defineProperty(target, key, {
          value: read(slot),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    } else if (node.kind === 'map') {
      for (const [key, slot] of node.entries) {
        (target as Map<unknown, unknown>).set(read(key), read(slot));
      }
    } else {
      for (const slot of node.items) {
        (target as Set<unknown>).add(read(slot));
      }
    }
  }
  return spec.roots.map(read);
}

/** Tells the type of a value for a message. */
function kind(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return typeof value === 'object' ? (value.constructor?.name ?? 'object') : typeof value;
}

function ownKeys(value: object): string[] {
  return Object.keys(value).toSorted();
}

/**
 * Compares two graphs. Primitives match under `Object.is`, so `-0` and `0` differ and `NaN`
 * equals `NaN`. Objects match in structure, and the pairing of the nodes is one to one: two
 * references that are one object in one graph are one object in the other, and the other way
 * round. Returns the path of the first difference, or `undefined` when the graphs are the same.
 */
export function differences(actual: unknown, expected: unknown): string | undefined {
  const forward = new Map<object, object>();
  const backward = new Map<object, object>();
  function walk(a: unknown, b: unknown, path: string): string | undefined {
    if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
      return Object.is(a, b)
        ? undefined
        : `${path}: ${String(a)} (${kind(a)}) is not ${String(b)} (${kind(b)})`;
    }
    const known = forward.get(a);
    const back = backward.get(b);
    if (known !== undefined || back !== undefined) {
      return known === b && back === a ? undefined : `${path}: the sharing of references differs`;
    }
    forward.set(a, b);
    backward.set(b, a);
    // The browser gets an error as its class, name and message only (0.10.1): an AggregateError
    // comes back as an Error named so, with no `errors` and no `cause`.
    if (b instanceof AggregateError && a instanceof Error && !(a instanceof AggregateError)) {
      return a.name === b.name && a.message === b.message
        ? undefined
        : `${path}: the errors differ`;
    }
    if (kind(a) !== kind(b)) {
      return `${path}: ${kind(a)} is not ${kind(b)}`;
    }
    if (a instanceof Date) {
      return Object.is(a.getTime(), (b as Date).getTime())
        ? undefined
        : `${path}: the dates differ`;
    }
    if (a instanceof URL) {
      return a.href === (b as URL).href ? undefined : `${path}: the URLs differ`;
    }
    if (a instanceof URLSearchParams) {
      return a.toString() === String(b) ? undefined : `${path}: the parameters differ`;
    }
    if (a instanceof Error) {
      const other = b as Error;
      if (a.name !== other.name || a.message !== other.message) {
        return `${path}: the errors differ`;
      }
      if (a instanceof AggregateError) {
        return walk(a.errors, (other as AggregateError).errors, `${path}.errors`);
      }
      return undefined;
    }
    if (a instanceof DOMException) {
      const other = b as DOMException;
      return a.name === other.name && a.message === other.message
        ? undefined
        : `${path}: the exceptions differ`;
    }
    if (
      a instanceof Number ||
      a instanceof String ||
      a instanceof Boolean ||
      kind(a) === 'BigInt'
    ) {
      return Object.is(a.valueOf(), (b as Number).valueOf())
        ? undefined
        : `${path}: the boxed values differ`;
    }
    if (a instanceof Headers) {
      return JSON.stringify([...a]) === JSON.stringify([...(b as Headers)])
        ? undefined
        : `${path}: the headers differ`;
    }
    if (a instanceof FormData) {
      return JSON.stringify([...a]) === JSON.stringify([...(b as FormData)])
        ? undefined
        : `${path}: the form data differ`;
    }
    if (a instanceof Event) {
      const other = b as Event;
      if (
        a.type !== other.type ||
        a.bubbles !== other.bubbles ||
        a.cancelable !== other.cancelable ||
        a.composed !== other.composed
      ) {
        return `${path}: the events differ`;
      }
      return a instanceof CustomEvent
        ? walk(a.detail, (other as CustomEvent).detail, `${path}.detail`)
        : undefined;
    }
    if (a instanceof AbortSignal) {
      const other = b as AbortSignal;
      return a.aborted === other.aborted && Object.is(a.reason, other.reason)
        ? undefined
        : `${path}: the signals differ`;
    }
    if (a instanceof ImageData) {
      const other = b as ImageData;
      if (a.width !== other.width || a.height !== other.height) {
        return `${path}: the images differ in size`;
      }
      return walk(a.data, other.data, `${path}.data`);
    }
    if (a instanceof ArrayBuffer) {
      return Array.from(new Uint8Array(a)).join() ===
        Array.from(new Uint8Array(b as ArrayBuffer)).join()
        ? undefined
        : `${path}: the bytes differ`;
    }
    if (ArrayBuffer.isView(a)) {
      const other = b as ArrayBufferView;
      if (a.byteOffset !== other.byteOffset || a.byteLength !== other.byteLength) {
        return `${path}: the view moved or changed in length`;
      }
      // The elements of a typed array, with `Object.is` for `-0` and `NaN`; the bytes of a view.
      if (!(a instanceof DataView)) {
        const left = a as unknown as ArrayLike<unknown>;
        const right = other as unknown as ArrayLike<unknown>;
        for (let index = 0; index < left.length; index++) {
          if (!Object.is(left[index], right[index])) {
            return `${path}[${index}]: ${String(left[index])} is not ${String(right[index])}`;
          }
        }
      }
      // The buffer: the views that shared one before share one after.
      return walk(a.buffer, other.buffer, `${path}.buffer`);
    }
    if (a instanceof Map) {
      const other = b as Map<unknown, unknown>;
      if (a.size !== other.size) {
        return `${path}: the maps differ in size`;
      }
      const left = [...a];
      const right = [...other];
      for (const [index, [key, value]] of left.entries()) {
        const found =
          walk(key, right[index]![0], `${path}.key[${index}]`) ??
          walk(value, right[index]![1], `${path}.value[${index}]`);
        if (found) {
          return found;
        }
      }
      return undefined;
    }
    if (a instanceof Set) {
      const left = [...a];
      const right = [...(b as Set<unknown>)];
      if (left.length !== right.length) {
        return `${path}: the sets differ in size`;
      }
      for (const [index, item] of left.entries()) {
        const found = walk(item, right[index], `${path}{${index}}`);
        if (found) {
          return found;
        }
      }
      return undefined;
    }
    if (Array.isArray(a)) {
      const other = b as unknown[];
      if (a.length !== other.length) {
        return `${path}: the length ${a.length} is not ${other.length}`;
      }
      for (let index = 0; index < a.length; index++) {
        // A hole is not the same as `undefined`.
        if (index in a !== index in other) {
          return `${path}[${index}]: a hole and a value differ`;
        }
        const found = index in a ? walk(a[index], other[index], `${path}[${index}]`) : undefined;
        if (found) {
          return found;
        }
      }
      return undefined;
    }
    if ((Object.getPrototypeOf(a) === null) !== (Object.getPrototypeOf(b) === null)) {
      return `${path}: the prototypes differ`;
    }
    const keys = ownKeys(a);
    if (keys.join('\0') !== ownKeys(b).join('\0')) {
      return `${path}: the keys ${JSON.stringify(keys)} are not ${JSON.stringify(ownKeys(b))}`;
    }
    for (const key of keys) {
      const found = walk(
        Object.getOwnPropertyDescriptor(a, key)!.value,
        Object.getOwnPropertyDescriptor(b, key)!.value,
        `${path}.${key}`,
      );
      if (found) {
        return found;
      }
    }
    return undefined;
  }
  return walk(actual, expected, '$');
}
