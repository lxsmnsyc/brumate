// Properties of color.ts: the formats round-trip, a parse gives a color or its error, hues stay in range.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatColor, parseColor, toSpace, tryParseColor } from '../../src/color.ts';
import type { Color, ColorFormat, ColorSpace } from '../../src/color.ts';
import { assertProperty } from './support/run.ts';

// Channels are thousandths, so none is a denormal number. See the pinned case at the end.
const channel = (max: number) =>
  fc.integer({ min: 0, max: max * 1000 }).map((thousandths) => thousandths / 1000);

const arbColor: fc.Arbitrary<Color> = fc.oneof(
  fc.record({
    space: fc.constant<ColorSpace>('rgb'),
    values: fc.tuple(channel(255), channel(255), channel(255)),
    alpha: channel(1),
  }),
  fc.record({
    space: fc.constantFrom<ColorSpace>('hsl', 'hsb'),
    values: fc.tuple(channel(360), channel(100), channel(100)),
    alpha: channel(1),
  }),
);

const formats: ColorFormat[] = ['hex', 'hexa', 'rgb', 'rgba', 'hsl', 'hsla', 'hsb', 'hsba', 'css'];

/** The space that `parseColor` gives back for a format of `formatColor`. */
function formatSpace(color: Color, format: ColorFormat): ColorSpace {
  if (format.startsWith('hex') || format.startsWith('rgb')) {
    return 'rgb';
  }
  if (format.startsWith('hsl') || format.startsWith('hsb')) {
    return format.startsWith('hsl') ? 'hsl' : 'hsb';
  }
  // `css` is the format of the space of the color, and HSB shows as HSL.
  return color.space === 'rgb' ? 'rgb' : 'hsl';
}

/** A channel of a color, kept in the range of the space. */
function clampChannel(value: number, index: number, isRgb: boolean): number {
  let max = 100;
  if (isRgb) {
    max = 255;
  } else if (index === 0) {
    max = 360;
  }
  return Math.min(Math.max(value, 0), max);
}

function hasAlpha(format: ColorFormat): boolean {
  return (
    format === 'hexa' ||
    format === 'rgba' ||
    format === 'hsla' ||
    format === 'hsba' ||
    format === 'css'
  );
}

describe('color formats', () => {
  it('parseColor(formatColor(c, f)) equals c within the rounding of f, for every format', async () => {
    await assertProperty(
      fc.record({ color: arbColor, format: fc.constantFrom(...formats) }),
      ({ color, format }) => {
        const parsed = parseColor(formatColor(color, format));
        const space = formatSpace(color, format);
        expect(parsed.space).toBe(space);
        const expected = toSpace(color, space).values;
        const hexLike = space === 'rgb';
        // Hex and rgb() round to whole numbers, hsl() and hsb() to two digits.
        const tolerance = hexLike ? 0.5 : 0.005;
        for (const [index, value] of parsed.values.entries()) {
          const want = clampChannel(expected[index]!, index, hexLike);
          expect(Math.abs(value - want)).toBeLessThanOrEqual(tolerance + 1e-9);
        }
        // The alpha rounds to a step of 8 bits in hexa and to two digits elsewhere, and is 1 without.
        const alphaTolerance = format === 'hexa' ? 0.5 / 255 : 0.005;
        const wantAlpha = hasAlpha(format) ? color.alpha : 1;
        expect(Math.abs(parsed.alpha - wantAlpha)).toBeLessThanOrEqual(alphaTolerance + 1e-9);
      },
    );
  });

  it('a color of whole rgb channels survives hex, hexa, rgb and rgba exactly', async () => {
    await assertProperty(
      fc.record({
        values: fc.tuple(fc.nat(255), fc.nat(255), fc.nat(255)),
        bits: fc.nat(255),
      }),
      ({ values, bits }) => {
        const color: Color = { space: 'rgb', values, alpha: bits / 255 };
        expect(parseColor(formatColor(color, 'hex')).values).toEqual(values);
        expect(parseColor(formatColor(color, 'rgb')).values).toEqual(values);
        const hexa = parseColor(formatColor(color, 'hexa'));
        expect(hexa.values).toEqual(values);
        expect(Math.round(hexa.alpha * 255)).toBe(bits);
      },
    );
  });
});

