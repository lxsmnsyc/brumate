import { keepStyle } from './position.ts';

// The page around an open overlay: what is inert behind it, where focus goes in it, and when a
// press outside closes it. They hide the page with `inert` in place of aria-hidden.

/**
 * Opens an overlay. It calls `taken` once the page around it is inert, which lets the next one
 * open. When another waits for it, `taken` first runs `focusEarly`, so that one gives the focus
 * back to it when it closes, and returns true. An overlay that cannot take focus yet, such as one
 * that is hidden until it enters, returns false from `focusEarly`, and keeps its turn until its
 * open has ended.
 */
type Open = (taken: (focusEarly: () => boolean) => boolean) => Promise<void> | undefined;

/** The end of the queue: it resolves once the last open has taken the page. */
let turns: Promise<unknown> = Promise.resolve();

/** How many opens have not taken the page yet. */
let opening = 0;

/** Runs an open now. The result resolves once its turn has ended. */
function takeTurn(open: Open): Promise<void> {
  return new Promise((resolve) => {
    let ended = false;
    function end(): void {
      if (!ended) {
        ended = true;
        opening -= 1;
        resolve();
      }
    }
    function taken(focusEarly: () => boolean): boolean {
      // The count holds this one too.
      const waiting = opening > 1;
      if (waiting && !focusEarly()) {
        return false;
      }
      end();
      return waiting;
    }
    // One that stops before it takes the page, or opens nothing, ends its turn too.
    const done = open(taken);
    if (done) {
      done.then(end, end);
    } else {
      end();
    }
  });
}

/**
 * Runs the open of an overlay after the ones before it have taken the page, such as one that
 * starts open on load. Two modals then stack as two opened by presses do: the later one is on top,
 * the earlier one is inert under it, and neither marks the other inert while it is still opening.
 * A turn ends before the transition of the overlay, so a slow one holds no other back, unless the
 * overlay cannot take focus until it has entered.
 */
export function queueLoad(open: Open): void {
  opening += 1;
  turns = turns.then(() => takeTurn(open)).catch(() => undefined);
}

/**
 * Runs the open of an overlay at once, such as after a press. While another has not taken the
 * page yet, such as one that the same handler opened, it is queued behind that one.
 */
export function queueOpen(open: Open): void {
  if (opening > 0) {
    queueLoad(open);
    return;
  }
  opening += 1;
  turns = takeTurn(open);
}

/** Whether the element takes text, such as an input a reader is typing in. */
export function takesText(element: Element | null): boolean {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
}

const FOCUSABLE =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), iframe, summary, [contenteditable], [tabindex]';

/** The elements inside `root` that Tab reaches, in order. */
export function tabbables(root: Element): HTMLElement[] {
  const found: HTMLElement[] = [];
  for (const element of root.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (
      element.tabIndex >= 0 &&
      !element.closest('[inert], [hidden]') &&
      (typeof element.checkVisibility !== 'function' || element.checkVisibility())
    ) {
      found.push(element);
    }
  }
  return found;
}

/**
 * Moves focus into the overlay: to the element with `autofocus`, or else to the overlay itself,
 * so a screen reader starts at its label.
 */
export function focusInto(overlay: HTMLElement): void {
  const target = overlay.querySelector<HTMLElement>('[autofocus]') ?? overlay;
  target.focus({ preventScroll: true });
}

/**
 * Keeps Tab inside the overlay. The wrapper of the handler prevents Tab, so this moves focus to
 * the next or the previous element of the overlay, and wraps at its ends.
 */
export function containTab(overlay: HTMLElement, event: KeyboardEvent): void {
  if (event.key !== 'Tab') {
    return;
  }
  const order = tabbables(overlay);
  if (order.length === 0) {
    overlay.focus({ preventScroll: true });
    return;
  }
  const at = order.indexOf(document.activeElement as HTMLElement);
  let next: HTMLElement | undefined;
  if (event.shiftKey) {
    next = at <= 0 ? order.at(-1) : order[at - 1];
  } else {
    next = at === -1 || at === order.length - 1 ? order[0] : order[at + 1];
  }
  next?.focus();
}

/**
 * Moves Tab out of a panel that sits at the end of the page, to where it would go from its
 * trigger: the next element after the trigger that is not in a layer, or the trigger for
 * Shift+Tab. Does nothing in the middle of the panel. Returns whether it moved focus.
 */
