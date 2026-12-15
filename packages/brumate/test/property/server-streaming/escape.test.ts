// @vitest-environment happy-dom
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { escape, escapeAttribute, mergeAttributes } from '../../../src/runtime/html.ts';

/** Strings that hold what HTML treats as special, and strings of any code unit. */
function arbitraryText(): fc.Arbitrary<string> {
  const special = fc.constantFrom(
    '<',
    '>',
    '&',
    '"',
    "'",
    '&amp;',
    '&lt;',
    '&quot;',
    '&#x3c;',
    '&',
    '</script>',
    '<!--',
    '\u0000',
    '\ud800',
    '\udc00',
    '\r',
    '\n',
    ' ',
    'a',
  );
  return fc.oneof(
    fc.string({ unit: special, maxLength: 24 }),
    fc.string({ unit: 'binary', maxLength: 24 }),
    fc.string({ maxLength: 24 }),
  );
}

// The parser reads the string back as it is. A browser also turns `\r\n` and `\r` into `\n` and
// replaces or drops `\u0000` before it parses, which no escaping can prevent and happy-dom skips.

/** Reads the entities that `escape` writes in text back to characters. */
function unescapeText(value: string): string {
  const table: Record<string, string> = { amp: '&', lt: '<', gt: '>' };
  return value.replace(/&(amp|lt|gt);/g, (_, name: string) => table[name]!);
}

/**
 * Reads the entities that `escapeAttribute` writes in a double-quoted value back to characters.
 * `>` stays raw there, since it is safe inside a double-quoted value, so it has no entity.
 */
function unescapeAttribute(value: string): string {
  const table: Record<string, string> = { amp: '&', lt: '<', quot: '"' };
  return value.replace(/&(amp|lt|quot);/g, (_, name: string) => table[name]!);
}

describe('html escaping', () => {
  it('escape: no `<` or `>` is left, and every `&` starts an entity that it wrote', async () => {
    await assertProperty(arbitraryText(), (text) => {
      const out = escape(text);
      const rest = out.replace(/&(amp|lt|gt);/g, '');
      expect(rest.includes('<')).toBe(false);
      expect(rest.includes('>')).toBe(false);
      expect(rest.includes('&')).toBe(false);
      // The entities are the only change, so reading them back gives the input.
      expect(unescapeText(out)).toBe(text);
    });
  });

  // `escapeAttribute` leaves `>` raw: it is safe inside a double-quoted value, and the property
  // below holds a parser to that.
  it('escapeAttribute: no `"` or `<` is left, and every `&` starts an entity that it wrote', async () => {
    await assertProperty(arbitraryText(), (text) => {
      const out = escapeAttribute(text);
      const rest = out.replace(/&(amp|lt|quot);/g, '');
      expect(rest.includes('"')).toBe(false);
      expect(rest.includes('<')).toBe(false);
      expect(rest.includes('&')).toBe(false);
      expect(unescapeAttribute(out)).toBe(text);
    });
  });

  it('escape: a parser reads the text of an element back to the input', async () => {
    await assertProperty(arbitraryText(), (text) => {
      const holder = document.createElement('div');
      holder.innerHTML = `<p>${escape(text)}</p>`;
      expect(holder.children.length).toBe(1);
      expect(holder.firstElementChild!.childNodes.length).toBeLessThanOrEqual(1);
      expect(holder.firstElementChild!.textContent).toBe(text);
    });
  });

  it('escapeAttribute: a parser reads a double-quoted attribute back to the input', async () => {
    await assertProperty(arbitraryText(), (text) => {
      const holder = document.createElement('div');
      holder.innerHTML = `<p a="${escapeAttribute(text)}" b="x">t</p>`;
      const element = holder.firstElementChild!;
      // The value cannot end early or open a tag: the next attribute and the text are intact.
      expect([...element.getAttributeNames()]).toEqual(['a', 'b']);
      expect(element.getAttribute('b')).toBe('x');
      expect(element.textContent).toBe('t');
      expect(element.getAttribute('a')).toBe(text);
    });
  });
});

describe('mergeAttributes', () => {
  const name = fc.constantFrom(
    'id',
    'title',
    'class',
    'style',
    'role',
    'data-x',
    'hidden',
    'onClick',
    'aria-label',
    'b-on',
    'b-b',
  );
  const value = fc.oneof(
    fc.string({ maxLength: 8 }),
    fc.integer(),
    fc.boolean(),
    fc.constant(undefined),
    fc.constant(null),
    fc.constant(false),
  );
  const attributes = fc.dictionary(name, value, { maxKeys: 6 });

  /** What a set keeps: a `b-` attribute from outside the app does not pass. */
  function outside(own: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(own).filter(([key]) => !key.startsWith('b-')));
  }

  it('merging with an empty set changes nothing, and no `b-` attribute from outside passes', async () => {
    await assertProperty(attributes, (own) => {
      expect(mergeAttributes([own])).toEqual(outside(own));
      expect(mergeAttributes([{}, own, {}])).toEqual(outside(own));
      expect(mergeAttributes([])).toEqual({});
    });
  });

  it('a later value of a name wins, and the classes of both sides apply', async () => {
    await assertProperty(fc.tuple(attributes, attributes), ([left, right]) => {
      const merged = mergeAttributes([left, right]);
      const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
      for (const key of keys) {
        // Both classes apply when both are values. A later `undefined` is a later value, as in `{...a, ...b}`.
        const both = key === 'class' && left.class !== undefined && right.class !== undefined;
        const later = key in right ? right[key] : left[key];
        const joined = both && key in left && key in right ? [left.class, right.class] : later;
        // A `b-` attribute from outside is dropped.
        const expected = key.startsWith('b-') ? undefined : joined;
        expect({ key, present: key in merged }).toEqual({ key, present: !key.startsWith('b-') });
        expect({ key, value: merged[key] }).toEqual({ key, value: expected });
      }
    });
  });

  it('a style of the component comes before the style that won', async () => {
    await assertProperty(fc.tuple(attributes, attributes), ([left, right]) => {
      const merged = mergeAttributes([left, right], { '--size': '3px' });
      const won = 'style' in right ? right.style : left.style;
      const text = String(merged.style);
      expect(text.startsWith('--size:3px')).toBe(true);
      const empty = won === undefined || won === null || won === false || String(won) === '';
      expect(text.endsWith(empty ? '' : String(won))).toBe(true);
    });
  });

  it('a style object is written as declarations after the style variables', async () => {
    const declarations = fc.record({
      color: fc.constantFrom('red', 'blue'),
      fontSize: fc.constantFrom('1px', '2em'),
    });
    await assertProperty(fc.tuple(attributes, declarations), ([left, own]) => {
      const merged = mergeAttributes([left, { style: own }], { '--size': '3px' });
      expect(merged.style).toBe(`--size:3px;color:${own.color};font-size:${own.fontSize}`);
      // Without variables the object stays as it is.
      expect(mergeAttributes([left, { style: own }]).style).toBe(own);
    });
  });
});
