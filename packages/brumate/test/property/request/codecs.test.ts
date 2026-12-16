/* oxlint-disable vitest/no-conditional-expect -- A property checks the branch that its model picks. */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FORBIDDEN, MAX_INDEX, formatPath, parsePath } from '../../../src/runtime/forms.ts';
import type { PathSegment } from '../../../src/runtime/forms.ts';
import { parseCookies, serializeCookie } from '../../../src/runtime/cookies.ts';
import { parseSubmission } from '../../../src/runtime/submission.ts';
import type { StandardSchemaV1 } from '../../../src/runtime/standard-schema.ts';
import { assertProperty } from '../support/run.ts';

// Oracle for the form codec: the doc comment of `parsePath` in runtime/forms.ts and
// website/docs/forms.md: "`items[0].name` is `['items', 0, 'name']`. Dots separate keys, and `[n]` is
// the index of a list item. A number between dots stays a key. Undefined for a name that is not a
// path, such as one with an empty key, an index above `MAX_INDEX`, or a key such as `__proto__`."
// Oracle for cookies: reference-server.md and the doc comments of `parseCookies`/`serializeCookie`.

const keyChars = ['a', 'b', 'Z', '0', '1', '_', '-', ' ', 'é', '$', '#', '"', '<'];
const keyArbitrary = fc
  .array(fc.constantFrom(...keyChars), { minLength: 1, maxLength: 6 })
  .map((chars) => chars.join(''))
  .filter((key) => !FORBIDDEN.has(key));

/** A path that a form can name: it starts with a key, then keys and list indexes in any order. */
const pathArbitrary: fc.Arbitrary<PathSegment[]> = fc
  .tuple(
    keyArbitrary,
    fc.array(fc.oneof(keyArbitrary, fc.integer({ min: 0, max: MAX_INDEX })), { maxLength: 6 }),
  )
  .map(([first, rest]) => [first as PathSegment].concat(rest));

/** Names made of the characters that matter to the codec, so valid and invalid names both come up. */
const nameArbitrary = fc
  .array(fc.constantFrom('a', 'b', '0', '1', '9', '.', '[', ']', '[0]', '[12]', '__proto__', ''), {
    maxLength: 8,
  })
  .map((parts) => parts.join(''));

describe('request: form field names (codec)', () => {
  it('reads back what it wrote for any path of keys and indexes', async () => {
    // Checks: "`items[0].name` is `['items', 0, 'name']`" in both directions.
    await assertProperty(pathArbitrary, (path) => {
      expect(parsePath(formatPath(path))).toEqual(path);
    });
  });

  it('gives a path or undefined for any string, and never throws', async () => {
    // Checks: "Undefined for a name that is not a path".
    await assertProperty(
      fc.oneof(fc.string(), nameArbitrary, fc.string({ unit: 'binary' })),
      (name) => {
        const path = parsePath(name);
        expect(path === undefined || Array.isArray(path)).toBe(true);
      },
    );
  });

  it('gives paths that are safe and that write the name back', async () => {
    // Checks: no key is `__proto__`, `constructor` or `prototype`, every index is at most MAX_INDEX,
    // and the name of the path is the name that was read.
    await assertProperty(fc.oneof(fc.string(), nameArbitrary), (name) => {
      const path = parsePath(name);
      if (path === undefined) {
        return;
      }
      expect(path.length).toBeGreaterThan(0);
      for (const segment of path) {
        if (typeof segment === 'number') {
          expect(Number.isInteger(segment) && segment >= 0 && segment <= MAX_INDEX).toBe(true);
        } else {
          expect(FORBIDDEN.has(segment)).toBe(false);
          expect(segment).not.toBe('');
        }
      }
      expect(formatPath(path)).toBe(name);
    });
  });

  it('refuses a name with an empty key, a forbidden key or an index above the limit', async () => {
    // Checks: the same sentence, "such as one with an empty key, an index above `MAX_INDEX`, or a key
    // such as `__proto__`".
    await assertProperty(
      fc.tuple(pathArbitrary, fc.constantFrom('empty', 'forbidden', 'index'), fc.nat()),
      ([path, kind, at]) => {
        const name = formatPath(path);
        let bad: string;
        if (kind === 'empty') {
          bad = `${name}.`;
        } else if (kind === 'forbidden') {
          bad = `${name}.${[...FORBIDDEN][at % FORBIDDEN.size]}`;
        } else {
          bad = `${name}[${MAX_INDEX + 1 + at}]`;
        }
        expect(parsePath(bad)).toBeUndefined();
      },
    );
  });
});

/** A schema that accepts any object, so only the codec of the form is under test. */
const anything: StandardSchemaV1<unknown, unknown> = {
  '~standard': {
    version: 1,
    vendor: 'property',
    validate: (value) => ({ value }),
  },
};

