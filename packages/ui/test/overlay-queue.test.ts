// Two overlays that are open on load: the second one opens after the first, and can leave the page
// before its turn.
import { afterEach, expect, it, vi } from 'vitest';
import { mount } from 'virtual:brumate/testing';
import Queue from './fixtures/overlay-queue.brm?brumate-server';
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
async function closeBoth(page: Awaited<ReturnType<typeof mount>>) {
  await page.waitFor(() => expect(document.activeElement).toBe(find('.second-dialog')));
  expect(find('.second-dialog')!.closest('[inert]')).toBeNull();
  press('Escape');
  await page.waitFor(() => expect(find('.second')).toBeNull());
  await page.waitFor(() => expect(document.activeElement).toBe(find('.first-dialog')));
  expect(find('.first-dialog')!.closest('[inert]')).toBeNull();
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
