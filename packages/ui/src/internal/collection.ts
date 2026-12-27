// Code that the collection parts share. The package does not export it.
import {
  getShiftRange,
  keysIn,
  nextSelection,
  readItemKey,
  sameKeys,
  setRange,
  enabledItems,
  focusItem,
} from '../collection.ts';
import type { Key, SelectionRequest } from '../collection.ts';
import { tabbables } from '../overlay.ts';
import { findEnabledKeys } from '../windowed.ts';

/** The keys of the items of data, in order. */
export function listKeys(items: readonly { id: Key }[] | undefined): Key[] {
  const keys: Key[] = [];
  for (const one of items ?? []) {
    keys.push(one.id);
  }
  return keys;
}

/** The element of an item with a key. */
export function findByKey(items: Iterable<HTMLElement>, key: Key | null): HTMLElement | undefined {
  for (const item of items) {
    if (readItemKey(item) === key) {
      return item;
    }
  }
  return undefined;
}

/** The keys of the items that can take focus. A windowed list reads its data, not the page. */
export function listEnabledKeys(
  element: HTMLElement,
  role: string,
  items: readonly { id: Key }[] | undefined,
  disabledKeys: readonly Key[],
  windowHeight: number | undefined,
): Key[] {
  if (windowHeight) {
    return findEnabledKeys(element, role, listKeys(items), disabledKeys);
  }
  const keys: Key[] = [];
  for (const item of enabledItems(element, role)) {
    keys.push(readItemKey(item)!);
  }
  return keys;
}

/**
 * Writes new keys, when they differ from `current`. The setter of a bound value may keep other
 * keys, or none, so `changed` runs only when the value that `read` gives differs afterwards.
 */
export function commitKeys(
  next: Key[],
  current: Key[],
  read: () => Key[],
  write: (keys: Key[]) => void,
  changed: ((keys: Key[]) => void) | undefined,
): void {
  if (sameKeys(next, current)) {
    return;
  }
  const before = read();
  write(next);
  const kept = read();
  if (!sameKeys(kept, before)) {
    changed?.(kept);
  }
}

/**
 * Selects a key in a collection. With Shift, after a range has started, it selects the keys from
 * the anchor, out of those that `enabled` gives.
 */
export function selectInRange(
  element: HTMLElement | undefined,
  current: Key[],
  key: Key,
  request: SelectionRequest,
  rules: Pick<
    Parameters<typeof nextSelection>[2],
    'mode' | 'behavior' | 'disallowEmpty' | 'disabled'
  >,
  enabled: (element: HTMLElement) => Key[],
  apply: (next: Key[]) => void,
): void {
  const range = element ? getShiftRange(element) : undefined;
  const order = range && request.shift ? enabled(element!) : undefined;
  apply(
    nextSelection(current, key, {
      ...rules,
      request: { ...request, shift: order !== undefined },
      range: order && keysIn(order, range!.anchor, key),
      previousRange: order && keysIn(order, range!.anchor, range!.end),
    }),
  );
  if (element) {
    // Shift moves the end of the range, and any other selection starts a new one.
    setRange(element, order ? range!.anchor : key, key);
  }
}

/** The row of a collection that holds an element, but not a row of a collection inside it. */
export function findRow(
  root: HTMLElement | undefined,
  target: EventTarget | null,
): HTMLElement | undefined {
  const row = (target as Element | null)?.closest?.('[role=row][data-key]') as HTMLElement | null;
  return row && root?.contains(row) && row.closest('[data-collection]') === root ? row : undefined;
}

/** True for a text field in a row, which keeps its own keys. */
export function isField(target: HTMLElement, row: HTMLElement): boolean {
  return (
    target !== row &&
    (/^(TEXTAREA|SELECT)$/.test(target.tagName) ||
      (target instanceof HTMLInputElement &&
        !/^(checkbox|radio|button|submit|reset)$/.test(target.type)))
  );
}

/** Left and Right: through the controls of the row and back to the row. */
export function moveAcross(row: HTMLElement, target: HTMLElement, forward: boolean): void {
  const stops = [row, ...tabbables(row)];
  const at = stops.indexOf(target);
  focusItem(stops[(at + (forward ? 1 : -1) + stops.length) % stops.length]);
}

/** Tab leaves the collection: the browser moves on from its last control, or back from it. */
export function tabOut(root: HTMLElement, backward: boolean): void {
  const all = tabbables(root);
  if (backward) {
    root.focus({ preventScroll: true });
  } else if (all.length > 0) {
    all.at(-1)!.focus({ preventScroll: true });
  }
}

/** Tells an item with an action of its own to run it. Returns whether it has one. */
export function sendItemAction(item: Element): boolean {
  const acts = item.hasAttribute('data-action');
  if (acts) {
    item.dispatchEvent(new CustomEvent('itemaction', { bubbles: false }));
  }
  return acts;
}
