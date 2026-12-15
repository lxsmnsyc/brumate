// @vitest-environment happy-dom
/**
 * The page format of the server and the reader agree with the page that documents it (RES-11).
 *
 * A change of the format touches `runtime/client/resume.ts` and `website/docs/page-format.md`
 * together. The flags of a group and the attributes of a record are the parts that both name.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { stateScript } from '../../../src/runtime/server.ts';
import type { StateAttributes } from '../../../src/runtime/server.ts';
import {
  CHILDREN,
  ITEM,
  ITEM_SLOT,
  MODULE,
  OWNER,
  PREFIX,
  SOURCE,
} from '../../../src/runtime/shared.ts';

const page = readFileSync(
  resolve(import.meta.dirname, '../../../../../website/docs/page-format.md'),
  'utf8',
);

describe('page format', () => {
  it('RES-11: the flags of a group have the values that the page names', () => {
    const line = page.split('\n').find((text) => text.startsWith('- The flags are '))!;
    expect(line).toBeDefined();
    // `1 when the item is the first slot, 8 for component root scopes, ...`
    const named = new Map<number, string>();
    for (const part of line.split(/,\s+(?:and\s+)?/)) {
      const match = /(\d+) (?:when|for) (.*)$/.exec(part.replace(/^- The flags are /, ''));
      if (match) {
        named.set(Number(match[1]), match[2]!);
      }
    }
    const expected: [number, number, RegExp][] = [
      [ITEM_SLOT, 1, /first slot/],
      [ITEM, 2, /after the slots/],
      [CHILDREN, 4, /child components/],
      [OWNER, 8, /component root/],
      [MODULE, 16, /module/],
      [SOURCE, 32, /not written/],
      [PREFIX, 64, /`#loading`/],
    ];
    expect([...named.keys()]).toEqual(expected.map(([, flag]) => flag));
    for (const [value, flag, words] of expected) {
      expect(value).toBe(flag);
      expect(named.get(flag)).toMatch(words);
    }
  });

  it('RES-11: every attribute that a record can have is named by the page', async () => {
    const attributes = fc.record(
      {
        nonce: fc.constant('n'),
        next: fc.nat(),
        route: fc.constant('r'),
        root: fc.oneof(fc.integer({ min: 1, max: 9 }), fc.constant('d1')),
        params: fc.constant<Record<string, string>>({ a: 'b' }),
        build: fc.constant('b'),
        load: fc.constant(['/a.js'] as string[]),
        fail: fc.oneof(fc.nat(), fc.constant('5.1')),
        catches: fc.constant('k'),
      },
      { requiredKeys: [] },
    );
    await assertProperty(
      fc.tuple(attributes, fc.boolean()),
      ([value, scopes]: [StateAttributes, boolean]) => {
        const holder = document.createElement('div');
        holder.innerHTML = stateScript('1', scopes, value);
        const names = holder.firstElementChild!.getAttributeNames();
        const unnamed = names.filter((name) => name !== 'nonce' && !page.includes(`\`${name}\``));
        expect(unnamed, 'attributes that page-format.md does not name').toEqual([]);
        expect(names.includes('b-state')).toBe(true);
        expect(names.includes('b-scopes')).toBe(scopes);
      },
    );
  });
});
