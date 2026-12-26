/**
 * `parseCookies` never throws (REQ-06), also on a value whose escapes are cut or are no UTF-8,
 * which the strings of `codecs.test.ts` seldom hold.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { parseCookies } from '../../../src/runtime/cookies.ts';

const header = fc
  .array(fc.constantFrom('a', 'b', '=', ';', ' ', '%', '%E0', '%A4', '%20', 'G', '"'), {
    maxLength: 12,
  })
  .map((parts) => parts.join(''));

describe('request: cookies with broken escapes', () => {
  it('are read without throwing, and give string values', async () => {
    await assertProperty(header, (value) => {
      for (const read of Object.values(parseCookies(value))) {
        expect(typeof read).toBe('string');
      }
    });
  });
});
