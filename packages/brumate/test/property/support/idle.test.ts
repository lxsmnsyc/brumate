// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { idle } from './idle.ts';
import { loadPage } from './page.ts';

describe('idle', () => {
  it('fails at the deadline and names a core that does not start', async () => {
    vi.resetModules();
    await expect(idle(200)).rejects.toThrow('after 200 ms: the start of the core');
  });

  it('fails at the deadline and names a load that does not end', async () => {
    vi.resetModules();
    const state = await import('../../../src/runtime/client/state.ts');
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
