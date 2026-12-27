// The tests of ModalOverlay, Modal and Sheet.
import { afterEach, expect, it, vi } from 'vitest';
import { mount } from 'virtual:brumate/testing';
import { hold, inertOutside, lockScroll, release } from '../src/overlay.ts';
import Modals from './fixtures/modals.brm?brumate-server';
import { holdFrames, pointer, press, pressWith, watchEscapes } from './interact.ts';

let unmount: (() => void) | undefined;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  unmount?.();
  // A portal renders outside the mounted container, which unmount removes.
  for (const layer of document.querySelectorAll('[data-layer]')) {
    layer.remove();
  }
  for (const element of document.querySelectorAll('[inert]')) {
    element.removeAttribute('inert');
  }
  document.documentElement.removeAttribute('style');
});

async function modals() {
  const page = await mount(Modals, {});
  unmount = page.unmount;
  return page;
}

const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const root = document.documentElement;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function open(page: Awaited<ReturnType<typeof modals>>) {
  pressWith(page.get('.trigger'));
  await page.waitFor(() => expect(document.activeElement).toBe(find('.dialog')));
}

it('renders nothing while it is closed, and links its trigger', async () => {
  const page = await modals();
  expect(page.get('.trigger').hasAttribute('aria-haspopup')).toBe(false);
  expect(find('.overlay')).toBeNull();
  expect(find('.modal')).toBeNull();
});

it('covers the page at the end of <body>, locks it, and gives it back', async () => {
  const page = await modals();
  await open(page);
  const overlay = find('.overlay')!;
  expect(overlay.closest('[data-layer]')!.parentElement).toBe(document.body);
  expect(overlay.style.position).toBe('fixed');
  expect(overlay.style.getPropertyValue('--visual-viewport-height')).toMatch(/px$/);
  expect(page.get('.trigger').getAttribute('aria-controls')).toBe(overlay.id);
  expect(find('.modal')!.parentElement).toBe(overlay);
  expect(find('.dialog')!.getAttribute('aria-labelledby')).toBe(find('.dialog h3')!.id);
  // The page is inert, and does not scroll.
  expect(page.get('.page').closest('[inert]')).not.toBeNull();
  expect(root.style.overflow).toBe('hidden');
  pressWith(find('.close')!);
  await page.waitFor(() => expect(find('.overlay')).toBeNull());
  expect(page.get('.page').closest('[inert]')).toBeNull();
  expect(root.style.overflow).toBe('');
  expect(document.activeElement).toBe(page.get('.trigger'));
  await page.waitFor(() => expect(page.text('.state')).toBe('false false'));
});

it('closes on Escape, unless isKeyboardDismissDisabled', async () => {
  const page = await modals();
  await open(page);
  press('Escape', find('.dialog')!);
  await page.waitFor(() => expect(find('.overlay')).toBeNull());
  pressWith(page.get('.alert-trigger'));
  await page.waitFor(() => expect(document.activeElement).toBe(find('.alert-dialog')));
  press('Escape', find('.alert-dialog')!);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(find('.alert')).not.toBeNull();
  pressWith(find('.alert-close')!);
  await page.waitFor(() => expect(find('.alert')).toBeNull());
});

it('closes on a press on the overlay only with isDismissable', async () => {
  const page = await modals();
  await open(page);
  const overlay = find('.overlay')!;
  pointer('pointerdown', overlay);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(find('.overlay')).not.toBeNull();
  press('Escape', find('.dialog')!);
  await page.waitFor(() => expect(find('.overlay')).toBeNull());
  // A Modal on its own renders its overlay.
  pressWith(page.get('.light-trigger'));
  await page.waitFor(() => expect(document.activeElement).toBe(find('.light-dialog')));
  const lightOverlay = find('.light')!.parentElement!;
  expect(lightOverlay.hasAttribute('data-modal-overlay')).toBe(true);
  // A press in the Modal is not outside.
  pointer('pointerdown', find('.light-dialog')!);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(find('.light')).not.toBeNull();
  // A right click on the overlay closes nothing. A press of the first button does.
  pointer('pointerdown', lightOverlay, { button: 2 });
  pointer('pointerup', lightOverlay, { button: 2 });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(find('.light')).not.toBeNull();
  pointer('pointerdown', lightOverlay);
  pointer('pointerup', lightOverlay);
  await page.waitFor(() => expect(find('.light')).toBeNull());
});

