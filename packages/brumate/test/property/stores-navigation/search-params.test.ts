// @vitest-environment happy-dom
/**
 * `$searchParam` follows the URL (STO-04).
 *
 * Invariant: a signal of `$searchParam` holds the value of the first piece of its name in the
 * query string, or its default when the name is absent. The page never changes the URL when it
 * loads. A write that changes a signal changes the URL once (one `replaceState`), keeps the
 * other pieces as they were written, and gives the new value to every signal of that parameter,
 * in any component. A move of the history gives every signal the value of the new URL.
 *
 * Model: the query string as a list of `[name, piece]` (the text as written), for the names
 * `a` (two signals, in `Page` and in `Mirror`, no default), `b` (default `x`) and `z` (no
 * signal, never changed). The signals show what `URLSearchParams.get` reads from the model.
 *
 * Commands: `write(signal, value)`, `both` (one handler writes `a` and `b`), `history(pieces)`
 * (the URL becomes another one with the same `z`, then `popstate`).
 *
 * Checks after each command: the texts of the three signals, `location.search` equal to the
 * model, and the number of `replaceState` calls (1 for an effective write, else 0).
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { click, longTest, prepare, release } from '../block-machines/harness.ts';
import type { Prepared } from '../block-machines/harness.ts';
import { render } from '../../../src/runtime/server.ts';
import { idle } from '../support/idle.ts';

const page = `<script>
  import { $searchParam } from 'brumate/signals';
  import Mirror from './Mirror.brm';

  let a = $searchParam('a');
  let b = $searchParam('b', { default: 'x' });
  let t = $searchParam('t', { history: 'push' });
</script>

<p class="a">{a ?? 'none'}</p>
<p class="b">{b}</p>
<p class="t">{t ?? 'none'}</p>
<button class="wt0" onClick=(() => (t = null))>0</button>
<button class="wt1" onClick=(() => (t = 'p'))>1</button>
<button class="wt2" onClick=(() => (t = 'q'))>2</button>
<button class="mixed" onClick=(() => { a = 'q'; t = 'q'; })>mixed</button>
<button class="wa0" onClick=(() => (a = null))>0</button>
<button class="wa1" onClick=(() => (a = 'p'))>1</button>
<button class="wa2" onClick=(() => (a = 'a b&c=d'))>2</button>
<button class="wb0" onClick=(() => (b = 'x'))>0</button>
<button class="wb1" onClick=(() => (b = 'y'))>1</button>
<button class="wb2" onClick=(() => (b = 'z'))>2</button>
<button class="both" onClick=(() => { a = 'q'; b = 'z'; })>both</button>
<Mirror />`;

const mirror = `<script>
  import { $searchParam } from 'brumate/signals';

  let a = $searchParam('a');
</script>

<p class="m">{a ?? 'none'}</p>
<button class="wm0" onClick=(() => (a = null))>0</button>
<button class="wm1" onClick=(() => (a = 'p'))>1</button>
<button class="wm2" onClick=(() => (a = 'a b&c=d'))>2</button>`;

type Piece = [name: string, text: string];

/** The text of a piece of a value, as the runtime writes it. */
function encode(name: string, text: string): string {
  return new URLSearchParams({ [name]: text }).toString();
}

const texts: Array<string | null> = [null, 'p', 'a b&c=d'];

type Command =
  | { t: 'wa'; at: number }
  | { t: 'wm'; at: number }
  | { t: 'wb'; at: number }
  | { t: 'both' }
  | { t: 'wt'; at: number }
  | { t: 'mixed' }
  | { t: 'history'; pieces: Piece[] };

const word = fc.constantFrom('p', 'q', 'x', 'y');
const piece = fc.tuple(fc.constantFrom('a', 'b', 't'), word);
const pieces = fc.array(piece, { maxLength: 4 });

