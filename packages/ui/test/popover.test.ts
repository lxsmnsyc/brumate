// The tests of Popover, Dialog and DialogTrigger.
import { afterEach, expect, it, vi } from 'vitest';
import { mount } from 'virtual:brumate/testing';
import Popovers from './fixtures/popovers.brm?brumate-server';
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
});

async function popovers() {
  const page = await mount(Popovers, {});
  unmount = page.unmount;
  return page;
}

const find = (selector: string) => document.querySelector<HTMLElement>(selector);

async function open(page: Awaited<ReturnType<typeof popovers>>) {
  pressWith(page.get('.trigger'));
  await page.waitFor(() => expect(find('.popover')).not.toBeNull());
  await page.waitFor(() => expect(document.activeElement).toBe(find('.dialog')));
}

it('links the trigger to the popover, and renders nothing while it is closed', async () => {
  const page = await popovers();
  const trigger = page.get('.trigger');
  // A dialog trigger is no popup button, which screen readers read as a menu.
  expect(trigger.hasAttribute('aria-haspopup')).toBe(false);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(find('.popover')).toBeNull();
});

it('opens at the end of the page, names its dialog, and moves focus into it', async () => {
  const page = await popovers();
  await open(page);
  const popover = find('.popover')!;
  const trigger = page.get('.trigger');
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  expect(trigger.getAttribute('aria-controls')).toBe(popover.id);
  // The layer of the popover is at the end of <body>, outside the page.
  const layer = popover.closest('[data-layer]')!;
  expect(layer.parentElement).toBe(document.body);
  expect(page.get('.page').contains(popover)).toBe(false);
  const dialog = find('.dialog')!;
  expect(dialog.getAttribute('role')).toBe('dialog');
  expect(dialog.getAttribute('aria-labelledby')).toBe(dialog.querySelector('h3')!.id);
  expect(popover.style.position).toBe('fixed');
  expect(popover.querySelector('.arrow')!.getAttribute('aria-hidden')).toBe('true');
  // The page writes the bound state once its own code has loaded.
  await page.waitFor(() => expect(page.text('.state')).toBe('true'));
});

it('makes the rest of the page inert while it is open, and gives it back', async () => {
  const page = await popovers();
  await open(page);
  expect(page.get('.page').closest('[inert]')).not.toBeNull();
  press('Escape', find('.dialog')!);
  await page.waitFor(() => expect(find('.popover')).toBeNull());
  expect(page.get('.page').closest('[inert]')).toBeNull();
});

it('closes on Escape and gives focus back to its trigger', async () => {
  const page = await popovers();
  await open(page);
  press('Escape', find('.dialog')!);
  await page.waitFor(() => expect(find('.popover')).toBeNull());
  expect(document.activeElement).toBe(page.get('.trigger'));
  expect(page.text('.state')).toBe('false');
});

it('stays open on an Escape that a search field inside used to clear its text', async () => {
  const page = await popovers();
  pressWith(page.get('.find-trigger'));
  await page.waitFor(() => expect(find('.find-input')).not.toBeNull());
  const input = find('.find-input') as HTMLInputElement;
  input.value = 'dogs';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await page.waitFor(() => expect(input.getAttribute('b-on')).toContain('Escape'));
  press('Escape', input);
  await page.waitFor(() => expect(input.value).toBe(''));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(find('.find-popover')).not.toBeNull();
  // The field is empty, so the next Escape closes the popover.
  press('Escape', input);
  await page.waitFor(() => expect(find('.find-popover')).toBeNull());
});

it('closes with a Button of the close slot', async () => {
  const page = await popovers();
  await open(page);
  pressWith(find('.close')!);
  await page.waitFor(() => expect(find('.popover')).toBeNull());
});