const formArbitrary = fc.array(
  fc.tuple(
    fc.oneof(nameArbitrary, fc.string(), fc.constantFrom('__intent', 'a[]', 'a.b', 'a[0]', 'a')),
    fc.oneof(fc.string(), fc.constantFrom('add:a', 'remove:a:0', 'validate:a', 'garbage', '')),
  ),
  { maxLength: 8 },
);

describe('request: submissions (codec)', () => {
  it('answers any form with a result and never throws, and leaves Object.prototype alone', async () => {
    // Checks: forms.ts "A name with an empty part, a part such as `__proto__`, an index above 999 ...
    // is an issue", and parseSubmission "does not throw for data that does not match".
    const before = Object.keys(Object.prototype).length;
    await assertProperty(formArbitrary, async (entries) => {
      const form = new FormData();
      for (const [name, value] of entries) {
        form.append(name, value);
      }
      const submission = await parseSubmission(anything, form);
      expect(['success', 'error', 'intent']).toContain(submission.status);
      const reply = submission.reply();
      expect(typeof reply.id).toBe('string');
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(Object.keys(Object.prototype)).toHaveLength(before);
    });
  });

  it('keeps the fields that a form names as the values of a plain object', async () => {
    // Checks: forms.ts, "A name that appears once holds its value", for any path of keys and indexes
    // that does not conflict with another field.
    await assertProperty(fc.tuple(pathArbitrary, fc.string()), async ([path, value]) => {
      const form = new FormData();
      form.append(formatPath(path), value);
      const submission = await parseSubmission(anything, form);
      expect(submission.status).toBe('success');
      let current: unknown = submission.payload;
      for (const segment of path) {
        current = (current as Record<PathSegment, unknown>)[segment];
      }
      expect(current).toBe(value);
    });
  });
});

const nameForCookie = fc
  .array(
    fc.constantFrom(
      'a',
      'b',
      'Z',
      '0',
      '_',
      '-',
      '.',
      '!',
      '#',
      '$',
      '%',
      '&',
      "'",
      '*',
      '+',
      '^',
      '`',
      '|',
      '~',
    ),
    {
      minLength: 1,
      maxLength: 8,
    },
  )
  .map((chars) => chars.join(''));

describe('request: cookies (codec)', () => {
  it('reads any header string without throwing, and gives string values', async () => {
    // Checks: parseCookies reads a `cookie` header; a header that is not valid never throws.
    await assertProperty(
      fc.oneof(fc.string(), fc.string({ unit: 'binary' }), fc.constant(null)),
      (header) => {
        const cookies = parseCookies(header);
        for (const value of Object.values(cookies)) {
          expect(typeof value).toBe('string');
        }
      },
    );
  });

  it('reads back a value that serializeCookie wrote', async () => {
    // Checks: serializeCookie writes `name=<encoded value>`, and a browser sends that part back in
    // the `cookie` header, so reading it gives the value.
    await assertProperty(
      fc.tuple(nameForCookie, fc.string({ unit: 'binary' })),
      ([name, value]) => {
        const header = serializeCookie(name, value).split(';')[0]!;
        expect(parseCookies(header)[name]).toBe(value);
      },
    );
  });

  it('reads the first of two cookies with one name, and every other cookie of the header', async () => {
    // Checks: a header holds `name=value` pairs separated by `;`; the first one of a name wins.
    await assertProperty(
      fc.tuple(nameForCookie, nameForCookie, fc.string(), fc.string()),
      ([one, two, first, second]) => {
        fc.pre(one !== two);
        const header = [
          serializeCookie(one, first).split(';')[0],
          serializeCookie(two, second).split(';')[0],
          serializeCookie(one, second).split(';')[0],
        ].join('; ');
        const cookies = parseCookies(header);
        expect(cookies[one]).toBe(first);
        expect(cookies[two]).toBe(second);
      },
    );
  });
});

describe('request: cookies named like members of Object.prototype (codec)', () => {
  // Counterexample for the round trip above. Seed 20261209, shrunk input: the name `toString` with
  // the value `x`. `serializeCookie` accepts the name, and `parseCookies` of its own output drops it,
  // because it tests `name in result` on a plain object. Proposed fix node: cookies-prototype-names.
  it('reads back a cookie whose name is a member of Object.prototype', async () => {
    const names = Object.getOwnPropertyNames(Object.prototype).filter(
      (name) => name !== '__proto__',
    );
    await assertProperty(fc.tuple(fc.constantFrom(...names), fc.string()), ([name, value]) => {
      const header = serializeCookie(name, value).split(';')[0]!;
      expect(parseCookies(header)[name]).toBe(value);
    });
  });

  it('keeps the prototype of the result when a cookie is named __proto__', () => {
    // Checks: a cookie header from a browser cannot change what the cookies object inherits. The
    // object has no prototype (0.10.1), so a name that is a member of Object.prototype is a cookie.
    const cookies = parseCookies('__proto__=x; a=1');
    expect(Object.getPrototypeOf(cookies)).toBeNull();
    expect(cookies.a).toBe('1');
  });
});
