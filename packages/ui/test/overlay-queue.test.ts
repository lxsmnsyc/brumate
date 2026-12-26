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

it('opens both again when an #offscreen body around them hides and shows', async () => {
  const page = await mount(Queue, { kind: 'modal' });
  unmount = page.unmount;
  await page.waitFor(() => expect(find('.second-dialog')).not.toBeNull());
  await wait(100);
  page.get('.toggle').click();
  await page.waitFor(() => expect(find('.first')).toBeNull());
  expect(find('.second')).toBeNull();
  page.get('.toggle').click();
  // The queued open of each runs again.
  await page.waitFor(() => expect(find('.first-dialog')).not.toBeNull());
  await page.waitFor(() => expect(find('.second-dialog')).not.toBeNull());
});