it('opens a Modal inside a Modal as an overlay of its own, which Escape closes alone', async () => {
  const page = await modals();
  await open(page);
  // The inner Modal renders nothing until its trigger opens it.
  expect(find('.deep')).toBeNull();
  pressWith(find('.deep-trigger')!);
  await page.waitFor(() => expect(document.activeElement).toBe(find('.deep-dialog')));
  expect(find('.deep')!.parentElement!.hasAttribute('data-modal-overlay')).toBe(true);
  // The outer Modal is inert behind it.
  expect(find('.modal')!.closest('[inert]')).not.toBeNull();
  press('Escape', find('.deep-dialog')!);
  await page.waitFor(() => expect(find('.deep')).toBeNull());
  expect(find('.modal')).not.toBeNull();
  expect(find('.modal')!.closest('[inert]')).toBeNull();
});

it('opens a Modal inside a Modal on its own as an overlay of its own', async () => {
  const page = await modals();
  pressWith(page.get('.light-trigger'));
  await page.waitFor(() => expect(document.activeElement).toBe(find('.light-dialog')));
  expect(find('.lower')).toBeNull();
  pressWith(find('.lower-trigger')!);
  await page.waitFor(() => expect(document.activeElement).toBe(find('.lower-dialog')));
  expect(find('.lower')!.parentElement!.hasAttribute('data-modal-overlay')).toBe(true);
  press('Escape', find('.lower-dialog')!);
  await page.waitFor(() => expect(find('.lower')).toBeNull());
  expect(find('.light')).not.toBeNull();
});

it('gives the page back when an open Modal leaves the page', async () => {
  const page = await modals();
  await open(page);
  await page.waitFor(() => expect(page.get('.page').closest('[inert]')).not.toBeNull());
  // The page renders the DialogTrigger no longer, as on a route change.
  page.get('.remove').click();
  await page.waitFor(() => expect(find('.overlay')).toBeNull());
  await page.waitFor(() => expect(page.get('.page').closest('[inert]')).toBeNull());
  expect(document.documentElement.style.overflow).toBe('');
});

it('gives the page back when the page unmounts with a Modal open', async () => {
  const page = await modals();
  await open(page);
  expect(root.style.overflow).toBe('hidden');
  // A client navigation disposes the page, then removes its markup.
  page.unmount();
  unmount = undefined;
  // The core forgets the scopes of the mount a moment later.
  await page.waitFor(() => expect(find('[data-layer]')).toBeNull());
  expect(document.querySelector('[inert]')).toBeNull();
  expect(root.style.overflow).toBe('');
});

it('keeps Tab inside', async () => {
  const page = await modals();
  await open(page);
  const close = find('.close')!;
  close.focus();
  const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  close.dispatchEvent(tab);
  expect(tab.defaultPrevented).toBe(true);
  await page.waitFor(() => expect(document.activeElement).toBe(find('.name')));
});

it('opens a popover in its layer, which Escape closes alone', async () => {
  const page = await modals();
  await open(page);
  pressWith(find('.inner-trigger')!);
  await page.waitFor(() => expect(document.activeElement).toBe(find('.inner-dialog')));
  const layer = find('.overlay')!.closest('[data-layer]')!;
  expect(
    find('.inner-popover')!.closest('[data-layer]')!.parentElement?.closest('[data-layer]'),
  ).toBe(layer);
  // The popover is not inert, and a press in it is not on the overlay.
  expect(find('.inner-button')!.closest('[inert]')).toBeNull();
  pointer('pointerdown', find('.inner-button')!);
  press('Escape', find('.inner-dialog')!);
  await page.waitFor(() => expect(find('.inner-popover')).toBeNull());
  expect(find('.overlay')).not.toBeNull();
  expect(root.style.overflow).toBe('hidden');
});