export function leaveByTab(
  panel: HTMLElement,
  trigger: Element | null,
  event: KeyboardEvent,
): boolean {
  if (event.key !== 'Tab' || !trigger) {
    return false;
  }
  const order = tabbables(panel);
  const active = document.activeElement;
  // Focus on the panel or its dialog, which Tab does not reach, is before the first element.
  const at = order.indexOf(active as HTMLElement);
  const atStart = at <= 0;
  const atEnd = order.length === 0 || at === order.length - 1;
  let next: HTMLElement | undefined;
  if (event.shiftKey) {
    if (!atStart) {
      return false;
    }
    next = trigger as HTMLElement;
  } else {
    if (!atEnd) {
      return false;
    }
    const page = tabbables(document.body);
    const from = page.indexOf(trigger as HTMLElement);
    for (let i = from + 1; i < page.length; i += 1) {
      if (!page[i]!.closest('[data-layer]')) {
        next = page[i];
        break;
      }
    }
  }
  if (!next) {
    return false;
  }
  event.preventDefault();
  next.focus();
  return true;
}

/** How many open overlays made each element inert, so the last one to close gives it back. */
const inertCounts = new Map<Element, number>();

/** True for an element that a modal leaves alone. The toasts stay usable. */
function keepsUsable(element: Element): boolean {
  return (
    element.hasAttribute('data-toast-region') ||
    /^(SCRIPT|STYLE|TEMPLATE|LINK)$/.test(element.tagName)
  );
}

/** Makes an element inert for one more overlay. An element that was inert before stays as it was. */
function addInert(element: Element, changed: Element[]): void {
  const count = inertCounts.get(element) ?? 0;
  if (count === 0 && element.hasAttribute('inert')) {
    return;
  }
  inertCounts.set(element, count + 1);
  element.setAttribute('inert', '');
  changed.push(element);
}

function removeInert(element: Element): void {
  const count = (inertCounts.get(element) ?? 1) - 1;
  if (count > 0) {
    inertCounts.set(element, count);
    return;
  }
  inertCounts.delete(element);
  element.removeAttribute('inert');
}

/**
 * Makes every element of the page inert except the layer of the overlay and the elements that
 * hold it. Each element counts the overlays that made it
 * inert, so overlays can close in any order. Elements that come into the page while it is open
 * become inert too. Returns the function that gives them back what they had.
 */
export function inertOutside(layer: Element): () => void {
  const changed: Element[] = [];
  const holders: Element[] = [];
  for (let current: Element | null = layer; current && current !== document.body;) {
    const parent: Element | null = current.parentElement;
    if (parent) {
      holders.push(parent);
    }
    for (const sibling of parent?.children ?? []) {
      if (sibling !== current && !keepsUsable(sibling)) {
        addInert(sibling, changed);
      }
    }
    current = parent;
  }
  const observer =
    typeof MutationObserver === 'function'
      ? new MutationObserver((records) => {
          for (const record of records) {
            for (const node of record.addedNodes) {
              // The layer of an overlay that opens later is above this one.
              if (
                node instanceof Element &&
                !node.contains(layer) &&
                !node.hasAttribute('data-layer') &&
                !keepsUsable(node)
              ) {
                addInert(node, changed);
              }
            }
          }
        })
      : undefined;
  for (const holder of holders) {
    observer?.observe(holder, { childList: true });
  }
  return () => {
    observer?.disconnect();
    for (const element of changed) {
      removeInert(element);
    }
  };
}

/** The layers of the overlays that close on a press outside, the topmost last. */
const dismissable: Element[] = [];

/**
 * Calls `close` on a press outside the layer, except on the trigger, which toggles the overlay
 * itself. The press is a pointerdown and a pointerup of the
 * first button, and only the topmost overlay closes. A layer holds the layers of the overlays
 * that open inside it, so a press in one of them is inside. Returns the function that stops it.
 */
