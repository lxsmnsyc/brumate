// @vitest-environment happy-dom
/**
 * The store of a provider (STO-02).
 *
 * Invariant: the store that `$toStore(signal)` makes for a provider is one object for the life of
 * the provider. The provider, every reader and `scope.st` hold it, however the value changes and
 * however readers come and go. The page state sends the value, not the store.
 *
 * Model: the value is a string that starts as `v0`. Each command appends a character, or opens or
 * closes the reader in an `#if`.
 *
 * Commands: `provider` (a button of the provider writes the signal), `reader(k)` (reader k writes
 * through `let value = $store(...)`), `toggle` (the `#if` around the third reader).
 *
 * Expected: after each command every shown reader and the provider show the model value, and the
 * identity checks above hold. A reader that opens later gets the same store.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { click, longTest, open, prepare, release } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import type { Scope } from '../../../src/runtime/client/state.ts';
import type { Store } from '../../../src/runtime/store.ts';

const provider = `<script>
  import { $setContext, $signal, $toStore } from 'brumate/signals';
  import Reader from './Reader.brm';
  import { Picker } from './ctx.ts';

  let value = $signal('v0');
  let shown = $signal(true);
  $setContext(Picker, $toStore(value));
</script>

<p class="provider">{value}</p>
<button class="p" onClick=(() => (value = value + 'p'))>P</button>
<button class="toggle" onClick=(() => (shown = !shown))>T</button>
<Reader id=0 />
<Reader id=1 />
#if (shown) {
  <Reader id=2 />
}`;

const reader = `<script>
  import { $getContext, $props, $store } from 'brumate/signals';
  import { Picker } from './ctx.ts';

  const { id } = $props<{ id: number }>();
  let value = $store($getContext(Picker));
</script>

<p class=(\`r\${id}\`)>{value}</p>
<button class=(\`w\${id}\`) onClick=(() => (value = value + String(id)))>W</button>`;

const context = `import { createContext } from 'brumate/context';
import type { Context } from 'brumate/context';
import type { Store } from 'brumate/store';

export const Picker: Context<Store<string>> = createContext<Store<string>>('property-picker');
`;

const prepared: { page?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  prepared.page = prepare('provider-store', provider, {
    'Reader.brm': reader,
  });
  mkdirSync(prepared.page.dir, { recursive: true });
  writeFileSync(join(prepared.page.dir, 'ctx.ts'), context);
});
afterAll(() => release(prepared.page!));
afterEach(() => {
  opened?.stop();
  opened = undefined;
});

type Command = { t: 'provider' } | { t: 'reader'; id: number } | { t: 'toggle' };

const commands = fc.array(
  fc.oneof(
    fc.constant<Command>({ t: 'provider' }),
    fc.record({ t: fc.constant('reader' as const), id: fc.integer({ min: 0, max: 2 }) }),
    fc.constant<Command>({ t: 'toggle' }),
  ),
  { minLength: 1, maxLength: 10 },
);

function text(selector: string): string | undefined {
  return document.querySelector(selector)?.textContent ?? undefined;
}

async function scopesOf(prefix: string): Promise<Scope[]> {
  const client = await import('../../../src/runtime/client.ts');
  return [...client.scopes.values()].filter((scope) => scope.m?.startsWith(prefix));
}

describe('the store of a provider', { timeout: longTest }, () => {
  it('stays one object while the value changes and readers come and go', async () => {
    await assertProperty(
      commands,
      async (list) => {
        opened = await open(prepared.page!, {});
        // The page state holds the value, not the store.
        expect(opened.html).toContain('v0');
        let value = 'v0';
        let shown = true;
        // The loader starts the page in the background.
        await vi.waitFor(async () => expect(await scopesOf('Page_')).toHaveLength(1), {
          timeout: 3000,
        });
        const [owner] = await scopesOf('Page_');
        const kept = owner!.v!['property-picker'] as Store<string>;
        expect(Object.values(owner!.st!)).toEqual([kept]);
        const listeners = kept.l.size;
        expect(listeners).toBeGreaterThanOrEqual(3);
        for (const command of list) {
          if (command.t === 'provider') {
            click('.p');
            value += 'p';
          } else if (command.t === 'reader') {
            if (command.id === 2 && !shown) {
              continue;
            }
            click(`.w${command.id}`);
            value += String(command.id);
          } else {
            click('.toggle');
            shown = !shown;
          }
          // oxlint-disable-next-line no-await-in-loop
          await vi.waitFor(
            () => {
              expect(text('.provider')).toBe(value);
              for (const id of shown ? [0, 1, 2] : [0, 1]) {
                expect(text(`.r${id}`)).toBe(value);
              }
              expect(text('.r2') !== undefined).toBe(shown);
            },
            { timeout: 3000 },
          );
          // One store: the provider and scope.st hold the same object, and the readers that
          // are open listen to it (a reader that closed stops).
          // oxlint-disable-next-line no-await-in-loop
          const [again] = await scopesOf('Page_');
          expect(again!.v!['property-picker']).toBe(kept);
          expect(Object.values(again!.st!)).toEqual([kept]);
          expect(kept.get()).toBe(value);
          expect(kept.l.size).toBe(listeners - (shown ? 0 : 1));
        }
        opened.stop();
        opened = undefined;
      },
      { runs: Number(process.env.FC_RUNS) > 0 ? Math.min(Number(process.env.FC_RUNS), 60) : 25 },
    );
  });
});
