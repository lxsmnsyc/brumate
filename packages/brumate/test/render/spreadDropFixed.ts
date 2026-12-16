/** A spread that the browser never has, since it is not reactive. */
export function fixedProps(): Record<string, unknown> {
  return { a: 9, secretKey: 1 };
}
