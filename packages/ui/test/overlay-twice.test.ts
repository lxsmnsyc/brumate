// An overlay whose toggle is pressed twice before the page reacts, such as two presses that wait
// for code and then run in one task.
import { afterEach, expect, it } from 'vitest';
import { mount } from 'virtual:brumate/testing';
import Twice from './fixtures/overlay-twice.brm?brumate-server';

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  // A portal renders outside the mounted container, which unmount removes.
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
});

const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

for (const kind of ['modal', 'popover'] as const) {
  it(`leaves nothing of a ${kind} that opens and closes in one task`, async () => {
    const page = await mount(Twice, { kind });
    unmount = page.unmount;
    const toggle = page.get('.toggle') as HTMLElement;

    async function pressTwice(): Promise<void> {
      toggle.click();
      toggle.click();
      await wait(100);
      expect(find('.overlay')).toBeNull();
      expect(document.querySelectorAll('[data-layer], [inert]')).toHaveLength(0);
    }

    // It runs before the code of the overlay has loaded.
    await pressTwice();

    // It still opens and closes.
    toggle.click();
    await page.waitFor(() => expect(find('.overlay')).not.toBeNull());
    await wait(50);
    toggle.click();
    await page.waitFor(() => expect(find('.overlay')).toBeNull());

    // And after a full open and close, with the code loaded.
    await pressTwice();
  });
}
