/**
 * Dev tools record of a server call (the addition of 2026-12-14 to the brief).
 *
 * The dev server writes what ran during a call in the `x-brumate-dev` header, and the browser reads
 * it back (runtime/devtools-calls.ts). The header is URI encoded JSON that fits a server's limit.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { decodeServerRecord, encodeServerRecord } from '../../../src/runtime/devtools-calls.ts';
import type { DevAnswer } from '../../../src/runtime/devtools-calls.ts';
import { arbitraryHostileString } from './values.ts';

/** The time that a property may take. */
const long = 3_600_000;

/** Servers refuse headers of about 8 kB. The record stays under this (`HEADER_LIMIT`). */
const headerLimit = 6000;

function arbitraryRecord(size: {
  logs: number;
  text: number;
  list: number;
}): fc.Arbitrary<DevAnswer> {
  const text = arbitraryHostileString().map((value) => value.slice(0, size.text));
  const extended = fc.string({ minLength: size.text, maxLength: size.text * 3 });
  return fc.record(
    {
      reads: fc.array(text, { maxLength: size.list }),
      calls: fc.array(text, { maxLength: size.list }),
      logs: fc.array(
        fc.record({
          level: fc.constantFrom('log', 'warn', 'error'),
          text: fc.oneof(text, extended),
        }),
        {
          maxLength: size.logs,
        },
      ),
      truncated: fc.boolean(),
      error: fc.record(
        { message: fc.oneof(text, extended), stack: fc.oneof(text, extended) },
        { requiredKeys: ['message'] },
      ),
    },
    { requiredKeys: ['reads', 'calls', 'logs'] },
  );
}

/** The record as JSON holds it, which is what the header holds. */
function viaJSON(record: DevAnswer): unknown {
  return JSON.parse(JSON.stringify(record));
}

describe('dev tools record', () => {
  it(
    'DEV-01: a record that fits the header is the same after encode and decode',
    async () => {
      await assertProperty(arbitraryRecord({ logs: 3, text: 20, list: 3 }), (record) => {
        const header = encodeServerRecord(record);
        expect(header.length).toBeLessThanOrEqual(headerLimit);
        expect(decodeServerRecord(header)).toEqual(viaJSON(record));
      });
    },
    long,
  );

  it(
    'DEV-02: the header of any record is short and plain, and it decodes to a part of the record',
    async () => {
      await assertProperty(arbitraryRecord({ logs: 40, text: 400, list: 80 }), (record) => {
        const header = encodeServerRecord(record);
        // Plain text that a header can hold, whatever the record holds.
        expect(header).toMatch(/^[A-Za-z0-9\-_.!~*'()%]*$/);
        expect(header.length).toBeLessThanOrEqual(headerLimit);
        const decoded = decodeServerRecord(header)!;
        expect(decoded).toBeDefined();
        // The logs that stay are the first ones, and a shorter list says so.
        expect(decoded.logs).toEqual(record.logs.slice(0, decoded.logs.length));
        expect(decoded.logs.length === record.logs.length || decoded.truncated === true).toBe(true);
        // The lists are whole or left out.
        for (const key of ['reads', 'calls'] as const) {
          expect([record[key], []]).toContainEqual(decoded[key]);
        }
        // The message is whole, or its start with a mark of the cut.
        const message = decoded.error?.message;
        const original = record.error?.message;
        const mark = message === undefined ? -1 : message.lastIndexOf('… (');
        const whole = message === original;
        const cut =
          message !== undefined && mark >= 0 && original!.startsWith(message.slice(0, mark));
        expect(whole || cut).toBe(true);
      });
    },
    long,
  );

  it(
    'DEV-03: decoding any text never throws',
    async () => {
      const texts = fc.oneof(
        fc.string({ unit: 'binary' }),
        fc.json().map((json) => encodeURIComponent(json)),
        fc.json(),
        fc.constantFrom('%', '%E0%A4%A', '%ZZ', '{', '', 'null', '[]', '"x"', '1', 'true'),
      );
      await assertProperty(texts, (text) => {
        expect(() => decodeServerRecord(text)).not.toThrow();
      });
    },
    long,
  );

  // Counterexample: seed 20261209, shrunk input "0" (also "null", "[]", "\"x\""). `decodeServerRecord`
  // returns `JSON.parse` of any JSON text, so it returns a number, a string, an array or null.
  // Proposed node: devtools-decode-shape.
  it.fails(
    'DEV-04: decoding the header of any JSON text gives a record or nothing',
    async () => {
      await assertProperty(
        fc.json().map((json) => encodeURIComponent(json)),
        (header) => {
          const decoded = decodeServerRecord(header);
          const isRecord =
            typeof decoded === 'object' && decoded !== null && !Array.isArray(decoded);
          expect(decoded === undefined || isRecord).toBe(true);
        },
      );
    },
    long,
  );

  it('DEV-03: decoding nothing gives nothing', () => {
    expect(decodeServerRecord(null)).toBeUndefined();
    expect(decodeServerRecord('')).toBeUndefined();
  });
});
