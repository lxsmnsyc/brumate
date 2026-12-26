// Places an overlay next to its trigger: on a side of
// the trigger, flipped to the other side when it does not fit, and kept inside the viewport.
// The overlay is `position: fixed` and placed with `top` and `left`, never with a transform, so
// the layer of an overlay is never the containing block of the overlays inside it.

/** A side of the trigger, and where the overlay lines up along it. */
export type Placement =
  | 'top'
  | 'top start'
  | 'top end'
  | 'bottom'
  | 'bottom start'
  | 'bottom end'
  | 'start'
  | 'start top'
  | 'start bottom'
  | 'end'
  | 'end top'
  | 'end bottom'
  | 'left'
  | 'left top'
  | 'left bottom'
  | 'right'
  | 'right top'
  | 'right bottom';

type Side = 'top' | 'bottom' | 'left' | 'right';
type Align = 'center' | 'start' | 'end';

/** What an overlay is placed by: an element, or a rectangle that something else measures, such as a point. */
export interface Anchor {
  getBoundingClientRect(): DOMRect;
}

/** An anchor with no size, at a point of the viewport, such as where a context menu opens. */
export function pointAnchor(x: number, y: number): Anchor {
  const rect = new DOMRect(x, y, 0, 0);
  return { getBoundingClientRect: () => rect };
}

export interface PositionOptions {
  placement: Placement;
  /** The space between the trigger and the overlay, in pixels. */
  offset: number;
  /** A shift along the side of the trigger, in pixels. */
  crossOffset: number;
  /** Flip to the other side when the overlay does not fit. */
  shouldFlip: boolean;
  /** The space that the overlay keeps from the edges of the viewport, in pixels. */
  containerPadding: number;
  direction: 'ltr' | 'rtl';
  /** Sets `max-height` to the room that is left, unless the author's CSS sets one. */
  fitHeight?: boolean;
}

export interface Position {
  top: number;
  left: number;
  /** The side of the trigger that the overlay is on, after a flip. */
  side: Side;
  /** Where the arrow points at the trigger, along the side of the overlay, in pixels. */
  arrow: number;
  /** The space that the overlay has before it reaches the edge of the viewport, in pixels. */
  maxHeight: number;
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/** The side and the alignment of a placement, with start and end read in the direction. */
export function parsePlacement(placement: Placement, direction: 'ltr' | 'rtl'): [Side, Align] {
  const [first, second] = placement.split(' ') as [string, string | undefined];
  function logical(value: string): string {
    if (value === 'start') {
      return direction === 'rtl' ? 'right' : 'left';
    }
    if (value === 'end') {
      return direction === 'rtl' ? 'left' : 'right';
    }
    return value;
  }
  const side = logical(first) as Side;
  let align: Align = 'center';
  if (second) {
    // `top start` lines up the start edges. Along a vertical side, start is the top.
    const vertical = side === 'top' || side === 'bottom';
    const value = vertical ? logical(second) : second;
    align = value === 'left' || value === 'top' ? 'start' : 'end';
  }
  return [side, align];
}

/** A length in pixels from a CSS value such as `8` or `8px`, or undefined for anything else. */
export function parseLength(value: string): number | undefined {
  const text = value.trim();
  if (!/^-?(\d+\.?\d*|\.\d+)(px)?$/.test(text)) {
    return undefined;
  }
  return Number.parseFloat(text);
}

/** The length in pixels of a custom property of the element, such as `--anchor-gap`. */
export function readLength(element: Element, name: string): number | undefined {
  return parseLength(getComputedStyle(element).getPropertyValue(name));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/** Where the overlay goes for the rectangles of its trigger and of itself. */
export function computePosition(
  trigger: DOMRect,
  overlay: { width: number; height: number },
  viewport: { width: number; height: number },
  options: PositionOptions,
): Position {
  const [wanted, align] = parsePlacement(options.placement, options.direction);
  const pad = options.containerPadding;
  const room: Record<Side, number> = {
    top: trigger.top - pad - options.offset,
    bottom: viewport.height - trigger.bottom - pad - options.offset,
    left: trigger.left - pad - options.offset,
    right: viewport.width - trigger.right - pad - options.offset,
  };
  function size(side: Side): number {
    return side === 'top' || side === 'bottom' ? overlay.height : overlay.width;
  }
  let side = wanted;
  // Flip when the other side has room and this one does not.
  if (options.shouldFlip && room[side] < size(side) && room[OPPOSITE[side]] > room[side]) {
    side = OPPOSITE[side];
  }
  const vertical = side === 'top' || side === 'bottom';
  let top: number;
  let left: number;
  if (vertical) {
    top =
      side === 'top'
        ? trigger.top - options.offset - overlay.height
        : trigger.bottom + options.offset;
    if (align === 'start') {
      left = trigger.left;
    } else if (align === 'end') {
      left = trigger.right - overlay.width;
    } else {
      left = trigger.left + trigger.width / 2 - overlay.width / 2;
    }
    left = clamp(left + options.crossOffset, pad, viewport.width - pad - overlay.width);
  } else {
    left =
      side === 'left'
        ? trigger.left - options.offset - overlay.width
        : trigger.right + options.offset;
    if (align === 'start') {
      top = trigger.top;
    } else if (align === 'end') {
      top = trigger.bottom - overlay.height;
    } else {
      top = trigger.top + trigger.height / 2 - overlay.height / 2;
    }
    top = clamp(top + options.crossOffset, pad, viewport.height - pad - overlay.height);
  }
  // The arrow points at the middle of the trigger, from the edge of the overlay. It stays on the
  // overlay, when the overlay is pushed away from the edge of the viewport.
  const arrow = vertical
    ? clamp(trigger.left + trigger.width / 2 - left, 0, overlay.width)
    : clamp(trigger.top + trigger.height / 2 - top, 0, overlay.height);
  const maxHeight = vertical ? Math.max(0, room[side]) : viewport.height - pad * 2;
  return { top, left, side, arrow, maxHeight };
}

// The `max-height` that a follower last set on an overlay, as the style read it back, and whether it
// set `overflow-y` with it. Only our own writes are kept: what the author's CSS sets can change.
const written = new WeakMap<HTMLElement, { height: string; scrolls: boolean }>();

/**
 * Keeps the overlay next to its trigger, or at a point: now, as the page scrolls or resizes, and as either of
 * them changes size. Returns the function that stops it.
 */
export function followTrigger(
  trigger: Element | Anchor,
  overlay: HTMLElement,
  options: PositionOptions,
  placed: (position: Position) => void,
): () => void {
  let frame = 0;
  const { put, stop } = keepStyle(overlay);
  // What the author's CSS sets, read once before the first write: a stylesheet rule wins over ours.
  // A rule of the browser or of a library counts as the author's.
  let asked = '';
  // Our `max-height` as the style reads it back, which may differ from the text that was written.
  let fitted = '';
  let capped: boolean | undefined;
  let scrolls = false;
  function fit(element: HTMLElement, room: number): void {
    if (capped === undefined) {
      // An overlay that opens again while it leaves still has what the last follower set. It comes
      // off before the read, so it does not count as the author's.
      const last = written.get(element);
      if (last?.height && element.style.maxHeight === last.height) {
        element.style.removeProperty('max-height');
        if (last.scrolls) {
          element.style.removeProperty('overflow-y');
        }
      }
      const computed = getComputedStyle(element);
      const height = element.style.maxHeight;
      capped = (height !== '' || computed.maxHeight !== 'none') && computed.maxHeight !== '';
      scrolls = element.style.overflow === '' && element.style.overflowY === '';
      scrolls = scrolls && ['', 'visible'].includes(computed.overflowY);
    }
    const value = `${room}px`;
    // An inline value that is not ours is the author's too.
    if (
      capped ||
      value === asked ||
      (element.style.maxHeight && element.style.maxHeight !== fitted)
    ) {
      return;
    }
    put('max-height', value);
    asked = value;
    fitted = element.style.maxHeight;
    if (scrolls) {
      put('overflow-y', 'auto');
    }
    written.set(element, { height: fitted, scrolls });
  }
  function update(): void {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const position = computePosition(
        trigger.getBoundingClientRect(),
        { width: overlay.offsetWidth, height: overlay.offsetHeight },
        {
          width: document.documentElement.clientWidth,
          height: document.documentElement.clientHeight,
        },
        options,
      );
      put('top', `${position.top}px`);
      put('left', `${position.left}px`);
      put('--trigger-width', `${trigger.getBoundingClientRect().width}px`);
      put('--available-height', `${position.maxHeight}px`);
      if (options.fitHeight) {
        fit(overlay, position.maxHeight);
      }
      placed(position);
    });
  }
  update();
  // Scrolls of any container move the trigger, so the listener is on the document, at capture.
  document.addEventListener('scroll', update, { capture: true, passive: true });
  window.addEventListener('resize', update);
  const sizes = new ResizeObserver(update);
  // A point has no size to observe.
  if (trigger instanceof Element) {
    sizes.observe(trigger);
  }
  sizes.observe(overlay);
  return () => {
    cancelAnimationFrame(frame);
    document.removeEventListener('scroll', update, { capture: true });
    window.removeEventListener('resize', update);
    sizes.disconnect();
    stop();
  };
}

