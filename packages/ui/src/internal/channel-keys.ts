// The keys of the range inputs of a ColorSlider and a ColorArea.

/**
 * The value that a key gives from `current`, or undefined for another key. The arrows move a
 * step, or a page with Shift. Right to left, Left raises the value, and Right lowers it. Up
 * raises it and Down lowers it. PageUp and PageDown move a page, and Home and End go to the ends.
 */
export function keyToValue(
  key: string,
  current: number,
  shiftKey: boolean,
  range: { minValue: number; maxValue: number; step: number; pageSize: number },
  rtl: boolean,
): number | undefined {
  const size = shiftKey ? range.pageSize : range.step;
  const sign = rtl ? -1 : 1;
  switch (key) {
    case 'ArrowRight':
      return current + sign * size;
    case 'ArrowLeft':
      return current - sign * size;
    case 'ArrowUp':
      return current + size;
    case 'ArrowDown':
      return current - size;
    case 'PageUp':
      return current + range.pageSize;
    case 'PageDown':
      return current - range.pageSize;
    case 'Home':
      return range.minValue;
    case 'End':
      return range.maxValue;
    default:
      return undefined;
  }
}