/** Text that looks like a color, with numbers that include signs, dots and exponents. */
const arbNumberText = fc.oneof(
  fc.integer({ min: -1000, max: 1000 }).map(String),
  fc.double({ min: -1000, max: 1000, noNaN: true }).map(String),
  fc.constantFrom('1e3', '-1e2', '.5', '5.', '+7', '1e-3', '1e300', '-1e300', '00', '360', '361'),
);
const arbColorLike = fc.oneof(
  fc.string(),
  fc.stringMatching(/^#[0-9a-fA-F]{0,10}$/),
  fc
    .record({
      name: fc.constantFrom('rgb', 'rgba', 'hsl', 'hsla', 'hsb', 'hsba', 'RGB', 'hsv'),
      numbers: fc.array(arbNumberText, { minLength: 0, maxLength: 5 }),
      units: fc.array(fc.constantFrom('', '%', 'deg'), { minLength: 5, maxLength: 5 }),
      glue: fc.constantFrom(', ', ' ', ',', ' / '),
    })
    .map(({ name, numbers, units, glue }) => {
      const parts: string[] = [];
      for (const [index, number] of numbers.entries()) {
        parts.push(number + units[index]!);
      }
      return `${name}(${parts.join(glue)})`;
    }),
  // A color with an alpha that is below 0 or above 1, which parseColor keeps in range.
  fc
    .record({
      name: fc.constantFrom('rgba', 'hsla', 'hsba', 'rgb'),
      alpha: fc.constantFrom('1.5', '2', '3', '5', '-1', '150%', '1e2'),
    })
    .map(({ name, alpha }) => `${name}(10, 20%, 30%, ${alpha})`),
);

/** A parse of text gives a color in range exactly when `tryParseColor` does, or throws the error. */
function checkParse(text: string): void {
  const maybe = tryParseColor(text);
  let thrown: unknown;
  let color: Color | undefined;
  try {
    color = parseColor(text);
  } catch (error) {
    thrown = error;
  }
  // A consistency check of the two parsers, not an oracle.
  expect(color).toEqual(maybe);
  expect(thrown === undefined).toBe(maybe !== undefined);
  expect(thrown === undefined ? '' : (thrown as Error).message).toBe(
    maybe === undefined ? `Invalid color: ${text}` : '',
  );
  if (color === undefined) {
    return;
  }
  // A color that parses has finite channels inside their ranges.
  for (const [index, value] of color.values.entries()) {
    expect(Number.isFinite(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(clampChannel(Infinity, index, color.space === 'rgb'));
  }
  expect(color.alpha).toBeGreaterThanOrEqual(0);
  expect(color.alpha).toBeLessThanOrEqual(1);
}

describe('parseColor on any string', () => {
  it('gives a color in range, or throws its documented error, never another one', async () => {
    await expect(assertProperty(arbColorLike, checkParse)).resolves.toBeUndefined();
  });
});

function hueOf(text: number | string): number {
  return parseColor(`hsl(${text}, 50%, 50%)`).values[0];
}

it('keeps an alpha above 1 or below 0 in range', () => {
  expect(parseColor('rgba(0,0,0,5)').alpha).toBe(1);
  expect(parseColor('rgba(0,0,0,-5)').alpha).toBe(0);
});

describe('hue', () => {
  it('lands in 0 to 360 and keeps the angle of any whole number of degrees', async () => {
    await assertProperty(fc.integer({ min: -1_000_000, max: 1_000_000 }), (degrees) => {
      const hue = hueOf(degrees);
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThanOrEqual(360);
      // The same angle on the circle.
      expect((((hue - degrees) % 360) + 360) % 360).toBe(0);
    });
  });

  it('normalizing a whole number of degrees twice gives the same hue as once', async () => {
    await assertProperty(fc.integer({ min: -1_000_000, max: 1_000_000 }), (degrees) => {
      const once = hueOf(degrees);
      expect(hueOf(once)).toBe(once);
    });
  });

  it('normalizing a hue twice gives the same angle, up to rounding', async () => {
    await assertProperty(fc.double({ min: -1e6, max: 1e6, noNaN: true }), (degrees) => {
      const once = hueOf(degrees);
      const twice = hueOf(once);
      const gap = Math.abs(once - twice) % 360;
      expect(Math.min(gap, 360 - gap)).toBeLessThan(1e-9);
    });
  });
});

describe('parseColor with an overflowing channel', () => {
  // Found by FC_SEED=20261209, shrunk to `hsba(1e999, 0, 0)`. The number is Infinity, which gave
  // a hue that is not a number. Such a color is rejected.
  it('rejects a number that overflows', () => {
    expect(tryParseColor('hsl(1e999, 0%, 0%)')).toBeUndefined();
    expect(tryParseColor('hsba(1e999, 0, 0)')).toBeUndefined();
    expect(() => parseColor('hsl(1e999, 0%, 0%)')).toThrow('Invalid color');
  });
});

describe('rgb to hsl', () => {
  // Found by FC_SEED=20261209, shrunk to rgb(0, 0, 6.3e-322). The saturation divides by a
  // lightness that underflows to 0 and is Infinity, so the text `hsla(240, Infinity%, ...)` is no color.
  it('formats a color with a denormal channel as text that parses', () => {
    const color: Color = { space: 'rgb', values: [0, 0, 6.3e-322], alpha: 0 };
    expect(tryParseColor(formatColor(color, 'hsla'))).toBeDefined();
  });
});