export function pressOutside(
  layer: Element,
  trigger: Element | null,
  close: () => void,
): () => void {
  dismissable.push(layer);
  let started = false;
  function outside(event: PointerEvent): boolean {
    const target = event.target as Node | null;
    return (
      event.button === 0 &&
      dismissable.at(-1) === layer &&
      target !== null &&
      !layer.contains(target) &&
      !trigger?.contains(target)
    );
  }
  function down(event: PointerEvent): void {
    started = outside(event);
  }
  function up(event: PointerEvent): void {
    if (started && outside(event)) {
      close();
    }
    started = false;
  }
  // A pointer that the browser takes over, such as a touch that scrolls the page, is no press.
  function cancel(): void {
    started = false;
  }
  document.addEventListener('pointerdown', down, true);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', cancel, true);
  return () => {
    dismissable.splice(dismissable.indexOf(layer), 1);
    document.removeEventListener('pointerdown', down, true);
    document.removeEventListener('pointerup', up, true);
    document.removeEventListener('pointercancel', cancel, true);
  };
}

/**
 * Whether a node belongs to the popover group: it is inside the element of the group, such as a
 * trigger, or inside the layer of a popover of the group.
 */
export function inPopoverGroup(group: string, target: Node): boolean {
  const element = target instanceof Element ? target : target.parentElement;
  return Boolean(
    element?.closest(`[data-popover-group="${group}"], [data-popover-group-panel="${group}"]`),
  );
}

/**
 * Tells the other popovers of a group that this one opened, so they close. Returns the function
 * that stops listening for the others.
 */
export function closeOthersInGroup(group: string, layer: Element, close: () => void): () => void {
  document.dispatchEvent(new CustomEvent('brumate-popover-open', { detail: { group, layer } }));
  function listener(event: Event): void {
    const detail = (event as CustomEvent<{ group: string; layer: Element }>).detail;
    if (detail.group === group && detail.layer !== layer) {
      close();
    }
  }
  document.addEventListener('brumate-popover-open', listener);
  return () => document.removeEventListener('brumate-popover-open', listener);
}

/**
 * Calls `close` when focus moves outside the layer and the trigger, for an overlay that is not
 * modal. Focus on a node that `keeps` returns true for closes nothing, such as the trigger of
 * another popover of the group. Returns the function that stops it.
 */
export function blurOutside(
  layer: Element,
  trigger: Element | null,
  close: () => void,
  keeps?: (target: Node) => boolean,
): () => void {
  function listener(event: FocusEvent): void {
    const target = event.target as Node | null;
    if (target && !layer.contains(target) && !trigger?.contains(target) && !keeps?.(target)) {
      close();
    }
  }
  document.addEventListener('focusin', listener, true);
  return () => document.removeEventListener('focusin', listener, true);
}

/** The IDs of the layers of the overlays that close on Escape from outside, the topmost last. */
const escapable: string[] = [];

/** The functions that stop listening for Escape from outside, by the ID of the layer. */
const escapes = new Map<string, () => void>();

/**
 * Calls `close` on Escape while focus is outside the layer, for an overlay that is not modal, or
 * has not taken focus yet: when focus is on its trigger, or on nothing. Focus in a field or in
 * another layer keeps the key, and so does a key that a part used. Only the topmost such overlay
 * closes. It takes the ID of the layer, so it can start before the layer is in the page, and it
 * listens until `stopEscapeOutside` runs for the same ID.
 */
export function escapeOutside(layerId: string, trigger: Element | null, close: () => void): void {
  function escape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented || escapable.at(-1) !== layerId) {
      return;
    }
    // A layer that comes later in the page, such as a dialog or a menu, is above this one.
    const layer = document.getElementById(layerId);
    for (const other of layer ? document.querySelectorAll('[data-layer]') : []) {
      if (
        other !== layer &&
        layer!.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING
      ) {
        return;
      }
    }
    const active = document.activeElement;
    const free = !active || active === document.body;
    // The trigger can be in a layer of its own, such as a dialog. That layer is not above.
    const onTrigger =
      Boolean(trigger?.contains(active)) &&
      active?.closest('[data-layer]') === trigger?.closest('[data-layer]');
    if (free || onTrigger) {
      // This runs first, so the layer around the trigger sees a key that is used, and stays.
      event.preventDefault();
      close();
    }
  }
  // A show during a leave replaces the listener of the show before it.
  stopEscapeOutside(layerId);
  escapable.push(layerId);
  document.addEventListener('keydown', escape, true);
  escapes.set(layerId, () => {
    document.removeEventListener('keydown', escape, true);
    escapable.splice(escapable.indexOf(layerId), 1);
  });
}

export function stopEscapeOutside(layerId: string): void {
  escapes.get(layerId)?.();
  escapes.delete(layerId);
}

