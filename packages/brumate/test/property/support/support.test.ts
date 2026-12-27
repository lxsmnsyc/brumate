// @vitest-environment happy-dom
import * as fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { assertProperty } from './run.ts';
import { loadPage, compileSource } from './page.ts';
import type { Page } from './page.ts';
import { arbitrarySource } from './source.ts';

let page: Page | undefined;

afterEach(() => {
  page?.stop();
  page = undefined;
  delete (globalThis as { propertyLog?: unknown }).propertyLog;
});

describe('property support', () => {
  it('compiles 100 generated sources without errors or warnings', async () => {
    let compiled = 0;
    await assertProperty(
      arbitrarySource(),
      (source) => {
        compileSource(source);
        compiled++;
      },
      { runs: 100 },
    );
    expect(compiled).toBe(100);
  });

  it('reports the seed and the shrunk case of a failure', async () => {
    const failing = assertProperty(
      fc.integer({ min: 0, max: 1000 }),
      (value) => {
        expect(value).toBeLessThan(10);
      },
      { seed: 7, runs: 50 },
    );
    await expect(failing).rejects.toThrow(/Seed: 7[\s\S]*Shrunk case: \[10\]/);
  });

  it('resumes a generated page and fires an event', async () => {
    const source = `<script>
  import { $signal } from 'brumate/signals';
  let count = $signal(1);
</script>

<button class="inc" onClick=(() => count++)>{count}</button>
`;
    page = await loadPage(source);
    const button = document.querySelector('.inc')!;
    expect(button.textContent).toBe('1');
    button.dispatchEvent(new Event('click', { bubbles: true }));
    await expect.poll(() => button.textContent, { timeout: 5000 }).toBe('2');
  });
});
