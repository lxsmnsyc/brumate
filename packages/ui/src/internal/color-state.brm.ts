// The color that a ColorSlider, a ColorWheel and a ColorArea edit, and the writes of it.
import { $client, $effect, $signal, $untrack } from 'brumate/signals';
import { formatLike, sameColor } from '../color.ts';
import type { Color } from '../color.ts';
import type { ColorPickerGiven } from '../contexts.ts';
import { onFormReset } from '../fields.ts';
import { thumbId } from '../slider.ts';

/**
 * `working` is the color of the part at full precision, which `fresh` makes from text, and
 * `commit` writes an edit of it. `value` is the prop of the part, `setText` writes it, and `held`
 * is the text that the part shows, which is that of the ColorPicker without a `value`.
 */
export function colorState(
  value: string,
  held: string,
  given: ColorPickerGiven | undefined,
  passed: boolean,
  setText: (text: string) => void,
  fresh: (text: string) => Color,
  id: string,
  onChange: ((value: string) => void) | undefined,
) {
  // A value that changes from outside gives a new color, and the writes of the part do not,
  // since they make the same color.
  let working = $signal(fresh(held));
  $effect(() => {
    const next = held;
    if (!$untrack(sameColor(working, next))) {
      $untrack((working = fresh(next)));
    }
  });

  /** Writes the color, and returns the text that the part keeps. */
  function write(next: Color, text: string): string {
    if (given && !passed) {
      given.setValue!(next, text);
      return text;
    } else {
      const before = value;
      const prev = working;
      working = next;
      try {
        setText(text);
      } finally {
        // A setter that refuses or throws leaves the old value, and the part shows that one.
        if (value !== text) {
          working = Object.is(value, before) ? prev : fresh(value);
        }
      }
      return value;
    }
  }

  // The color that a reset of the form gives back, as it does for a field of the browser.
  let initialValue = $signal(held);
  $client(() => {
    return onFormReset(
      document.getElementById(thumbId({ id }, 0)) as HTMLInputElement | null,
      () => {
        write(fresh(initialValue), initialValue);
      },
    );
  }, 'load');

  return {
    working,
    commit: (next: Color) => {
      const text = formatLike(next, held);
      // The same color keeps the string of the caller.
      if (sameColor(text, held)) {
        write(next, held);
        return;
      }
      const before = held;
      const kept = write(next, text);
      // The setter of a bound value may keep another color, or none.
      if (kept !== before) {
        onChange?.(kept);
      }
    },
  };
}
