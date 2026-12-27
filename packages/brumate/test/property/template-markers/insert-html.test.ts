// @vitest-environment happy-dom
/**
 * HTML that the core inserts is indexed once, and its markers win over the markers that others
 * inserted before it (TPL-09). The page of this file starts the core with a click, so its
 * `MutationObserver` runs, as it does for streamed bodies and for the pages that navigation adds.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { open, pause, prepare, release } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { arbitraryItems, keysOf, printItems } from './forest.ts';
import { idle } from '../support/idle.ts';

const source = [
  '<script>',
  "  import { $signal } from 'brumate/signals';",
  '  let n = $signal(0);',
  '</script>',
  '<button class="go" onClick=(() => { n++; (globalThis as any).propertyClicks++; })>{n}</button>',
  '',
].join('\n');

let prepared: Prepared | undefined;
let opened: Opened | undefined;

afterEach(() => {
  opened?.stop();
  opened = undefined;
  if (prepared) {
    release(prepared);
  }
  prepared = undefined;
});

let base = 300_000;

describe('inserted HTML', () => {
  it('TPL-09: after an insert of the core, each marker of its HTML is the one that findComment gives, whatever others inserted before it', async () => {
    prepared = prepare('insert', source);
    (globalThis as { propertyClicks?: number }).propertyClicks = 0;
    opened = await open(prepared, {});
    // The first event starts the core and its observer. The loader's modules are the ones that
    // this file imports after `vi.resetModules` in `open`.
    document.querySelector<HTMLElement>('.go')!.click();
    await idle();
    const { insertHTML } = await import('../../../src/runtime/client/insert.ts');
    const { findComment: find } = await import('../../../src/runtime/client/blocks.ts');
    let keys = 0;
    await assertProperty(arbitraryItems(3), async (items) => {
      base += 1000;
      const html = printItems(items, base);
      const expected = keysOf(html);
      // Others insert the same markers first. The observer has not run its callback yet.
      const older = document.createElement('div');
      document.body.append(older);
      older.innerHTML = html;
      // The core inserts them again, as the insert of a render does.
      const newer = document.createElement('div');
      document.body.append(newer);
      insertHTML({ parent: newer }, html);
      for (const key of expected) {
        keys++;
        const found = find(key);
        expect(found).toBeDefined();
        expect(newer.contains(found!), `${key} is in the HTML of the insert`).toBe(true);
      }
      // The callback of the observer comes later, and the markers of the insert still win.
      await pause(0);
      for (const key of expected) {
        expect(newer.contains(find(key)!), `${key} after the observer ran`).toBe(true);
      }
      // Markers that others inserted just before the insert are still found, with their own keys.
      const others = document.createElement('div');
      document.body.append(others);
      const alone = printItems(items, base + 500);
      others.innerHTML = alone;
      const last = document.createElement('div');
      document.body.append(last);
      insertHTML({ parent: last }, html);
      for (const key of keysOf(alone)) {
        expect(
          others.contains(find(key) ?? null),
          `${key} of the markup that others inserted`,
        ).toBe(true);
      }
      others.remove();
      last.remove();
      older.remove();
      newer.remove();
    });
    expect(keys).toBeGreaterThan(0);
  }, 3_600_000);
});
