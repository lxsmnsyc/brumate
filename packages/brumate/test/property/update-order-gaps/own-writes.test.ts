// @vitest-environment happy-dom
/**
 * Writes that an async effect makes itself (ORD-16), and a write through `$bind` outside a pass
 * (ORD-13).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { click, longTest, open, prepare, release, settleTo } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { idle } from '../support/idle.ts';

const extra: Record<string, string> = {
  // The handler writes the bound prop after an `await`, so no pass of a handler is open.
  'Child.brm': `<script>
  import { $memo, $props } from 'brumate/signals';

  let { value, double } = $props<{ value: number; double: number }>();

  function note(a: number, b: number) {
    const seen = \`\${a}:\${b}\`;
    ((globalThis as { pairs?: string[] }).pairs ??= []).push(seen);
    return seen;
  }
  const pair = $memo(note(value, double));

  async function raise() {
    await null;
    value = value + 1;
  }
</script>

<button class="raise" onClick=raise>Raise</button>
<span class="pair">{pair}</span>
`,
};

const page = `<script>
  import { $bind, $effect, $memo, $signal } from 'brumate/signals';
  import Child from './Child.brm';

  let own = $signal(0);
  $effect(async () => {
    const seen = own;
    ((globalThis as { ownRuns?: number[] }).ownRuns ??= []).push(seen);
    if (seen > 0 && seen < 3) {
      own = seen + 1;
    }
    await null;
  });

  let value = $signal(1);
  const double = $memo(value * 2);
</script>

<button class="own" onClick=(() => (own = 1))>Own</button>
<Child value=$bind(value) {double} />
`;

interface Seen {
  ownRuns?: number[];
  pairs?: string[];
}

let prepared: Prepared;
let opened: Opened | undefined;

beforeAll(() => {
  prepared = prepare('own-writes', page, extra);
});
afterAll(() => {
  release(prepared);
});
afterEach(() => {
  opened?.stop();
  opened = undefined;
});

/** Opens the page with the logs of the browser empty. */
async function start(): Promise<Seen> {
  const seen = globalThis as Seen;
  delete seen.ownRuns;
  opened = await open(prepared, {});
  // The server computed the memo of the child in this process.
  delete seen.pairs;
  return seen;
}

function text(selector: string): string {
  return document.querySelector(selector)?.textContent ?? '';
}

describe('writes of an async effect and of a binding', { timeout: longTest }, () => {
  it('makes one run after it for a direct write of what it reads', async () => {
    const seen = await start();
    click('.own');
    await idle();
    expect(seen.ownRuns).toEqual([1, 2, 3]);
  });

  it('shows the memos of the child both new values of a write after an await', async () => {
    const seen = await start();
    click('.raise');
    await settleTo(() => text('.pair'), '2:4');
    await idle();
    expect(seen.pairs).toEqual(['2:4']);
  });
});

const field: Record<string, string> = {
  'Reader.brm': `<script>
  import { $effect, $getContext, $store } from 'brumate/signals';
  import { Field } from './field.ts';

  const field = $getContext(Field);
  let level = $store(field.level);
  $effect(() => {
    ((globalThis as { levels?: number[] }).levels ??= []).push(level);
    if (level > 0 && level < 10) {
      field.raise();
    }
  });
</script>

<span class="level">{level}</span>
`,
  'field.ts': `import { createContext } from 'brumate/context';
import type { Context } from 'brumate/context';
import type { Store } from 'brumate/store';

export const Field: Context<{ level: Store<number>; raise: () => void }> = createContext<{
  level: Store<number>;
  raise: () => void;
}>('property-field');
`,
};

const provider = `<script>
  import { $setContext, $signal, $toStore } from 'brumate/signals';
  import Reader from './Reader.brm';
  import { Field } from './field.ts';

  let level = $signal(0);
  $setContext(Field, { level: $toStore(level), raise: () => level++ });
</script>

<button class="up" onClick=(() => level++)>Up</button>
<Reader />
`;

describe('writes of an effect through a context', { timeout: longTest }, () => {
  it('does not run the effect again for a store that its own context write changes', async () => {
    const page = prepare('own-context-writes', provider, field);
    const seen = globalThis as { levels?: number[] };
    opened = await open(page, {});
    await idle();
    delete seen.levels;
    click('.up');
    await idle();
    expect(seen.levels).toEqual([1]);
    opened.stop();
    opened = undefined;
    release(page);
  });
});
