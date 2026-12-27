// The tests of the placement of overlays.
import { afterEach, expect, it, vi } from 'vitest';
import {
  computePosition,
  followTrigger,
  keepStyle,
  parseLength,
  parsePlacement,
  readLength,
  type Anchor,
} from '../src/position.ts';

const trigger = { top: 100, bottom: 130, left: 200, right: 280, width: 80, height: 30 } as DOMRect;
const overlay = { width: 120, height: 60 };
const viewport = { width: 1000, height: 800 };
const options = {
  placement: 'bottom' as const,
  offset: 8,
  crossOffset: 0,
  shouldFlip: true,
  containerPadding: 12,
  direction: 'ltr' as const,
};

// followTrigger in the DOM: the max-height that it sets.
const stops: (() => void)[] = [];
async function follow(
  setup: (overlay: HTMLElement) => void,
  anchor: Element | Anchor = document.createElement('button'),
  offset = options.offset,
): Promise<HTMLElement> {
  const overlay = document.createElement('div');
  setup(overlay);
  document.body.append(overlay);
  if (anchor instanceof Element) {
    document.body.append(anchor);
    stops.push(() => anchor.remove());
  }
  const stop = followTrigger(anchor, overlay, { ...options, offset, fitHeight: true }, () => {});
  stops.push(stop, () => overlay.remove());
  await frames();
  return overlay;
}
// The placement runs in a frame.
async function frames(): Promise<void> {
  await new Promise((resolve) => requestAnimationFrame(resolve));
  await new Promise((resolve) => requestAnimationFrame(resolve));
}
afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
  for (const sheet of document.querySelectorAll('style')) {
    sheet.remove();
  }
});

it('places the overlay below the trigger, centered, with the offset', () => {
  const position = computePosition(trigger, overlay, viewport, options);
  expect(position.side).toBe('bottom');
  expect(position.top).toBe(138);
  expect(position.left).toBe(180);
  // The arrow points at the middle of the trigger.
  expect(position.arrow).toBe(60);
});

it('lines up the start or the end edges, and reads start and end in the direction', () => {
  expect(
    computePosition(trigger, overlay, viewport, { ...options, placement: 'bottom start' }).left,
  ).toBe(200);
  expect(
    computePosition(trigger, overlay, viewport, { ...options, placement: 'bottom end' }).left,
  ).toBe(160);
  expect(parsePlacement('start', 'rtl')).toEqual(['right', 'center']);
  expect(parsePlacement('bottom start', 'rtl')).toEqual(['bottom', 'end']);
  expect(parsePlacement('end top', 'ltr')).toEqual(['right', 'start']);
});

it('flips to the other side when the overlay does not fit', () => {
  const low = { ...trigger, top: 740, bottom: 770 } as DOMRect;
  const position = computePosition(low, overlay, viewport, options);
  expect(position.side).toBe('top');
  expect(position.top).toBe(740 - 8 - 60);
  expect(computePosition(low, overlay, viewport, { ...options, shouldFlip: false }).side).toBe(
    'bottom',
  );
});

it('keeps the overlay inside the viewport, with the padding', () => {
  const edge = { ...trigger, left: 0, right: 40, width: 40 } as DOMRect;
  expect(computePosition(edge, overlay, viewport, options).left).toBe(12);
});

it('places the overlay beside the trigger for a side placement', () => {
  const position = computePosition(trigger, overlay, viewport, { ...options, placement: 'right' });
  expect(position.side).toBe('right');
  expect(position.left).toBe(288);
  expect(position.top).toBe(85);
});

it('keeps the arrow on the overlay when the overlay is pushed from the edge', () => {
  // A trigger at the left edge: the overlay is pushed right, past the middle of the trigger.
  const edge = { top: 100, bottom: 130, left: -40, right: 0, width: 40, height: 30 } as DOMRect;
  const position = computePosition(edge, overlay, viewport, options);
  expect(position.left).toBe(12);
  expect(position.arrow).toBe(0);
});

it('reads a length in pixels from a custom property value', () => {
  expect(parseLength('8')).toBe(8);
  expect(parseLength(' 4px ')).toBe(4);
  expect(parseLength('-2.5px')).toBe(-2.5);
  expect(parseLength('')).toBeUndefined();
  expect(parseLength('1rem')).toBeUndefined();
});

it('sets max-height to the room that is left', async () => {
  const overlay = await follow(() => {});
  expect(overlay.style.getPropertyValue('--available-height')).not.toBe('');
  expect(overlay.style.maxHeight).toBe(overlay.style.getPropertyValue('--available-height'));
  expect(overlay.style.overflowY).toBe('auto');
});

it('keeps a max-height that the author sets inline', async () => {
  const overlay = await follow((element) => {
    element.style.maxHeight = '50px';
  });
  expect(overlay.style.maxHeight).toBe('50px');
});

it('leaves a max-height of the author stylesheet to win', async () => {
  const sheet = document.createElement('style');
  sheet.textContent = '.limited { max-height: 40px }';
  document.head.append(sheet);
  const overlay = await follow((element) => {
    element.className = 'limited';
  });
  expect(overlay.style.maxHeight).toBe('');
});

it('reads the anchor lengths from custom properties', () => {
  const element = document.createElement('div');
  element.style.setProperty('--anchor-gap', '4px');
  document.body.append(element);
  expect(readLength(element, '--anchor-gap')).toBe(4);
  expect(readLength(element, '--anchor-offset')).toBeUndefined();
  element.remove();
});

it('keeps an overflow that the author sets', async () => {
  const overlay = await follow((element) => {
    element.style.overflow = 'hidden';
  });
  expect(overlay.style.maxHeight).not.toBe('');
  expect(overlay.style.overflowY).toBe('');
});