const commands = fc.array(
  fc.oneof(
    fc.record({ t: fc.constant('wa' as const), at: fc.integer({ min: 0, max: 2 }) }),
    fc.record({ t: fc.constant('wm' as const), at: fc.integer({ min: 0, max: 2 }) }),
    fc.record({ t: fc.constant('wb' as const), at: fc.integer({ min: 0, max: 2 }) }),
    fc.constant<Command>({ t: 'both' }),
    fc.record({ t: fc.constant('wt' as const), at: fc.integer({ min: 0, max: 2 }) }),
    fc.constant<Command>({ t: 'mixed' }),
    fc.record({ t: fc.constant('history' as const), pieces }),
  ),
  { minLength: 1, maxLength: 8 },
);

const prepared: { page?: Prepared } = {};
let stop: (() => void) | undefined;

beforeAll(() => {
  prepared.page = prepare('search-params', page, { 'Mirror.brm': mirror });
});
afterAll(() => release(prepared.page!));
afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

function textOf(selector: string): string {
  return document.querySelector(selector)!.textContent!;
}

/** Renders the page for `rendered`, puts it at `url` and starts the loader. */
async function resume(url: string, rendered: string): Promise<void> {
  // A page of an earlier case must not stay on.
  stop?.();
  const dir = prepared.page!.dir;
  const server = await import(/* @vite-ignore */ pathToFileURL(join(dir, 'Page.brm.ts')).href);
  const { html, state } = await render(
    server.default,
    {},
    { request: new Request(`http://localhost${rendered}`) },
  );
  history.replaceState(null, '', url);
  document.body.innerHTML = html + state;
  for (const script of document.body.querySelectorAll('script[b-state]')) {
    Object.defineProperty(document, 'currentScript', { configurable: true, value: script });
    // oxlint-disable-next-line no-eval -- The test DOM does not run scripts, so the state record runs here.
    (0, eval)(script.textContent!);
  }
  delete (document as { currentScript?: unknown }).currentScript;
  vi.resetModules();
  const { start } = await import('../../../src/runtime/loader.ts');
  stop = start({
    load: async (id) => {
      const filename = prepared.page!.ids.get(id)!;
      return import(/* @vite-ignore */ pathToFileURL(join(dir, `${filename}.client.ts`)).href);
    },
  });
  // The page registers its parameters with the loader once its code runs.
  await vi.waitFor(
    () => expect(Reflect.get(globalThis, Symbol.for('brumate.search'))).toBeDefined(),
    { timeout: 5000 },
  );
  await idle();
}

/** The first text of a name, as `URLSearchParams.get`. */
function first(list: Piece[], name: string): string | null {
  for (const [key, value] of list) {
    if (key === name) {
      return value;
    }
  }
  return null;
}

function query(list: Piece[]): string {
  return list.length === 0 ? '' : `?${list.map(([name, value]) => encode(name, value)).join('&')}`;
}

/** The model's list after `name` takes `value`: the first piece changes, the others go. */
function edit(list: Piece[], name: string, value: string | null): Piece[] {
  const out: Piece[] = [];
  let done = false;
  for (const [key, old] of list) {
    if (key !== name) {
      out.push([key, old]);
    } else if (!done) {
      done = true;
      if (value !== null) {
        out.push([key, value]);
      }
    }
  }
  if (!done && value !== null) {
    out.push([name, value]);
  }
  return out;
}

