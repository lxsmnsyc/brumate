// Two overlays that open in one step, on load or in one handler: the second one opens after the
// first, and can leave the page before its turn.
import { afterEach, expect, it, vi } from 'vitest';
import { mount } from 'virtual:brumate/testing';
import Queue from './fixtures/overlay-queue.brm?brumate-server';
import Together from './fixtures/overlay-together.brm?brumate-server';
import { holdFrames, press, watchEscapes } from './interact.ts';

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

const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The enter transition of the first overlay does not finish, so its `show` does not settle, until
// the returned function runs.
function holdEnter() {
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  const animation = { finished, effect: null } as unknown as Animation;
  vi.spyOn(HTMLElement.prototype, 'getAnimations').mockImplementation(function (this: HTMLElement) {
    return this.matches('.first[data-enter]') ? [animation] : [];
  });
  return finish;
}

for (const kind of ['modal', 'popover'] as const) {
  it(`adds no Escape listener for a ${kind} that leaves before its turn to open`, async () => {
    const escapes = watchEscapes();
    const runFrames = holdFrames();
    const page = await mount(Queue, { kind });
    unmount = page.unmount;
    // The first one waits for its frame, and the second one waits for the first.
    await page.waitFor(() => expect(find('.first')).not.toBeNull());
    page.get('.remove').click();
    await wait(20);
    await runFrames();
    await page.waitFor(() => expect(document.activeElement).toBe(find('.first-dialog')));
    await wait(50);
    expect(escapes.size).toBe(0);
    press('Escape');
    await page.waitFor(() => expect(find('.first')).toBeNull());
  });
}

// The top overlay is usable, Escape closes it and then the other, and nothing stays inert.
async function closeBoth(page: Awaited<ReturnType<typeof mount>>, finishEnter?: () => void) {
  await page.waitFor(() => expect(document.activeElement).toBe(find('.second-dialog')));
  expect(find('.second-dialog')!.closest('[inert]')).toBeNull();
  press('Escape');
  await page.waitFor(() => expect(find('.second')).toBeNull());
  await page.waitFor(() => expect(document.activeElement).toBe(find('.first-dialog')));
  expect(find('.first-dialog')!.closest('[inert]')).toBeNull();
  // A leave waits for the enter that still runs.
  finishEnter?.();
  press('Escape');
  await page.waitFor(() => expect(find('.first')).toBeNull());
  expect(document.querySelectorAll('[inert]')).toHaveLength(0);
}

for (const kind of ['modal', 'popover'] as const) {
  it(`leaves a modal and a ${kind} usable after an #offscreen body around them shows again`, async () => {
    const page = await mount(Queue, { kind });
    unmount = page.unmount;
    await page.waitFor(() => expect(document.activeElement).toBe(find('.second-dialog')));
    page.get('.toggle').click();
    await page.waitFor(() => expect(find('.first')).toBeNull());
    expect(find('.second')).toBeNull();
    page.get('.toggle').click();
    await closeBoth(page);
  });
}

it('opens a modal that was closed when its #offscreen body hid and showed', async () => {
  const page = await mount(Queue, { kind: 'modal' });
  unmount = page.unmount;
  await closeBoth(page);
  page.get('.toggle').click();
  page.get('.toggle').click();
  await wait(50);
  expect(find('.first')).toBeNull();
  page.get('.open').click();
  await page.waitFor(() => expect(document.activeElement).toBe(find('.first-dialog')));
});

for (const kind of ['modal', 'popover'] as const) {
  it(`stacks a modal and a ${kind} that one handler opens`, async () => {
    const page = await mount(Together, { kind });
    unmount = page.unmount;
    expect(find('.first')).toBeNull();
    page.get('.both').click();
    await closeBoth(page);
  });

  it(`opens a ${kind} after the modal of the same handler closes before its turn`, async () => {
    const runFrames = holdFrames();
    const page = await mount(Together, { kind });
    unmount = page.unmount;
    page.get('.both').click();
    await page.waitFor(() => expect(find('.first')).not.toBeNull());
    expect(find('.second')).toBeNull();
    page.get('.close-first').click();
    await runFrames();
    await page.waitFor(() => expect(document.activeElement).toBe(find('.second-dialog')));
    expect(find('.first')).toBeNull();
    expect(find('.second-dialog')!.closest('[inert]')).toBeNull();
    press('Escape');
    await page.waitFor(() => expect(find('.second')).toBeNull());
    expect(document.querySelectorAll('[inert]')).toHaveLength(0);
  });
}

// A browser focuses nothing in an element with `visibility: hidden`, such as one styled so while
// it has `data-closed`. happy-dom does, so this stops it.
function hideClosed() {
  const focus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
    this: HTMLElement,
    options,
  ) {
    if (!this.closest('[data-closed]')) {
      focus.call(this, options);
    }
  });
}

for (const kind of ['modal', 'popover'] as const) {
  it(`stacks a ${kind} on a modal that is hidden until it enters, on load`, async () => {
    hideClosed();
    const page = await mount(Queue, { kind, transition: true });
    unmount = page.unmount;
    await page.waitFor(() => expect(find('.second')).not.toBeNull());
    await closeBoth(page);
  });

  it(`stacks a ${kind} on a modal that is hidden until it enters, from one handler`, async () => {
    hideClosed();
    const page = await mount(Together, { kind, transition: true });
    unmount = page.unmount;
    expect(find('.first')).toBeNull();
    page.get('.both').click();
    await closeBoth(page);
  });
}

for (const kind of ['modal', 'popover'] as const) {
  it(`stacks a modal and a ${kind} that one handler opens while the modal enters`, async () => {
    const finishEnter = holdEnter();
    const page = await mount(Together, { kind, transition: true });
    unmount = page.unmount;
    expect(find('.first')).toBeNull();
    page.get('.both').click();
    await closeBoth(page, finishEnter);
  });

  it(`opens a ${kind} on load after a modal that never finishes entering`, async () => {
    const finishEnter = holdEnter();
    const page = await mount(Queue, { kind, transition: true });
    unmount = page.unmount;
    await page.waitFor(() => expect(find('.first[data-enter]')).not.toBeNull());
    await closeBoth(page, finishEnter);
  });
}

it('opens an overlay at once after one that never finishes entering', async () => {
  holdEnter();
  const page = await mount(Together, { kind: 'modal', transition: true });
  unmount = page.unmount;
  page.get('.open-first').click();
  await page.waitFor(() => expect(find('.first[data-enter]')).not.toBeNull());
  await wait(50);
  page.get('.open-second').click();
  await page.waitFor(() => expect(document.activeElement).toBe(find('.second-dialog')));
  expect(find('.first-dialog')!.closest('[inert]')).not.toBeNull();
});

it('opens a popover at once from a press inside a modal that is still entering', async () => {
  holdEnter();
  const page = await mount(Together, { kind: 'nested', transition: true });
  unmount = page.unmount;
  page.get('.open-first').click();
  await page.waitFor(() => expect(find('.first[data-enter]')).not.toBeNull());
  await wait(50);
  // A closed overlay inside takes no turn, so focus waits for the modal to enter.
  expect(find('.first-dialog')!.contains(document.activeElement)).toBe(false);
  find('.inner')!.focus();
  find('.inner')!.click();
  await page.waitFor(() => expect(document.activeElement).toBe(find('.second-dialog')));
});