/**
 * Sets properties on the style of an element, and sets them again when a new `style` attribute
 * replaces them, such as a `style` prop that changes. `stop` ends it.
 */
export function keepStyle(element: HTMLElement): {
  put: (name: string, value: string) => void;
  stop: () => void;
} {
  // Each value as written, and as the style read it back. An engine may rewrite a value, such as
  // the decimals of a length, or refuse it, so the observer compares a read with a read.
  const kept = new Map<string, [value: string, read: string]>();
  function put(name: string, value: string): void {
    element.style.setProperty(name, value);
    kept.set(name, [value, element.style.getPropertyValue(name)]);
  }
  const observer = new MutationObserver(() => {
    for (const [name, [value, read]] of kept) {
      if (element.style.getPropertyValue(name) !== read) {
        put(name, value);
      }
    }
  });
  observer.observe(element, { attributes: true, attributeFilter: ['style'] });
  return {
    put,
    stop() {
      observer.disconnect();
    },
  };
}

/**
 * Places the arrows of an overlay along its side, and keeps their `left` and `top` when a new
 * `style` attribute replaces them. `stop` ends it.
 */
export function keepArrows(overlay: HTMLElement): {
  place: (position: Position) => void;
  stop: () => void;
} {
  const kept = new Map<HTMLElement, ReturnType<typeof keepStyle>>();
  return {
    place(position) {
      overlay.dataset.placement = position.side;
      const vertical = position.side === 'top' || position.side === 'bottom';
      for (const arrow of overlay.querySelectorAll<HTMLElement>('[data-overlay-arrow]')) {
        arrow.dataset.placement = position.side;
        let keeper = kept.get(arrow);
        if (!keeper) {
          keeper = keepStyle(arrow);
          kept.set(arrow, keeper);
        }
        keeper.put('left', vertical ? `${position.arrow}px` : '');
        keeper.put('top', vertical ? '' : `${position.arrow}px`);
      }
    },
    stop() {
      for (const keeper of kept.values()) {
        keeper.stop();
      }
      kept.clear();
    },
  };
}
