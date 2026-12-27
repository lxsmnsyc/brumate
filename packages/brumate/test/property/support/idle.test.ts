// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { idle } from './idle.ts';
import { loadPage } from './page.ts';
import type * as State from '../../../src/runtime/client/state.ts';

/** Imports the modules that `idle` reads, and returns the state of the runtime. */
async function importRuntime(): Promise<typeof State> {
  await import('../../../src/runtime/client/code.ts');
  await import('../../../src/runtime/client/handlers.ts');
  await import('../../../src/runtime/client/updates.ts');
  return import('../../../src/runtime/client/state.ts');
}

describe('idle', () => {
  it('fails at the deadline and names a core that does not start', async () => {
    vi.resetModules();
    // A cold import of the runtime must not count in the limit.
    await importRuntime();
    await expect(idle(200)).rejects.toThrow('after 200 ms: the start of the core');
  });

  it('fails at the deadline and names a load that does not end', async () => {
    vi.resetModules();
    const state = await importRuntime();
    state.configure({ load: () => new Promise(() => {}), listen: () => {} });
    state.loading.set('Stuck', new Promise(() => {}));
    await expect(idle(200)).rejects.toThrow('a code load, of Stuck');
  });

  it('waits for an async handler to finish', async () => {
    const page = await loadPage(`<script>
  import { $signal } from 'brumate/signals';

  let x = $signal(0);

  async function go() {
    await new Promise((done) => setTimeout(done, 15));
    x = 1;
  }
</script>

<button onClick=go>Go</button>
<p>{x}</p>
`);
    try {
      document.querySelector('button')!.click();
      await idle();
      expect(document.querySelector('p')!.textContent).toBe('1');
    } finally {
      page.stop();
    }
  });
});