describe('$searchParam', { timeout: longTest }, () => {
  it('follows the URL, one write is one URL change, and every signal of a parameter takes it', async () => {
    await assertProperty(
      fc.record({
        initial: fc.array(fc.tuple(fc.constantFrom('a', 'b', 't', 'z'), word), { maxLength: 5 }),
        pre: fc.boolean(),
        list: commands,
      }),
      async ({ initial, pre, list }) => {
        // The pieces are written as they come, so the URL is not normalized.
        let model: Piece[] = initial.map(([name, value]) => [name, value]);
        const url = `/p${query(model)}`;
        // A page prerendered without its query string takes the URL value on load.
        await resume(url, pre ? '/p' : url);
        const entries = history.length;
        const shown = (): void => {
          expect(textOf('.a')).toBe(first(model, 'a') ?? 'none');
          expect(textOf('.m')).toBe(first(model, 'a') ?? 'none');
          expect(textOf('.b')).toBe(first(model, 'b') ?? 'x');
          expect(textOf('.t')).toBe(first(model, 't') ?? 'none');
          expect(location.search).toBe(query(model));
        };
        // The URL never changes when the page loads.
        await vi.waitFor(shown, { timeout: 5000 });
        expect(history.length).toBe(entries);
        const replace = vi.spyOn(history, 'replaceState');
        const push = vi.spyOn(history, 'pushState');
        for (const command of list) {
          replace.mockClear();
          push.mockClear();
          // The calls of `replaceState` and of `pushState` that the command should make.
          let calls = 0;
          let pushes = 0;
          if (command.t === 'history') {
            // The same `z` as before, so the page need not load.
            const z = model.filter(([name]) => name === 'z');
            model = [...command.pieces, ...z];
            history.replaceState(null, '', `/p${query(model)}`);
            window.dispatchEvent(new PopStateEvent('popstate'));
            replace.mockClear();
          } else if (command.t === 'wt' || command.t === 'mixed') {
            click(command.t === 'wt' ? `.wt${command.at}` : '.mixed');
            // Only a signal that changes writes its parameter, so the other pieces stay as written.
            const writes: Array<[string, string | null]> =
              command.t === 'wt'
                ? [['t', [null, 'p', 'q'][command.at]!]]
                : [
                    ['a', 'q'],
                    ['t', 'q'],
                  ];
            const changed = new Set<string>();
            for (const [name, value] of writes) {
              if (first(model, name) !== value) {
                model = edit(model, name, value);
                changed.add(name);
              }
            }
            // One change of the URL for the handler: an entry when a parameter that pushes
            // changed, else a replaced one.
            pushes = changed.has('t') ? 1 : 0;
            calls = changed.size > 0 && !changed.has('t') ? 1 : 0;
          } else if (command.t === 'both') {
            click('.both');
            const was = query(model);
            if (first(model, 'a') !== 'q') {
              model = edit(model, 'a', 'q');
            }
            if ((first(model, 'b') ?? 'x') !== 'z') {
              model = edit(model, 'b', 'z');
            }
            calls = query(model) === was ? 0 : 1;
          } else {
            const name = command.t === 'wb' ? 'b' : 'a';
            const value = command.t === 'wb' ? ['x', 'y', 'z'][command.at]! : texts[command.at]!;
            const selector = `.${command.t}${command.at}`;
            const signal = name === 'b' ? (first(model, 'b') ?? 'x') : first(model, 'a');
            click(selector);
            // A write that changes the signal changes the URL once. `b` writes its default as
            // an absent piece.
            if (signal !== value) {
              const was = query(model);
              model = edit(model, name, name === 'b' && value === 'x' ? null : value);
              calls = query(model) === was ? 0 : 1;
            }
          }
          // oxlint-disable-next-line no-await-in-loop
          await idle();
          // oxlint-disable-next-line no-await-in-loop
          await vi.waitFor(shown, { timeout: 5000 });
          // A moment for a second, unwanted write.
          // oxlint-disable-next-line no-await-in-loop
          await new Promise((done) => setTimeout(done, 5));
          expect(replace).toHaveBeenCalledTimes(calls);
          expect(push).toHaveBeenCalledTimes(pushes);
          shown();
        }
        replace.mockRestore();
        push.mockRestore();
        stop?.();
        stop = undefined;
      },
      { runs: Number(process.env.FC_RUNS) > 0 ? Math.min(Number(process.env.FC_RUNS), 50) : 20 },
    );
  });
});
