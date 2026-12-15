// @vitest-environment happy-dom
/**
 * Machine of `#try` and `#catch` with `reset` (BLK-04).
 *
 * State: `body` (the body shows) or `caught` (the `#catch` body shows with an error),
 * and the value `v` that the body reads. The body throws when `v < 0`.
 *
 * | State  | Command    | Next state | Shows                                              |
 * | ------ | ---------- | ---------- | -------------------------------------------------- |
 * | body   | `set(v)`   | body       | `ok<v>` when `v >= 0`                              |
 * | body   | `set(v)`   | caught     | `caught:<error of v>` when `v < 0`                 |
 * | caught | `set(v)`   | caught     | the first error, once; a later value changes nothing |
 * | caught | `reset`    | body       | `ok<v>` when `v >= 0`                              |
 * | caught | `reset`    | caught     | `caught:<error of v>` when `v < 0`                 |
 *
 * `reset` on a page in `body` is not a command (its button does not exist).
 * RES-12 (second machine): two sibling `#try` blocks, `a` and `b`, each with its own value.
 * A catch record from the server (a start value below 0) replaces its own `#try` and no
 * other. Each block follows the table above on its own.
 *
 * The start state is rendered by the server (`start` prop). A server render that caught
 * an error shows a generic message, and a browser render shows the real one.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { click, longTest, open, prepare, release, settleTo } from './harness.ts';
import type { Opened, Prepared } from './harness.ts';

/**
 * The body holds an effect, so the compiler ships the `#catch` body to the browser. Without
 * browser code in the body, a throw of a binding is not caught (see the `it.fails` below).
 */
const source = `<script>
  import { $effect, $props, $signal } from 'brumate/signals';

  const { start } = $props<{ start: number }>();
  let v = $signal(start);

  function check(value: number): string {
    if (value < 0) {
      throw new Error('bad' + value);
    }
    return 'ok' + value;
  }
</script>

<button class="m2" onClick=(() => (v = -2))>-2</button>
<button class="m1" onClick=(() => (v = -1))>-1</button>
<button class="p0" onClick=(() => (v = 0))>0</button>
<button class="p1" onClick=(() => (v = 1))>1</button>
<main>
  #try {
    <script>
      $effect(() => {
        if (v < -100) {
          throw new Error('unreachable');
        }
      });
    </script>
    <p class="ok">{check(v)}</p>
  } #catch (error, reset) {
    <p class="caught">{String(error)}</p>
    <button class="reset" onClick=reset>Reset</button>
  }
</main>
`;

type Command = { kind: 'set'; value: number } | { kind: 'reset' };

const values = [-2, -1, 0, 1];
const buttonOf = (value: number): string => (value < 0 ? `.m${-value}` : `.p${value}`);

/** The same page with no effect in the body. */
const plain = source
  .replace(/    <script>[\s\S]*?<\/script>\n/, '')
  .replace('$effect, ', '')
  .replace(/  import \{ \$props/, '  import { $props');

/** Two sibling `#try` blocks. The body of each holds an effect, so each ships its `#catch`. */
const twin = `<script>
  import { $effect, $props, $signal } from 'brumate/signals';

  const { startA, startB } = $props<{ startA: number; startB: number }>();
  let a = $signal(startA);
  let b = $signal(startB);

  function check(value: number): string {
    if (value < 0) {
      throw new Error('bad' + value);
    }
    return 'ok' + value;
  }
</script>

<button class="a-bad" onClick=(() => (a = -1))>a-1</button>
<button class="a-ok" onClick=(() => (a = 1))>a1</button>
<button class="b-bad" onClick=(() => (b = -2))>b-2</button>
<button class="b-ok" onClick=(() => (b = 2))>b2</button>
<section class="first">
  #try {
    <script>
      $effect(() => {
        if (a < -100) {
          throw new Error('unreachable');
        }
      });
    </script>
    <p class="ok">{check(a)}</p>
  } #catch (error) {
    <p class="caught">{String(error)}</p>
  }
</section>
<section class="second">
  #try {
    <script>
      $effect(() => {
        if (b < -100) {
          throw new Error('unreachable');
        }
      });
    </script>
    <p class="ok">{check(b)}</p>
  } #catch (error) {
    <p class="caught">{String(error)}</p>
  }
</section>
`;

/** What each of the two `#try` blocks of the twin page shows. */
function twinShown(): string {
  const out: string[] = [];
  for (const name of ['first', 'second']) {
    const section = document.querySelector(`.${name}`)!;
    const ok = section.querySelector('.ok');
    const caught = section.querySelector('.caught');
    if (ok && caught) {
      out.push('both');
    } else if (ok) {
      out.push(ok.textContent!);
    } else if (caught) {
      out.push(`caught:${caught.textContent}`);
    } else {
      out.push('none');
    }
  }
  return out.join(' | ');
}

const prepared: { page?: Prepared; plain?: Prepared; twin?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  prepared.page = prepare('try', source);
  prepared.plain = prepare('try-plain', plain);
  prepared.twin = prepare('try-twin', twin);
});
afterAll(() => {
  if (prepared.page) {
    release(prepared.page);
  }
  if (prepared.plain) {
    release(prepared.plain);
  }
  if (prepared.twin) {
    release(prepared.twin);
  }
});
afterEach(() => {
  opened?.stop();
  opened = undefined;
});