it('runs the steps of a transition on the overlay', async () => {
  const page = await modals();
  const flags: string[] = [];
  new MutationObserver(() => {
    const overlay = find('.alert')?.parentElement;
    if (overlay) {
      flags.push(
        ['data-closed', 'data-enter', 'data-leave', 'inert']
          .filter((name) => overlay.hasAttribute(name))
          .join(' '),
      );
    }
  }).observe(document.body, { attributes: true, childList: true, subtree: true });
  pressWith(page.get('.alert-trigger'));
  await page.waitFor(() => expect(document.activeElement).toBe(find('.alert-dialog')));
  expect(flags).toContain('data-closed data-enter');
  pressWith(find('.alert-close')!);
  await page.waitFor(() => expect(find('.alert')).toBeNull());
  expect(flags.some((step) => step.includes('data-leave') && step.includes('inert'))).toBe(true);
});

it('opens a Sheet from its own state, on the start side, and closes it on a press outside', async () => {
  const page = await modals();
  page.get('.sheet-trigger').click();
  await page.waitFor(() => expect(document.activeElement).toBe(find('.sheet-dialog')));
  const sheet = find('.sheet')!;
  expect(sheet.hasAttribute('data-sheet')).toBe(true);
  expect(sheet.getAttribute('data-side')).toBe('left');
  await page.waitFor(() => expect(page.text('.state')).toBe('false true'));
  pointer('pointerdown', sheet.parentElement!);
  pointer('pointerup', sheet.parentElement!);
  await page.waitFor(() => expect(find('.sheet')).toBeNull());
  await page.waitFor(() => expect(page.text('.state')).toBe('false false'));
});

it('shares one lock of the scroll between nested overlays', () => {
  root.style.overflow = 'auto';
  const first = lockScroll();
  const second = lockScroll();
  expect(root.style.overflow).toBe('hidden');
  first();
  first();
  expect(root.style.overflow).toBe('hidden');
  second();
  expect(root.style.overflow).toBe('auto');
});

it('pads the root by the width of the scrollbar that the lock hides', () => {
  // The root shows a scrollbar 15 pixels wide.
  Object.defineProperty(root, 'clientWidth', {
    configurable: true,
    get: () => window.innerWidth - 15,
  });
  try {
    const unlock = lockScroll();
    expect(root.style.paddingRight).toBe('15px');
    unlock();
    expect(root.style.paddingRight).toBe('');
  } finally {
    delete (root as unknown as Record<string, unknown>).clientWidth;
  }
});

it('keeps the page inert until the last of two overlays gives it back, in any order', async () => {
  const { inertOutside } = await import('../src/overlay.ts');
  const main = document.createElement('main');
  const first = document.createElement('div');
  const second = document.createElement('div');
  document.body.append(main, first, second);
  const giveFirst = inertOutside(first);
  const giveSecond = inertOutside(second);
  // The first overlay gives the page back while the second is still open.
  giveFirst();
  expect(main.hasAttribute('inert')).toBe(true);
  expect(first.hasAttribute('inert')).toBe(true);
  // An element that comes into the page while an overlay is open is inert too.
  const late = document.createElement('aside');
  document.body.append(late);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(late.hasAttribute('inert')).toBe(true);
  giveSecond();
  expect(main.hasAttribute('inert')).toBe(false);
  expect(late.hasAttribute('inert')).toBe(false);
  main.remove();
  first.remove();
  second.remove();
  late.remove();
});

