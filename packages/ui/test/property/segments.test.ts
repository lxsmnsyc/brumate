// Properties of the date parts in segments.ts: a date string and its parts convert both ways.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createDateString, parseDateParts } from '../../src/segments.ts';
import { assertProperty } from './support/run.ts';

const pad = (value: number, size: number) => String(value).padStart(size, '0');

function daysIn(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** A valid date as `YYYY-MM-DD`, with its parts. */
const arbDate = fc
  .record({
    year: fc.integer({ min: 1, max: 9999 }),
    month: fc.integer({ min: 1, max: 12 }),
    day: fc.integer({ min: 1, max: 31 }),
  })
  .map(({ year, month, day }) => {
    const fitted = Math.min(day, daysIn(year, month));
    return { year, month, day: fitted, text: `${pad(year, 4)}-${pad(month, 2)}-${pad(fitted, 2)}` };
  });

describe('parseDateParts', () => {
  it('reads the year, the month and the day of a valid date string', async () => {
    await assertProperty(arbDate, ({ year, month, day, text }) => {
      expect(parseDateParts(text)).toEqual({ year, month, day });
    });
  });

  it('round-trips through createDateString', async () => {
    await assertProperty(arbDate, ({ text }) => {
      expect(createDateString(parseDateParts(text))).toBe(text);
    });
  });

  it('gives no parts for no date', () => {
    expect(parseDateParts(null)).toEqual({});
  });

  // The value of a field is `YYYY-MM-DD` or null, so a malformed string is a mistake of the
  // caller, and the date parser of the library throws.
  it('throws for a malformed string', async () => {
    await assertProperty(
      fc.constantFrom('2026-13-01', '2026-02-30', '2026-1-1', 'abc', '', '2026/01/01'),
      (text) => {
        expect(() => parseDateParts(text)).toThrow(Error);
      },
    );
  });
});

describe('createDateString', () => {
  it('gives null unless the year, the month and the day are all set', async () => {
    await assertProperty(
      fc.record(
        {
          year: fc.integer({ min: 1, max: 9999 }),
          month: fc.integer({ min: 1, max: 12 }),
          day: fc.integer({ min: 1, max: 31 }),
        },
        { requiredKeys: [] },
      ),
      (parts) => {
        const complete =
          parts.year !== undefined && parts.month !== undefined && parts.day !== undefined;
        expect(createDateString(parts) === null).toBe(!complete);
      },
    );
  });

  it('fits the day to its month and keeps the year and the month', async () => {
    await assertProperty(
      fc.record({
        year: fc.integer({ min: 1, max: 9999 }),
        month: fc.integer({ min: 1, max: 12 }),
        day: fc.integer({ min: 1, max: 31 }),
      }),
      (parts) => {
        const text = createDateString(parts)!;
        const expected = Math.min(parts.day, daysIn(parts.year, parts.month));
        expect(text).toBe(`${pad(parts.year, 4)}-${pad(parts.month, 2)}-${pad(expected, 2)}`);
        expect(parseDateParts(text)).toEqual({ ...parts, day: expected });
      },
    );
  });
});
