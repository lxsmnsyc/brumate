// @vitest-environment happy-dom
/**
 * The records that stream in after the page resumed (RES-08, RES-12).
 *
 * A `b-catch` record replaces its own `#try` and nothing else. The scopes that a record adds after
 * writes compute their memos before their other updates, except for a held body, and run no
 * effect.
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { click, open, prepare, release, settleTo } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { idle } from '../support/idle.ts';
import type { ClientModule } from '../../../src/runtime/client/state.ts';

const extra: Record<string, string> = {
  'Late.brm': `<script>
  import { $memo, $props } from 'brumate/signals';

  const { name, count } = $props<{ name: string; count: number }>();
  const twice = $memo(count * 2);
</script>

<p class="late">{name}:{count}:{twice}</p>
`,
};

const lateSource = `<script>
  import { $memo, $signal } from 'brumate/signals';
  import { load } from './gate.ts';
  import Late from './Late.brm';

  let n = $signal(0);
  const user = $memo(load(1));
</script>

<button class="inc" onClick=(() => n++)>{n}</button>
<main>
  #loading (user) {
    <Late name=(user.name) count=n />
  } #else {
    <p class="late">loading</p>
  }
</main>
`;

const failingSource = `<script>
  import { $memo } from 'brumate/signals';
  import { load } from './gate.ts';

  async function fail() {
    await null;
    throw new Error('broken');
  }
  const bad = $memo(fail());
  const user = $memo(load(1));
</script>

<div class="first">
  #try {
    #loading (bad) {
      <p>{bad}</p>
    } #else {
      <p>loading</p>
    }
  } #catch (error) {
    <p class="caught">caught</p>
  }
</div>
<div class="second">
  #try {
    #loading (user) {
      <p>{user.name}</p>
    } #else {
      <p>loading</p>
    }
  } #catch (error) {
    <p class="caught">caught</p>
  }
</div>
`;

const prepared: Prepared[] = [];
let opened: Opened | undefined;

afterEach(() => {
  opened?.stop();
  opened = undefined;
});
afterAll(() => {
  for (const page of prepared) {
    release(page);
  }
});

function text(selector: string): string {
  return document.querySelector(selector)?.textContent?.trim() ?? '';
}

describe('records that stream in', () => {
  it('computes the memos of the scopes that they add after writes', async () => {
    const page = prepare('late-memo', lateSource, extra);
    prepared.push(page);
    opened = await open(page, {}, { lateChunks: true });
    click('.inc');
    await settleTo(() => text('.inc'), '1');
    await opened.stream();
    await idle();
    await settleTo(() => text('.late'), 'v1:1:2');
    expect(text('.late')).toBe('v1:1:2');
  });

  it('runs memos before the other updates, none of them for a held body, and never an effect', async () => {
    const ran: string[] = [];
    function note(name: string): () => void {
      return () => ran.push(name);
    }
    const module = {
      id: 'T',
      props: {},
      g: {
        0: {
          0: [
            [0, 'u0'],
            [0, 'm1'],
            [0, 'e2'],
          ],
        },
      },
      u0: note('u0'),
      m1: note('m1'),
      e2: note('e2'),
    } as unknown as ClientModule;
    const { configure, modules, scopes } = await import('../../../src/runtime/client/state.ts');
    const { refresh } = await import('../../../src/runtime/client/insert.ts');
    configure({ listen: () => {}, load: () => Promise.resolve(module) });
    modules.set('T', module);
    const scope = { id: 1, k: 0, m: 'T', s: [0] };
    scopes.set(1, scope);
    refresh([scope]);
    await idle();
    expect(ran).toEqual(['m1', 'u0']);
    ran.length = 0;
    refresh([scope], false, false);
    await idle();
    expect(ran).toEqual(['u0']);
    scopes.clear();
  });

  it('replaces only the #try of a body that failed on the server', async () => {
    const page = prepare('late-failure', failingSource);
    prepared.push(page);
    opened = await open(page, {}, { lateChunks: true });
    await opened.stream();
    await idle();
    await settleTo(() => text('.first'), 'caught');
    expect(text('.first')).toBe('caught');
    expect(text('.second')).toBe('v1');
  });
});
