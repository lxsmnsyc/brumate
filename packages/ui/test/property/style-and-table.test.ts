// Properties of style.ts and table.ts: mergeStyle keeps own properties last, the table helpers hold their laws.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mergeStyle } from '../../src/style.ts';
import { clampWidth, cssWidth, nextSort } from '../../src/table.ts';
import type { ColumnSize, SortDescriptor } from '../../src/table.ts';
import { assertProperty } from './support/run.ts';

// Few names, so the style of the user and the own style often set the same property.
const arbName = fc.constantFrom('color', 'width', 'top', '--percentage', 'z-index');
const arbValue = fc.stringMatching(/^[a-z0-9#.]{1,6}$/);
const arbDeclarations = fc.array(fc.tuple(arbName, arbValue), { maxLength: 4 });

function toText(declarations: [string, string][]): string {
  let text = '';
  for (const [name, value] of declarations) {
    text += `${name}:${value};`;
  }
  return text;
}

/** The cascade of a style text: the last declaration of a property wins. */
function cascade(text: string | undefined): Map<string, string> {
  const result = new Map<string, string>();
  for (const declaration of (text ?? '').split(';')) {
    const at = declaration.indexOf(':');
    if (at !== -1) {
      result.set(declaration.slice(0, at).trim(), declaration.slice(at + 1).trim());
    }
  }
  return result;
}

/** A `style` prop as a string or as an object, which is what the prop can be. */
const arbStyle = arbDeclarations.chain((declarations) =>
  fc.constantFrom<unknown>(toText(declarations), Object.fromEntries(declarations)),
);

describe('mergeStyle', () => {
  it('the own value wins for each property it sets, and the others of the user stay', async () => {
    await assertProperty(fc.tuple(arbDeclarations, arbDeclarations), ([user, own]) => {
      const merged = cascade(mergeStyle(toText(user), toText(own)));
      const wantUser = cascade(toText(user));
      const wantOwn = cascade(toText(own));
      // The cascade: each property has the value of the last declaration that sets it.
      expect(merged).toEqual(new Map([...wantUser, ...wantOwn]));
    });
  });

  it('merging with no own style or no style of the user changes nothing', async () => {
    await assertProperty(fc.tuple(arbStyle, arbDeclarations), ([style, own]) => {
      const text = toText(own);
      // No own style: the style of the user, with the loose `;` and spaces trimmed.
      const alone = mergeStyle(style, undefined);
      expect(cascade(alone)).toEqual(
        cascade(
          typeof style === 'string'
            ? style
            : toText(Object.entries(style as object) as [string, string][]),
        ),
      );
      expect(mergeStyle(style, '')).toBe(alone);
      // No style of the user: the own style as it is.
      expect(mergeStyle(undefined, text || undefined)).toBe(text || undefined);
      expect(mergeStyle(null, text || undefined)).toBe(text || undefined);
    });
  });

  it('gives undefined for no style at all, and merging again with nothing is stable', async () => {
    expect(mergeStyle(undefined, undefined)).toBeUndefined();
    expect(mergeStyle('', '')).toBeUndefined();
    await assertProperty(arbStyle, (style) => {
      const once = mergeStyle(style, undefined);
      expect(mergeStyle(once, undefined)).toBe(once);
    });
  });
});

const arbKey = fc.oneof(fc.string({ maxLength: 4 }), fc.integer({ min: 0, max: 3 }));
const arbDirection = fc.constantFrom<SortDescriptor['direction']>('ascending', 'descending');
const arbSort = fc.option(fc.record({ column: arbKey, direction: arbDirection }), { nil: null });

describe('nextSort', () => {
  it('starts a new column ascending and flips the direction of the same column', async () => {
    await assertProperty(fc.tuple(arbSort, arbKey), ([current, column]) => {
      const before = structuredClone(current);
      const next = nextSort(current, column);
      expect(next.column).toBe(column);
      const flipped = current?.direction === 'ascending' ? 'descending' : 'ascending';
      const isSame = current !== null && current.column === column;
      expect(next.direction).toBe(isSame ? flipped : 'ascending');
      expect(current).toEqual(before);
    });
  });

  it('two presses of a column return to the first direction', async () => {
    await assertProperty(fc.tuple(arbSort, arbKey), ([current, column]) => {
      const once = nextSort(current, column);
      expect(nextSort(nextSort(once, column), column)).toEqual(once);
    });
  });
});

describe('clampWidth', () => {
  const arbBounds = fc
    .tuple(
      fc.double({ min: 0, max: 1e6, noNaN: true }),
      fc.double({ min: 0, max: 1e6, noNaN: true }),
    )
    .map(([a, b]): [number, number] => (a <= b ? [a, b] : [b, a]));
  const arbWidth = fc.double({ min: -1e9, max: 1e9, noNaN: true });

  it('always lands between the least and the most, and is idempotent', async () => {
    await assertProperty(fc.tuple(arbWidth, arbBounds), ([width, [min, max]]) => {
      const clamped = clampWidth(width, min, max);
      expect(clamped).toBeGreaterThanOrEqual(min);
      expect(clamped).toBeLessThanOrEqual(max);
      expect(clampWidth(clamped, min, max)).toBe(clamped);
    });
  });

  it('keeps a width that fits, and does not shrink as the width grows', async () => {
    await assertProperty(fc.tuple(arbWidth, arbWidth, arbBounds), ([a, b, [min, max]]) => {
      // A width that fits is kept. Another is not tested here.
      const fits = a >= min && a <= max;
      expect(fits ? clampWidth(a, min, max) : a).toBe(a);
      const [low, high] = a <= b ? [a, b] : [b, a];
      expect(clampWidth(low, min, max)).toBeLessThanOrEqual(clampWidth(high, min, max));
    });
  });
});

describe('cssWidth', () => {
  const arbPercent = fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true });
  const arbLength = fc.oneof(
    fc.double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true }),
    fc.integer({ min: 0, max: 100 }),
    arbPercent.map((n): ColumnSize => `${n}%`),
  );
  const arbFraction = arbPercent.map((n): ColumnSize => `${n}fr`);
  // A CSS number, with an exponent when JavaScript writes one, and a unit.
  const length = /^-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(?:px|%)$/;

  it('gives a CSS length for pixels and percents', async () => {
    await assertProperty(arbLength, (size) => {
      const width = cssWidth(size);
      expect(width).toMatch(length);
      expect(width).toBe(typeof size === 'number' ? `${size}px` : size);
    });
  });

  it('gives none for a fraction, which shares the rest', async () => {
    await assertProperty(arbFraction, (size) => {
      expect(cssWidth(size)).toBeUndefined();
    });
  });

  it('gives none for no size', () => {
    expect(cssWidth(undefined)).toBeUndefined();
    expect(cssWidth(null)).toBeUndefined();
  });
});