it('puts max-height and overflow back when a new style replaces them', async () => {
  const overlay = await follow(() => {});
  const height = overlay.style.maxHeight;
  expect(height).not.toBe('');
  overlay.style.cssText = 'color: red';
  // The observer runs after the change, as a microtask.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(overlay.style.maxHeight).toBe(height);
  expect(overlay.style.overflowY).toBe('auto');
});

// The style of an engine that reads a value back differently from the written text. `read` returns
// what the style keeps for a value, or undefined when it refuses it. Every write makes a mutation
// record, also one that changes nothing or is refused. That is stricter than Chromium 111, which
// makes no record for a refused write. After 20 writes the style ignores them, so a loop ends and
// the test fails on the count.
function mockStyle(element: HTMLElement, read: (value: string) => string | undefined) {
  const style = element.style;
  const set = style.setProperty.bind(style);
  const writes = vi.fn<() => void>();
  vi.spyOn(style, 'setProperty').mockImplementation((name, value) => {
    writes();
    if (writes.mock.calls.length > 20) {
      return;
    }
    const stored = read(value as string);
    if (stored !== undefined) {
      set(name, stored);
    }
    element.setAttribute('style', element.getAttribute('style') ?? '');
  });
  return writes;
}

// keepStyle on such a style.
function keep(read: (value: string) => string | undefined) {
  const element = document.createElement('div');
  const writes = mockStyle(element, read);
  document.body.append(element);
  const keeper = keepStyle(element);
  stops.push(keeper.stop, () => element.remove());
  return { element, put: keeper.put, writes };
}

// The observer runs as a microtask, again for each write that it makes.
function settle(): Promise<unknown> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

// Chromium 111 keeps three decimals of a length in a custom property.
function shorten(value: string): string {
  return value.replace(/[\d.]+(?=px)/, (digits) =>
    String(Math.round(Number(digits) * 1000) / 1000),
  );
}

it('keeps a value that the engine rewrites, with one write for each change', async () => {
  const { element, put, writes } = keep(shorten);
  put('--available-height', '123.45678901px');
  await settle();
  expect(writes).toHaveBeenCalledTimes(1);
  // A new attribute without the property.
  element.setAttribute('style', 'color: red');
  await settle();
  expect(writes).toHaveBeenCalledTimes(2);
  expect(element.style.getPropertyValue('--available-height')).toBe('123.457px');
  // A new attribute with the text as it was written.
  element.setAttribute('style', '--available-height: 123.45678901px');
  await settle();
  expect(writes).toHaveBeenCalledTimes(3);
  expect(element.style.getPropertyValue('--available-height')).toBe('123.457px');
});

it('does not write a refused value again and again', async () => {
  const { element, put, writes } = keep((value) => (value === 'NaNpx' ? undefined : value));
  put('top', 'NaNpx');
  await settle();
  expect(writes).toHaveBeenCalledTimes(1);
  // A refused value after a kept one: the style still reads the kept one.
  put('left', '4px');
  put('left', 'NaNpx');
  await settle();
  expect(writes).toHaveBeenCalledTimes(3);
  // A new attribute drops `left`, and the refused value cannot put it back.
  element.setAttribute('style', 'color: red');
  await settle();
  expect(writes).toHaveBeenCalledTimes(4);
  expect(element.style.getPropertyValue('left')).toBe('');
});

// A trigger with fractions of a pixel, which a test moves.
function movingAnchor(): { anchor: Anchor; move: (top: number) => Promise<void> } {
  let top = 100.3125;
  return {
    anchor: {
      getBoundingClientRect: () =>
        ({ top, bottom: top + 30, left: 200, right: 280, width: 80, height: 30 }) as DOMRect,
    },
    async move(next) {
      top = next;
      window.dispatchEvent(new Event('resize'));
      await frames();
    },
  };
}

it('sets max-height again when the engine rewrote the last one', async () => {
  const { anchor, move } = movingAnchor();
  const overlay = await follow((element) => mockStyle(element, shorten), anchor, 8.123456);
  // Above the trigger: its top, less the padding of 12 and the offset.
  expect(overlay.style.maxHeight).toBe('80.189px');
  await move(300.3125);
  expect(overlay.style.maxHeight).toBe('280.189px');
});

it('keeps a max-height of the author that the engine rewrites', async () => {
  const { anchor, move } = movingAnchor();
  const overlay = await follow(
    (element) => {
      mockStyle(element, shorten);
      element.style.setProperty('max-height', '50.123456px');
    },
    anchor,
    8.123456,
  );
  await move(300.3125);
  expect(overlay.style.maxHeight).toBe('50.123px');
});

it('sets max-height when the engine refused the one of the author', async () => {
  const overlay = await follow((element) => {
    mockStyle(element, (value) => (value === 'bogus' ? undefined : shorten(value)));
    element.style.setProperty('max-height', 'bogus');
  }, movingAnchor().anchor);
  expect(overlay.style.maxHeight).not.toBe('');
});

it('keeps an inline max-height of the author for a second follower on the element', async () => {
  const { anchor, move } = movingAnchor();
  const overlay = await follow((element) => {
    element.style.maxHeight = '50px';
  }, anchor);
  // Two followers would write over each other, so the first one stops, as `hold` stops it.
  stops.shift()!();
  stops.push(followTrigger(anchor, overlay, { ...options, fitHeight: true }, () => {}));
  await move(300);
  expect(overlay.style.maxHeight).toBe('50px');
});

it('writes nothing after it stops, also for a change that was waiting', async () => {
  const overlay = await follow(() => {}, movingAnchor().anchor);
  // The record of this change waits for the observer when the follower stops.
  overlay.style.cssText = 'color: red';
  stops.shift()!();
  await settle();
  expect(overlay.style.cssText).toBe('color: red;');
});