/** `ok<v>` for the body, `caught:<message>` for the catch body, `?` for anything else. */
function actual(): string {
  const shown: string[] = [];
  for (const element of document.querySelectorAll('main > *')) {
    if (element.classList.contains('ok')) {
      shown.push(element.textContent!);
    } else if (element.classList.contains('caught')) {
      shown.push(`caught:${element.textContent}`);
    } else if (!element.classList.contains('reset')) {
      shown.push('?');
    }
  }
  return shown.join();
}

function render(caught: string | undefined, v: number): string {
  return caught === undefined ? `ok${v}` : `caught:${caught}`;
}

const hidden = 'Error: The page could not render this part';

function errorOf(v: number): string | undefined {
  return v < 0 ? `Error: bad${v}` : undefined;
}

const scenario = fc.record({
  start: fc.constantFrom(...values),
  commands: fc.array(
    fc.oneof(
      fc.record({ kind: fc.constant('set' as const), value: fc.constantFrom(...values) }),
      fc.constant({ kind: 'reset' as const }),
    ),
    { minLength: 1, maxLength: 12 },
  ),
});

describe('#try machine', { timeout: longTest }, () => {
  it('shows the catch body once for the first error, and reset renders the body again', async () => {
    await assertProperty(scenario, async ({ start, commands }) => {
      opened = await open(prepared.page!, { start });
      let v = start;
      // The server hides the message of an error it caught, the browser shows it.
      let caught = v < 0 ? hidden : undefined;
      expect(actual()).toBe(render(caught, v));
      for (const command of commands as Command[]) {
        if (command.kind === 'set') {
          v = command.value;
          // The first error stays, and a body that threw does not run again.
          caught ??= errorOf(v);
          click(buttonOf(v));
        } else if (caught === undefined) {
          continue;
        } else {
          click('.reset');
          caught = errorOf(v);
        }
        // oxlint-disable-next-line no-await-in-loop
        await settleTo(actual, render(caught, v));
        expect(actual()).toBe(render(caught, v));
        // One catch body at most, and the reset button only with it.
        expect(document.querySelectorAll('.caught').length).toBe(caught === undefined ? 0 : 1);
        expect(document.querySelectorAll('.reset').length).toBe(caught === undefined ? 0 : 1);
      }
    });
  });

  // Found: a binding that throws on an update is not caught when the body holds no other
  // browser code, so the `#catch` body is not shipped. The docs (effects.md, "Errors in the
  // browser") say that the error of a binding that a write reaches goes to the nearest `#try`.
  // Fixed input: start 1, then set -2. Expected `caught:Error: bad-2`. Found: `ok1` stays and
  // `brumate:error` fires. Proposed fix node: try-binding-throw.
  it.fails('catches the error of a binding that throws on an update, with no other browser code', async () => {
    opened = await open(prepared.plain!, { start: 1 });
    click('.m2');
    await settleTo(actual, 'caught:Error: bad-2');
    expect(actual()).toBe('caught:Error: bad-2');
  });

  it('replaces only its own #try with a catch record, and the two follow their own tables', async () => {
    const twinValues = fc.constantFrom(-1, 0, 2);
    await assertProperty(
      fc.record({
        startA: twinValues,
        startB: twinValues,
        commands: fc.array(fc.constantFrom('a-bad', 'a-ok', 'b-bad', 'b-ok'), {
          minLength: 0,
          maxLength: 8,
        }),
      }),
      async ({ startA, startB, commands }) => {
        opened = await open(prepared.twin!, { startA, startB });
        // The server hides the message of an error it caught.
        const sides = {
          first: {
            v: startA as number,
            caught: startA < 0 ? hidden : (undefined as string | undefined),
          },
          second: {
            v: startB as number,
            caught: startB < 0 ? hidden : (undefined as string | undefined),
          },
        };
        function expectedBoth(): string {
          const out: string[] = [];
          for (const side of [sides.first, sides.second]) {
            out.push(side.caught === undefined ? `ok${side.v}` : `caught:${side.caught}`);
          }
          return out.join(' | ');
        }
        expect(twinShown()).toBe(expectedBoth());
        for (const command of commands) {
          const side = command.startsWith('a') ? sides.first : sides.second;
          const value = { 'a-bad': -1, 'a-ok': 1, 'b-bad': -2, 'b-ok': 2 }[command]!;
          side.v = value;
          if (value < 0) {
            side.caught ??= `Error: bad${value}`;
          }
          click(`.${command}`);
          // oxlint-disable-next-line no-await-in-loop
          await settleTo(twinShown, expectedBoth());
          expect(twinShown()).toBe(expectedBoth());
        }
      },
    );
  });
});