/** What an open overlay holds on the page, which closing gives back, by its element. */
interface Held {
  stops: (() => void)[];
  /** The element that had focus before the overlay opened. */
  returnTo: Element | null;
  /** Where the selection was, for when no element had focus, as Terracotta keeps it. */
  startPoint: HTMLElement | null;
  /** The ID of the trigger, which a trigger that rendered again keeps. */
  triggerId: string | undefined;
  /**
   * Gives focus back only from inside the overlay, for an overlay that never took focus, such as
   * a preview.
   */
  fromInside: boolean;
}

const held = new WeakMap<Element, Held>();

/**
 * Where focus should go back to, from an overlay that closed while another still made the page
 * inert. With transitions, two overlays that close in one step end one after the other, and the
 * first to end finds its target still inert. The next one to end tries these when its own fail.
 */
let orphans: HTMLElement[] = [];

/** How many overlays hold something now. Orphans are kept only while one does. */
let holding = 0;

/** The layers that gave back what they held. Their markup is about to leave the page. */
const released = new WeakSet<Element>();

/** True for an element inside a layer that already gave back what it held. */
function inReleased(element: Element): boolean {
  const layer = element.closest('[data-layer]');
  return layer !== null && released.has(layer);
}

/** Finds the element that can take focus back among the candidates, and gives it focus. */
function focusBack(candidates: (Element | null | undefined)[]): boolean {
  for (const candidate of candidates) {
    if (canFocus(candidate) && !inReleased(candidate)) {
      candidate.focus({ preventScroll: true });
      return true;
    }
  }
  return false;
}

/** The element of the selection, which Tab moves on from when no element has focus. */
function selectionPoint(): HTMLElement | null {
  const node = window.getSelection()?.focusNode;
  // The focus of a selection is a text node, or an element when the selection ends between nodes.
  return node instanceof HTMLElement ? node : (node?.parentElement ?? null);
}

/**
 * Makes `element` the point that the next Tab moves on from, without leaving focus on it: it
 * takes focus for a moment, as Terracotta does.
 */
function setStartPoint(element: HTMLElement): void {
  const tabindex = element.getAttribute('tabindex');
  element.setAttribute('tabindex', '-1');
  element.focus({ preventScroll: true });
  element.blur();
  if (tabindex === null) {
    element.removeAttribute('tabindex');
  } else {
    element.setAttribute('tabindex', tabindex);
  }
}

/** True for an element that can take focus back: in the page, and not inert or disabled. */
function canFocus(element: Element | null | undefined): element is HTMLElement {
  return (
    element instanceof HTMLElement &&
    element !== document.body &&
    element.isConnected &&
    !element.closest('[inert]') &&
    !(element as HTMLButtonElement).disabled
  );
}

/**
 * Keeps what an open overlay holds: the functions that stop what it started, and where focus
 * was before it opened. An overlay that shows again while it is open first gives back what it
 * held, so the page that it made inert is not taken as the page before it opened. It keeps
 * where focus was before the first.
 */
export function hold(
  overlay: Element,
  stops: (() => void)[],
  returnTo: Element | null,
  triggerId?: string,
  fromInside = false,
): void {
  const before = held.get(overlay);
  if (!before) {
    holding += 1;
  }
  for (const stop of before?.stops ?? []) {
    stop();
  }
  held.set(
    overlay,
    before
      ? { ...before, stops, triggerId }
      : { stops, returnTo, startPoint: selectionPoint(), triggerId, fromInside },
  );
}

/**
 * Gives back what an open overlay held. Focus goes back when it is still in the overlay's layer
 * or nowhere, so a closing overlay never takes it from where the user just put it. It goes to
 * the element that had it before the overlay opened, or else to the trigger, found again by its
 * ID, or else Tab moves on from where the selection was.
 */
export function release(overlay: Element, layer: Element | undefined): void {
  release_(overlay, layer);
  // No overlay is left to take a kept target, such as one that an app made inert itself.
  if (holding <= 0) {
    holding = 0;
    orphans = [];
  }
}

