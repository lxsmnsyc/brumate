// @vitest-environment happy-dom
/**
 * Writes that come in one task, before the page reacts to the first (ORD-12).
 *
 * The page holds a `#portal` in an `#if`, a `#for` and a `#key`, with a text and an attribute.
 * Buttons write their values in the handler, or an effect writes them, once or twice in a run. A
 * step presses the buttons in one task.
 *
 * Checks: after each step the page shows the last values, and a block that closed leaves nothing
 * in the page, also not the content of its `#portal`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { idle } from '../support/idle.ts';
import { loadPage } from '../support/page.ts';
import type { Page } from '../support/page.ts';
import { assertProperty } from '../support/run.ts';

const source = `<script>
  import { $effect, $signal } from 'brumate/signals';

  let open = $signal(false);
  let wanted = $signal(false);
  let shown = $signal(false);
  let key = $signal(0);

  $effect(() => {
    // Two writes in one run, then the one that stays.
    shown = !wanted;
    shown = wanted;
    document.title = String(wanted);
  });
</script>

<button class="direct" onClick=(() => (open = !open))>Direct</button>
<button class="effect" onClick=(() => (wanted = !wanted))>Effect</button>
<button class="key" onClick=(() => key++)>Key</button>
<p class="text" data-open=(String(open))>{String(shown)} {key}</p>
#if (open) {
  #portal ("body") {
    <i class="portal">direct</i>
  }
}
#if (shown) {
  #portal ("body") {
    <i class="portal">effect</i>
  }
}
#for (item of open ? ['a', 'b'] : [] by item) {
  #portal ("body") {
    <i class="portal">{item}</i>
  }
}
#key (key) {
  #if (key > 0) {
    #portal ("body") {
      <i class="portal">key {key}</i>
    }
  }
}
`;

let page: Page | undefined;

afterEach(() => {
  page?.stop();
  page = undefined;
});

const buttons = ['direct', 'effect', 'key'] as const;

describe('writes that come in one task', () => {
  it('leave no portal of a block that opened and closed', async () => {
    page = await loadPage(source);
    const button = document.querySelector<HTMLElement>('.effect')!;
    button.click();
    button.click();
    await idle();
    expect(document.querySelectorAll('.portal')).toHaveLength(0);
  });

  it('leave the page as the last values say', async () => {
    const steps = fc.array(fc.array(fc.constantFrom(...buttons), { minLength: 1, maxLength: 4 }), {
      minLength: 1,
      maxLength: 4,
    });
    await assertProperty(
      steps,
      async (commands) => {
        // A case that failed left its page.
        page?.stop();
        page = await loadPage(source);
        let open = false;
        let shown = false;
        let key = 0;
        for (const step of commands) {
          for (const name of step) {
            document.querySelector<HTMLElement>(`.${name}`)!.click();
            if (name === 'direct') {
              open = !open;
            } else if (name === 'effect') {
              shown = !shown;
            } else {
              key++;
            }
          }
          // oxlint-disable-next-line no-await-in-loop -- Each step waits for the one before.
          await idle();
          const wanted = [
            ...(open ? ['direct', 'a', 'b'] : []),
            ...(shown ? ['effect'] : []),
            ...(key > 0 ? [`key ${key}`] : []),
          ];
          const found = [...document.querySelectorAll('.portal')].map(
            (element) => element.textContent,
          );
          expect(found.toSorted()).toEqual(wanted.toSorted());
          const text = document.querySelector('.text')!;
          expect(text.textContent).toBe(`${shown} ${key}`);
          expect(text.getAttribute('data-open')).toBe(String(open));
        }
      },
      { runs: 20 },
    );
  });
});