it('reports a close once while the overlay leaves', async () => {
  const page = await modals();
  pressWith(page.get('.own-trigger'));
  await page.waitFor(() => expect(find('.own-overlay')).not.toBeNull());
  const overlay = find('.own-overlay')!;
  // The second key comes before the leave ends.
  press('Escape', overlay);
  press('Escape', overlay);
  await page.waitFor(() => expect(find('.own-overlay')).toBeNull());
  expect(page.text('.changes')).toBe('1');
});

it('gives focus back to the first button when the outer modal ends before the inner one', () => {
  // With a transition, two modals that close in one step end one after the other.
  document.body.innerHTML = `
    <main><button id="edit">Edit</button></main>
    <div id="outer-layer" data-layer><div id="outer"><button id="cancel">Cancel</button></div></div>
    <div id="inner-layer" data-layer><div id="inner"><button id="discard">Discard</button></div></div>`;
  const edit = document.getElementById('edit')!;
  const cancel = document.getElementById('cancel')!;
  const outer = document.getElementById('outer')!;
  const inner = document.getElementById('inner')!;
  const outerLayer = document.getElementById('outer-layer')!;
  const innerLayer = document.getElementById('inner-layer')!;
  edit.focus();
  hold(outer, [inertOutside(outerLayer)], edit, 'edit');
  cancel.focus();
  // The inner modal makes the page and the outer one inert.
  hold(inner, [inertOutside(innerLayer)], cancel, 'cancel');
  document.getElementById('discard')!.focus();
  // Both leave, and focus is lost.
  (document.activeElement as HTMLElement).blur();
  release(outer, outerLayer);
  expect(document.activeElement).toBe(document.body);
  // The inner modal ends last. Its own target is in the outer layer, which is about to leave, so
  // the first button gets focus.
  release(inner, innerLayer);
  expect(document.activeElement).toBe(edit);
  document.body.innerHTML = '';
});

it('does not focus a kept target in a later release when the target was inert for another reason', () => {
  document.body.innerHTML = `
    <main id="app" inert><button id="edit">Edit</button></main>
    <button id="other">Other</button>
    <div id="a-layer" data-layer><div id="a"><button id="a-button">A</button></div></div>
    <div id="b-layer" data-layer><div id="b"><button id="b-button">B</button></div></div>`;
  const edit = document.getElementById('edit')!;
  const a = document.getElementById('a')!;
  const b = document.getElementById('b')!;
  hold(a, [], edit, 'edit');
  document.getElementById('a-button')!.focus();
  (document.activeElement as HTMLElement).blur();
  // The target is inert by the app, so it is kept, and no overlay is left to take it.
  release(a, document.getElementById('a-layer')!);
  document.getElementById('app')!.removeAttribute('inert');
  hold(b, [], null, undefined);
  release(b, document.getElementById('b-layer')!);
  expect(document.activeElement).not.toBe(edit);
  document.body.innerHTML = '';
});

/** Opens an overlay with every frame held back, so it is in the page and has not taken focus. */
async function openUnframed(
  page: Awaited<ReturnType<typeof modals>>,
  trigger: HTMLElement,
  panel: string,
) {
  const runFrames = holdFrames();
  trigger.focus();
  pressWith(trigger);
  await page.waitFor(() => expect(find(panel)).not.toBeNull());
  return runFrames;
}

for (const [kind, name, panel] of [
  ['a modal', 'trigger', '.modal'],
  ['a sheet', 'sheet-trigger', '.sheet'],
  ['a modal with its own isOpen', 'own-trigger', '.own-modal'],
] as const) {
  it(`closes ${kind} on Escape before it takes focus`, async () => {
    const page = await modals();
    const escapes = watchEscapes();
    const trigger = page.get(`.${name}`);
    const runFrames = await openUnframed(page, trigger, panel);
    press('Escape', trigger);
    await runFrames();
    await page.waitFor(() => expect(find(panel)).toBeNull());
    expect(escapes.size).toBe(0);
  });
}