it('closes on a press outside, and a press on its trigger toggles it once', async () => {
  const page = await popovers();
  await open(page);
  // A press is a pointerdown and a pointerup of the first button.
  pointer('pointerdown', document.body);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(find('.popover')).not.toBeNull();
  pointer('pointerup', document.body);
  await page.waitFor(() => expect(find('.popover')).toBeNull());
  await open(page);
  // Another button, and a pointer that the browser cancels, such as a touch that scrolls, close
  // nothing.
  pointer('pointerdown', document.body, { button: 2 });
  pointer('pointerup', document.body, { button: 2 });
  pointer('pointerdown', document.body, { pointerType: 'touch' });
  pointer('pointercancel', document.body, { pointerType: 'touch' });
  pointer('pointerup', document.body, { pointerType: 'touch' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(find('.popover')).not.toBeNull();
  // The trigger is not outside, so its press closes the popover and does not open it again.
  pressWith(page.get('.trigger'));
  await page.waitFor(() => expect(find('.popover')).toBeNull());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(find('.popover')).toBeNull();
});

it('closes only the inner popover on a press on the outer one', async () => {
  const page = await popovers();
  await open(page);
  pressWith(find('.inner-trigger')!);
  await page.waitFor(() => expect(find('.inner-popover')).not.toBeNull());
  // The outer popover is inert behind the inner one, so the browser sends the press to the body.
  pointer('pointerdown', document.body);
  pointer('pointerup', document.body);
  await page.waitFor(() => expect(find('.inner-popover')).toBeNull());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(find('.popover')).not.toBeNull();
});

it('keeps a popover that is not modal open on a press outside, and closes it when focus leaves', async () => {
  const page = await popovers();
  pressWith(page.get('.loose-trigger'));
  await page.waitFor(() => expect(find('.loose-popover')).not.toBeNull());
  // aria-label names the dialog in place of its Heading.
  expect(find('.loose-dialog')!.hasAttribute('aria-labelledby')).toBe(false);
  pointer('pointerdown', document.body);
  pointer('pointerup', document.body);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(find('.loose-popover')).not.toBeNull();
  page.get('.elsewhere').focus();
  await page.waitFor(() => expect(find('.loose-popover')).toBeNull());
});

it('locks the scroll of the page while a modal popover is open', async () => {
  const page = await popovers();
  await open(page);
  await page.waitFor(() => expect(document.documentElement.style.overflow).toBe('hidden'));
  press('Escape', find('.dialog')!);
  await page.waitFor(() => expect(find('.popover')).toBeNull());
  expect(document.documentElement.style.overflow).toBe('');
});

it('keeps Tab inside, and prevents it before the code loads', async () => {
  const page = await popovers();
  await open(page);
  const name = find('.name')!;
  name.focus();
  const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  name.dispatchEvent(tab);
  expect(tab.defaultPrevented).toBe(true);
  await page.waitFor(() => expect(document.activeElement).toBe(find('.inner-trigger')));
  find('.close')!.focus();
  press('Tab', find('.close')!);
  // Past the last element, focus wraps to the first.
  await page.waitFor(() => expect(document.activeElement).toBe(name));
});

it('opens a popover inside the layer of the popover around it', async () => {
  const page = await popovers();
  await open(page);
  pressWith(find('.inner-trigger')!);
  await page.waitFor(() => expect(find('.inner-popover')).not.toBeNull());
  const outerLayer = find('.popover')!.closest('[data-layer]')!;
  const innerLayer = find('.inner-popover')!.closest('[data-layer]')!;
  // The inner layer is at the end of the outer one, after its panel.
  expect(innerLayer.parentElement?.closest('[data-layer]')).toBe(outerLayer);
  // A press in the inner popover is inside the outer one, so the outer one stays open.
  pointer('pointerdown', find('.inner-button')!);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(find('.popover')).not.toBeNull();
  // Escape closes only the inner one.
  press('Escape', find('.inner-dialog')!);
  await page.waitFor(() => expect(find('.inner-popover')).toBeNull());
  expect(find('.popover')).not.toBeNull();
});

it('runs the steps of a transition with transition, and leaves the page alone when non-modal', async () => {
  const page = await popovers();
  const flags: string[] = [];
  new MutationObserver(() => {
    const fade = find('.fade');
    if (fade) {
      flags.push(
        ['data-closed', 'data-enter', 'data-leave', 'inert']
          .filter((name) => fade.hasAttribute(name))
          .join(' '),
      );
    }
  }).observe(document.body, { attributes: true, childList: true, subtree: true });
  pressWith(page.get('.fade-trigger'));
  await page.waitFor(() => expect(document.activeElement).toBe(find('.fade-dialog')));
  expect(flags).toContain('data-closed data-enter');
  expect(find('.fade')!.hasAttribute('data-closed')).toBe(false);
  // A non-modal popover leaves the page as it is.
  expect(page.get('.page').closest('[inert]')).toBeNull();
  press('Escape', find('.fade-dialog')!);
  await page.waitFor(() => expect(find('.fade')).toBeNull());
  expect(flags.some((step) => step.includes('data-leave') && step.includes('inert'))).toBe(true);
});

it('brings focus back when it lands on nothing or outside, while it is modal', async () => {
  const page = await popovers();
  await open(page);
  const name = find('.name')!;
  name.focus();
  await page.waitFor(() => expect(document.activeElement).toBe(name));
  // The focused element leaves, so focus lands on <body>.
  name.blur();
  await page.waitFor(() => expect(document.activeElement).toBe(name));
  // Code that focuses an element outside: an inert one cannot take it, and focus comes back.
  find('.outside')!.focus();
  expect(document.activeElement).toBe(name);
});

it('gives back what it held when it leaves the page while it is open', async () => {
  const page = await popovers();
  pressWith(page.get('.removable-trigger'));
  await page.waitFor(() => expect(document.activeElement).toBe(find('.removable-dialog')));
  expect(page.get('.page').closest('[inert]')).not.toBeNull();
  // Something else removes the whole trigger, with the open popover in it.
  find('.remove')!.click();
  await page.waitFor(() => expect(find('.removable')).toBeNull());
  await page.waitFor(() => expect(page.get('.page').closest('[inert]')).toBeNull());
});

it('gives focus to the trigger found by its ID, when the element that had it is gone', async () => {
  const page = await popovers();
  await open(page);
  // The trigger renders again: a new element with the same ID.
  const trigger = page.get('.trigger');
  const copy = trigger.cloneNode(true) as HTMLElement;
  trigger.replaceWith(copy);
  press('Escape', find('.dialog')!);
  await page.waitFor(() => expect(find('.popover')).toBeNull());
  expect(document.activeElement).toBe(copy);
});

it('moves the start of Tab to where the selection was, when nothing had focus', async () => {
  const page = await popovers();
  (document.activeElement as HTMLElement | null)?.blur();
  const text = page.get('.text');
  window.getSelection()!.selectAllChildren(text);
  const focused: Element[] = [];
  text.addEventListener('focus', () => focused.push(text));
  // A shortcut opens it, with nothing focused.
  find('.shortcut')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await page.waitFor(() => expect(find('.shortcut-dialog')).not.toBeNull());
  press('Escape', find('.shortcut-dialog')!);
  await page.waitFor(() => expect(find('.shortcut-popover')).toBeNull());
  // It took focus for a moment, so Tab moves on from it, and gave it up.
  expect(focused).toEqual([text]);
  expect(text.hasAttribute('tabindex')).toBe(false);
  expect(document.activeElement).not.toBe(text);
});

it('closes with a Button of the close slot each time it opens', async () => {
  const page = await popovers();
  await open(page);
  pressWith(find('.close')!);
  await page.waitFor(() => expect(find('.popover')).toBeNull());
  await open(page);
  pressWith(find('.close')!);
  await page.waitFor(() => expect(find('.popover')).toBeNull());
});

it('closes a non-modal popover on Escape while focus stays on its trigger', async () => {
  const page = await popovers();
  const trigger = page.get('.loose-trigger');
  pressWith(trigger);
  await page.waitFor(() => expect(find('.loose-popover')).not.toBeNull());
  trigger.focus();
  press('Escape', trigger);
  await page.waitFor(() => expect(find('.loose-popover')).toBeNull());
});

it('closes a non-modal popover on Escape while nothing has focus', async () => {
  const page = await popovers();
  pressWith(page.get('.loose-trigger'));
  await page.waitFor(() => expect(find('.loose-popover')).not.toBeNull());
  (document.activeElement as HTMLElement).blur();
  press('Escape', document.body);
  await page.waitFor(() => expect(find('.loose-popover')).toBeNull());
});

it('leaves Escape to a field outside a non-modal popover', async () => {
  const page = await popovers();
  const trigger = page.get('.loose-trigger');
  pressWith(trigger);
  await page.waitFor(() => expect(find('.loose-popover')).not.toBeNull());
  const field = document.createElement('input');
  field.setAttribute('aria-label', 'Search');
  trigger.parentElement!.append(field);
  try {
    // The field is a layer-less element beside the trigger: focus there closes the popover on
    // blur, so only the key is checked once the popover is open again.
    field.focus();
    await page.waitFor(() => expect(find('.loose-popover')).toBeNull());
    pressWith(trigger);
    await page.waitFor(() => expect(find('.loose-popover')).not.toBeNull());
    press('Escape', field);
    expect(find('.loose-popover')).not.toBeNull();
  } finally {
    field.remove();
  }
});

it('closes a non-modal popover on Escape from a trigger inside a dialog, and keeps the dialog', async () => {
  const page = await popovers();
  pressWith(page.get('.host-trigger'));
  await page.waitFor(() => expect(find('.host')).not.toBeNull());
  await page.waitFor(() => expect(document.activeElement).toBe(find('.host-dialog')));
  const trigger = find('.host-loose-trigger')!;
  pressWith(trigger);
  await page.waitFor(() => expect(find('.host-loose')).not.toBeNull());
  trigger.focus();
  press('Escape', trigger);
  await page.waitFor(() => expect(find('.host-loose')).toBeNull());
  expect(find('.host')).not.toBeNull();
});

it('leaves Escape to a layer that is open above a non-modal popover', async () => {
  const page = await popovers();
  pressWith(page.get('.loose-trigger'));
  await page.waitFor(() => expect(find('.loose-popover')).not.toBeNull());
  const above = document.createElement('div');
  above.setAttribute('data-layer', '');
  document.body.append(above);
  try {
    (document.activeElement as HTMLElement).blur();
    press('Escape', document.body);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(find('.loose-popover')).not.toBeNull();
  } finally {
    above.remove();
  }
});

it('removes its layer and the inert page when the page unmounts with it open', async () => {
  const page = await popovers();
  await open(page);
  expect(page.get('.page').closest('[inert]')).not.toBeNull();
  // A client navigation disposes the page, then removes its markup.
  page.unmount();
  unmount = undefined;
  // The core forgets the scopes of the mount a moment later.
  await page.waitFor(() => expect(find('[data-layer]')).toBeNull());
  expect(document.querySelector('[inert]')).toBeNull();
});

it('moves Tab from the end of a non-modal popover to the element after its trigger, and closes it', async () => {
  const page = await popovers();
  pressWith(page.get('.loose-trigger'));
  await page.waitFor(() => expect(find('.loose-popover')).not.toBeNull());
  const last = find('.loose-button')!;
  last.focus();
  // The handler is there once the code of the page has loaded.
  await page.waitFor(() => {
    press('Tab', last);
    expect(document.activeElement).toBe(page.get('.elsewhere'));
  });
  await page.waitFor(() => expect(find('.loose-popover')).toBeNull());
});

it('moves Shift+Tab from the start of a non-modal popover to its trigger', async () => {
  const page = await popovers();
  pressWith(page.get('.loose-trigger'));
  await page.waitFor(() => expect(find('.loose-popover')).not.toBeNull());
  const first = find('.loose-button')!;
  first.focus();
  await page.waitFor(() => {
    press('Tab', first, { shiftKey: true });
    expect(document.activeElement).toBe(page.get('.loose-trigger'));
  });
  // Focus on the trigger is not outside, so the popover closes once focus leaves it.
  page.get('.elsewhere').focus();
  await page.waitFor(() => expect(find('.loose-popover')).toBeNull());
});

// Opens the popover that has a transition, moves its trigger to `next` while its leave waits, and
// opens it again on the same element. `during` runs while it leaves.
async function reopenWhileLeaving(
  page: Awaited<ReturnType<typeof popovers>>,
  next: number,
  during?: (fade: HTMLElement) => Promise<void>,
) {
  const button = page.get('.fade-trigger');
  // happy-dom has no layout, so the trigger reports a rectangle that the test moves.
  let top = 300;
  button.getBoundingClientRect = () =>
    ({ top, bottom: top + 30, left: 200, right: 280, width: 80, height: 30 }) as DOMRect;
  // The press checks that the pointer is on the button.
  function pressButton() {
    pressWith(button, { clientX: 210, clientY: top + 10 });
  }
  pressButton();
  await page.waitFor(() => expect(document.activeElement).toBe(find('.fade-dialog')));
  const fade = find('.fade')!;
  const first = fade.style.getPropertyValue('--available-height');
  // Once it leaves, an animation that never finishes keeps the leave running.
  const leave = { finished: new Promise(() => {}), effect: null } as unknown as Animation;
  fade.getAnimations = () => (fade.hasAttribute('data-leave') ? [leave] : []);
  press('Escape', find('.fade-dialog')!);
  await page.waitFor(() => expect(fade.hasAttribute('data-leave')).toBe(true));
  await during?.(fade);
  top = next;
  fade.getAnimations = () => [];
  pressButton();
  await page.waitFor(() => expect(fade.hasAttribute('data-leave')).toBe(false));
  await page.waitFor(() =>
    expect(fade.style.getPropertyValue('--available-height')).not.toBe(first),
  );
  expect(find('.fade')).toBe(fade);
  return fade;
}

it('sets max-height to the new room when it opens again while it leaves', async () => {
  const page = await popovers();
  const fade = await reopenWhileLeaving(page, 500);
  expect(fade.style.maxHeight).toBe(fade.style.getPropertyValue('--available-height'));
  expect(fade.style.overflowY).toBe('auto');
});

it('keeps the max-height of the author when it opens again while it leaves', async () => {
  const sheet = document.createElement('style');
  sheet.textContent = '.fade { max-height: 40px }';
  document.head.append(sheet);
  try {
    const page = await popovers();
    const fade = await reopenWhileLeaving(page, 500);
    expect(fade.style.maxHeight).toBe('');
  } finally {
    sheet.remove();
  }
});

// Sets the `style` prop of the popover with a transition to `max-height: 50px`, and changes it with
// the button while the popover leaves.
async function reopenWithStyle(button: '.recap' | '.uncap', style: (fade: HTMLElement) => string) {
  const page = await popovers();
  find('.cap')!.click();
  const fade = await reopenWhileLeaving(page, 500, async (leaving) => {
    expect(leaving.style.maxHeight).toBe('50px');
    find(button)!.click();
    await page.waitFor(() => expect(style(leaving)).not.toBe(''));
  });
  return fade;
}

it('sets max-height when the author takes theirs off before it opens again', async () => {
  const fade = await reopenWithStyle('.uncap', (element) => element.style.color);
  expect(fade.style.maxHeight).toBe(fade.style.getPropertyValue('--available-height'));
  expect(fade.style.overflowY).toBe('auto');
});

it('keeps the max-height that the author changes before it opens again', async () => {
  const fade = await reopenWithStyle('.recap', (element) =>
    element.style.maxHeight === '80px' ? '80px' : '',
  );
  expect(fade.style.maxHeight).toBe('80px');
  expect(fade.style.overflowY).toBe('');
});

/** Opens a popover with every frame held back, so it is in the page and has not taken focus. */
async function openUnframed(page: Awaited<ReturnType<typeof popovers>>, name: string) {
  const trigger =
    name === 'inner' ? find('.inner-trigger')! : page.get(name ? `.${name}-trigger` : '.trigger');
  const release = holdFrames();
  trigger.focus();
  pressWith(trigger);
  const panel = name ? `.${name}-popover` : '.popover';
  await page.waitFor(() => expect(find(panel)).not.toBeNull());
  return { trigger, panel, release };
}

for (const [kind, name] of [
  ['a modal popover', ''],
  ['a non-modal popover', 'loose'],
] as const) {
  it(`closes ${kind} on Escape before it takes focus`, async () => {
    const page = await popovers();
    const escapes = watchEscapes();
    const { trigger, panel, release } = await openUnframed(page, name);
    press('Escape', trigger);
    await release();
    await page.waitFor(() => expect(find(panel)).toBeNull());
    expect(escapes.size).toBe(0);
  });
}

it('closes only the popover inside on Escape before it takes focus', async () => {
  const page = await popovers();
  await open(page);
  const { trigger, panel, release } = await openUnframed(page, 'inner');
  press('Escape', trigger);
  await release();
  await page.waitFor(() => expect(find(panel)).toBeNull());
  expect(find('.popover')).not.toBeNull();
});

it('keeps the Escape listener of a non-modal popover only while it is open', async () => {
  const page = await popovers();
  const escapes = watchEscapes();
  const { trigger, panel, release } = await openUnframed(page, 'loose');
  await release();
  await page.waitFor(() => expect(find(panel)!.contains(document.activeElement)).toBe(true));
  expect(escapes.size).toBe(1);
  trigger.focus();
  press('Escape', trigger);
  await page.waitFor(() => expect(find(panel)).toBeNull());
  expect(escapes.size).toBe(0);
});

it('listens once for Escape when a popover opens again while it leaves', async () => {
  const page = await popovers();
  const escapes = watchEscapes();
  const trigger = page.get('.fade-trigger');
  pressWith(trigger);
  await page.waitFor(() => expect(find('.fade-dialog')).toBe(document.activeElement));
  const runFrames = holdFrames();
  trigger.focus();
  press('Escape', trigger);
  await new Promise((resolve) => setTimeout(resolve, 20));
  // It waits for a frame to leave, and opens again before that.
  expect(find('.fade')).not.toBeNull();
  pressWith(trigger);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(escapes.size).toBe(1);
  await runFrames();
  trigger.focus();
  press('Escape', trigger);
  await page.waitFor(() => expect(find('.fade')).toBeNull());
  expect(escapes.size).toBe(0);
});

it('keeps no Escape listener once a popover that is opening leaves the page', async () => {
  const page = await popovers();
  const escapes = watchEscapes();
  const release = holdFrames();
  pressWith(page.get('.removable-trigger'));
  await page.waitFor(() => expect(find('.removable')).not.toBeNull());
  expect(escapes.size).toBe(1);
  page.get('.remove').click();
  await page.waitFor(() => expect(find('.removable')).toBeNull());
  await release();
  expect(escapes.size).toBe(0);
});