function release_(overlay: Element, layer: Element | undefined): void {
  const entry = held.get(overlay);
  if (!entry) {
    return;
  }
  held.delete(overlay);
  holding -= 1;
  if (layer) {
    released.add(layer);
  }
  for (const stop of entry.stops) {
    stop();
  }
  const waiting = orphans;
  orphans = [];
  const active = document.activeElement;
  if (active && active !== document.body && !layer?.contains(active) && active.isConnected) {
    return;
  }
  if (entry.fromInside && !(active && layer?.contains(active))) {
    return;
  }
  const trigger = entry.triggerId ? document.getElementById(entry.triggerId) : null;
  if (focusBack([entry.returnTo, trigger])) {
    return;
  }
  if (focusBack(waiting)) {
    return;
  }
  // The target is in the page but inert, because an overlay above or beside this one has not
  // given the page back yet. The one that does tries it.
  orphans.push(...waiting);
  for (const target of [entry.returnTo, trigger]) {
    if (target instanceof HTMLElement && target.isConnected && target.closest('[inert]')) {
      orphans.push(target);
      break;
    }
  }
  if (entry.startPoint?.isConnected) {
    setStartPoint(entry.startPoint);
  }
}

/**
 * Keeps focus in a modal overlay. Focus that
 * lands outside its layer, or on nothing, such as when the focused element is removed, goes
 * back to the last element that had focus in the layer, or to the overlay. Returns the
 * function that stops it.
 */
export function keepFocus(layer: Element, overlay: HTMLElement): () => void {
  let last: HTMLElement = overlay;
  function back(): void {
    (last.isConnected && !last.closest('[inert]') ? last : overlay).focus({ preventScroll: true });
  }
  function focusIn(event: FocusEvent): void {
    const target = event.target as HTMLElement;
    if (layer.contains(target)) {
      last = target;
    } else if (layer.closest('[inert]')) {
      // Another overlay opened above this one and made it inert, so focus belongs to that one.
    } else if (!target.closest?.('[data-toast-region]')) {
      back();
    }
  }
  // Focus that leaves for nothing fires no focusin, so the next frame checks where it went.
  let frame = 0;
  function focusOut(event: FocusEvent): void {
    if (event.relatedTarget === null) {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const active = document.activeElement;
        if (!active || active === document.body) {
          back();
        }
      });
    }
  }
  document.addEventListener('focusin', focusIn);
  layer.addEventListener('focusout', focusOut as EventListener);
  return () => {
    cancelAnimationFrame(frame);
    document.removeEventListener('focusin', focusIn);
    layer.removeEventListener('focusout', focusOut as EventListener);
  };
}

/** How many open overlays lock the scroll of the page. */
let scrollLocks = 0;
let unlockScroll: (() => void) | undefined;

/**
 * Stops the page from scrolling while a modal overlay is open. The root gets `overflow: hidden`,
 * and a padding as wide as the scrollbar that it hid, so the page does not move sideways. Nested
 * overlays share one lock. Returns the function that gives it back.
 */
export function lockScroll(): () => void {
  if (scrollLocks++ === 0) {
    const root = document.documentElement;
    const { overflow, paddingRight } = root.style;
    const scrollbar = window.innerWidth - root.clientWidth;
    // A root with `scrollbar-gutter: stable` keeps the space of the scrollbar itself.
    const gutter = getComputedStyle(root).scrollbarGutter?.startsWith('stable');
    if (scrollbar > 0 && !gutter) {
      const padding = Number.parseFloat(getComputedStyle(root).paddingRight) || 0;
      root.style.paddingRight = `${padding + scrollbar}px`;
    }
    root.style.overflow = 'hidden';
    unlockScroll = () => {
      root.style.overflow = overflow;
      root.style.paddingRight = paddingRight;
    };
  }
  let locked = true;
  return () => {
    if (locked) {
      locked = false;
      if (--scrollLocks === 0) {
        unlockScroll?.();
        unlockScroll = undefined;
      }
    }
  };
}

/**
 * Keeps `--visual-viewport-height` on the element, the height of the part of the page in view,
 * which a keyboard on the screen makes smaller. Returns the function that stops it.
 */
export function followViewport(element: HTMLElement): () => void {
  const viewport = window.visualViewport;
  const { put, stop } = keepStyle(element);
  function update(): void {
    put(
      '--visual-viewport-height',
      `${viewport?.height ?? document.documentElement.clientHeight}px`,
    );
  }
  update();
  viewport?.addEventListener('resize', update);
  window.addEventListener('resize', update);
  return () => {
    viewport?.removeEventListener('resize', update);
    window.removeEventListener('resize', update);
    stop();
  };
}