it('stays open on Escape before it takes focus, with isKeyboardDismissDisabled', async () => {
  const page = await modals();
  const escapes = watchEscapes();
  const trigger = page.get('.alert-trigger');
  const runFrames = await openUnframed(page, trigger, '.alert');
  press('Escape', trigger);
  await runFrames();
  await page.waitFor(() => expect(document.activeElement).toBe(find('.alert-dialog')));
  expect(escapes.size).toBe(0);
});

for (const [around, opener, name, panel] of [
  ['a modal', '.light-trigger', '.lower-trigger', '.lower'],
  ['a popover', '.host-trigger', '.over-trigger', '.over'],
] as const) {
  it(`closes only the modal inside ${around} on Escape before it takes focus`, async () => {
    const page = await modals();
    pressWith(page.get(opener));
    await page.waitFor(() => expect(find(name)).not.toBeNull());
    await page.waitFor(() => expect(document.activeElement?.closest('[data-layer]')).toBeTruthy());
    const runFrames = await openUnframed(page, find(name)!, panel);
    press('Escape', find(name)!);
    await runFrames();
    await page.waitFor(() => expect(find(panel)).toBeNull());
    expect(find(name)).not.toBeNull();
  });
}

it('keeps what is around an alert dialog open on Escape before it takes focus', async () => {
  const page = await modals();
  pressWith(page.get('.host-trigger'));
  await page.waitFor(() => expect(document.activeElement).toBe(find('.host-dialog')));
  const trigger = find('.warn-trigger')!;
  const runFrames = await openUnframed(page, trigger, '.warn');
  press('Escape', trigger);
  await runFrames();
  await page.waitFor(() => expect(document.activeElement).toBe(find('.warn-dialog')));
  expect(find('.host')).not.toBeNull();
});

it('keeps no Escape listener once a modal that is opening leaves the page', async () => {
  const page = await modals();
  const escapes = watchEscapes();
  const runFrames = await openUnframed(page, page.get('.trigger'), '.modal');
  expect(escapes.size).toBe(1);
  page.get('.remove').click();
  await page.waitFor(() => expect(find('.modal')).toBeNull());
  await runFrames();
  expect(escapes.size).toBe(0);
});

for (const [kind, name, panel] of [
  ['modal', '.slow-trigger', '.slow'],
  ['popover', '.soft-trigger', '.soft'],
] as const) {
  it(`passes a second Escape on while a ${kind} that never took focus still leaves`, async () => {
    const page = await modals();
    pressWith(page.get('.host-trigger'));
    await page.waitFor(() => expect(document.activeElement).toBe(find('.host-dialog')));
    const trigger = find(name)!;
    const runFrames = await openUnframed(page, trigger, panel);
    press('Escape', trigger);
    await wait(20);
    // The first one closed only the inner overlay, which waits for a frame to leave.
    expect(find(panel)).not.toBeNull();
    expect(find('.host')).not.toBeNull();
    press('Escape', trigger);
    await runFrames();
    await page.waitFor(() => expect(find('.host')).toBeNull());
  });
}

it('makes a TransitionChild wait for the modal to enter again after it closed', async () => {
  const page = await modals();
  pressWith(page.get('.alert-trigger'));
  await page.waitFor(() => expect(find('.alert-child')).not.toBeNull());
  pressWith(find('.alert-close')!);
  await page.waitFor(() => expect(find('.alert')).toBeNull());
  // The frame that the modal waits for is held, so it has not entered.
  const runFrames = holdFrames();
  pressWith(page.get('.alert-trigger'));
  await page.waitFor(() => expect(find('.alert')).not.toBeNull());
  await wait(20);
  expect(find('.alert-child')).toBeNull();
  await runFrames();
  await page.waitFor(() => expect(find('.alert-child')).not.toBeNull());
});
