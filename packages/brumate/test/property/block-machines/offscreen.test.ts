// @vitest-environment happy-dom
/**
 * Machine of `#offscreen` (BLK-06, SCP-16).
 *
 * | State        | Command  | Next state   | Effects on the page                                         |
 * | ------------ | -------- | ------------ | ----------------------------------------------------------- |
 * | unrendered   | `toggle` | shown        | the body renders now, no effect runs yet                    |
 * | shown        | `toggle` | hidden       | nodes stay, `display: none !important`, top-level text goes |
 * | hidden       | `toggle` | shown        | `display` and text come back, the same nodes and input value |
 * | shown        | `bump`   | shown        | the text updates, an effect that is live cleans up, runs    |
 * | hidden       | `bump`   | hidden       | the text updates, no effect runs, the values changed        |
 * | shown        | `type`   | shown        | the input keeps what was typed                              |
 *
 * `unrendered` is a body that is hidden at the start: the server does not render it.
 * Oracle for effects, from the docs (control-flow.md "#offscreen", effects.md "Effects"):
 * the cleanup of a live effect runs when the body hides. Nothing runs while it is hidden.
 * When it shows, an effect that ran before, or whose values changed while it was hidden,
 * runs once with the current values. An effect that never ran and whose values did not
 * change does not run. The browser runs no effect at resume or at the first render, only
 * after a write, so an effect "ran before" only after a write that reached it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { check, click, longTest, open, prepare, release, settleTo } from './harness.ts';
import type { Opened, Prepared } from './harness.ts';

const source = `<script>
  import { $effect, $props, $signal } from 'brumate/signals';

  const { start } = $props<{ start: boolean }>();
  let on = $signal(start);
  let count = $signal(0);

  function log(entry: string): void {
    ((globalThis as { blockLog?: string[] }).blockLog ??= []).push(entry);
  }
</script>

<button class="toggle" onClick=(() => (on = !on))>Toggle</button>
<button class="bump" onClick=(() => count++)>Bump</button>
<main>
  #offscreen (on) {
    <script>
      let draft = $signal('');

      $effect(() => {
        log(\`up \${count}\`);
        return () => log('down');
      });
    </script>
    <section class="panel" style="display: grid">
      <input class="draft" aria-label="Draft" value=draft onInput=((event) => (draft = event.currentTarget.value))>
      <p class="count">{count}</p>
    </section>
    Total {count}
  }
</main>
`;

type Command = { kind: 'toggle' } | { kind: 'bump' } | { kind: 'type'; text: string };

class Model {
  on: boolean;
  rendered: boolean;
  count = 0;
  typed = '';
  /** The effect has a cleanup that has not run. */
  live = false;
  /** The effect ran at least once. */
  ran = false;
  /** A value that the effect reads changed while the body was hidden. */
  changed = false;
  log: string[] = [];

  constructor(start: boolean) {
    this.on = start;
    this.rendered = start;
  }

  /** The browser rendered the body, so the server did not. */
  byBrowser = false;

  canRun(command: Command): boolean {
    // A write while a body that the browser rendered is hidden shows its top-level text
    // again. That is pinned by the `it.fails` below, so the machine does not take that step.
    if (command.kind === 'bump') {
      return this.on || !this.byBrowser;
    }
    return command.kind !== 'type' || (this.on && this.rendered);
  }

  apply(command: Command): void {
    switch (command.kind) {
      case 'toggle': {
        this.on = !this.on;
        if (!this.on) {
          this.changed = false;
          if (this.live) {
            this.log.push('down');
          }
          this.live = false;
        } else if (!this.rendered) {
          this.rendered = true;
          this.byBrowser = true;
        } else if (this.ran || this.changed) {
          this.log.push(`up ${this.count}`);
          this.live = true;
          this.ran = true;
          this.changed = false;
        }
        return;
      }
      case 'bump': {
        this.count++;
        if (this.on) {
          if (this.live) {
            this.log.push('down');
          }
          this.log.push(`up ${this.count}`);
          this.live = true;
          this.ran = true;
        } else {
          this.changed = true;
        }
        return;
      }
      case 'type': {
        this.typed = command.text;
        return;
      }
    }
  }

  /** The page as a string: `-` before the body renders, else display, count, text, input. */
  expected(): string {
    if (!this.rendered) {
      return '-';
    }
    const display = this.on ? 'grid' : 'none';
    const total = this.on ? `Total ${this.count}` : '';
    return `${display}|${this.count}|${total}|${this.typed}`;
  }
}

const prepared: { page?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  prepared.page = prepare('offscreen', source);
});
afterAll(() => prepared.page && release(prepared.page));
afterEach(() => {
  opened?.stop();
  opened = undefined;
});

function log(): string[] {
  return ((globalThis as { blockLog?: string[] }).blockLog ??= []);
}

function actual(): string {
  const panel = document.querySelector<HTMLElement>('main .panel');
  if (panel === null) {
    return '-';
  }
  // The top-level text of the body, outside the section.
  let total = '';
  for (const node of document.querySelector('main')!.childNodes) {
    if (node.nodeType === 3) {
      total += node.textContent!;
    }
  }
  total = total.replace(/\s+/g, ' ').trim();
  const input = panel.querySelector<HTMLInputElement>('.draft')!;
  return `${panel.style.display}|${panel.querySelector('.count')!.textContent}|${total}|${input.value}`;
}

const scenario = fc.record({
  start: fc.boolean(),
  commands: fc.array(
    fc.oneof(
      { weight: 3, arbitrary: fc.constant({ kind: 'toggle' as const }) },
      { weight: 3, arbitrary: fc.constant({ kind: 'bump' as const }) },
      {
        weight: 1,
        arbitrary: fc.record({
          kind: fc.constant('type' as const),
          text: fc.constantFrom('a', 'bc', 'hello'),
        }),
      },
    ),
    { minLength: 1, maxLength: 14 },
  ),
});

describe('#offscreen machine', { timeout: longTest }, () => {
  it('keeps and hides the body, restores it as it was, and pauses and resumes its effects', async () => {
    await assertProperty(scenario, async ({ start, commands }) => {
      delete (globalThis as { blockLog?: string[] }).blockLog;
      opened = await open(prepared.page!, { start });
      const model = new Model(start);
      expect(actual()).toBe(model.expected());
      const panel = document.querySelector('main .panel');
      const input = document.querySelector('main .draft');
      let first: { panel: Element; input: Element } | undefined =
        panel && input ? { panel, input } : undefined;
      for (const command of commands as Command[]) {
        if (!model.canRun(command)) {
          continue;
        }
        if (command.kind === 'toggle') {
          click('.toggle');
        } else if (command.kind === 'bump') {
          click('.bump');
        } else {
          const field = document.querySelector<HTMLInputElement>('main .draft')!;
          field.value = command.text;
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
        model.apply(command);
        // oxlint-disable-next-line no-await-in-loop
        await settleTo(actual, model.expected());
        expect(actual()).toBe(model.expected());
        expect(log()).toEqual(model.log);
        // The nodes of a body that rendered stay the same, shown or hidden.
        const now = document.querySelector('main .panel');
        if (now !== null) {
          first ??= { panel: now, input: document.querySelector('main .draft')! };
          check(now === first.panel, 'the body has a new section');
          check(document.querySelector('main .draft') === first.input, 'the input is new');
        }
      }
    });
  });

  // Found: the top-level text of a body that the browser rendered shows again when a write
  // reaches it while it is hidden. BLK-06 says a hidden body keeps the text it had, so a
  // hidden body shows no text. Fixed input: start hidden, toggle (render), toggle (hide),
  // bump. Expected no text outside the section. Found `1` in `main`. A body that the server
  // rendered does not do this. Proposed fix node: offscreen-hidden-text-update.
  it.fails('shows no top-level text while a body that the browser rendered is hidden', async () => {
    opened = await open(prepared.page!, { start: false });
    click('.toggle');
    await settleTo(actual, 'grid|0|Total 0|');
    click('.toggle');
    await settleTo(actual, 'none|0||');
    click('.bump');
    await settleTo(actual, 'none|1||');
    expect(actual()).toBe('none|1||');
  });

  // An effect that never ran does not run when the body shows, unless a value changed.
  it('does not run an effect that never ran when the body shows again with no change', async () => {
    delete (globalThis as { blockLog?: string[] }).blockLog;
    opened = await open(prepared.page!, { start: true });
    click('.toggle');
    await settleTo(actual, 'none|0||');
    click('.toggle');
    await settleTo(actual, 'grid|0|Total 0|');
    expect(log()).toEqual([]);
    // A write while it is hidden makes the one run, with the current value.
    click('.toggle');
    await settleTo(actual, 'none|0||');
    click('.bump');
    click('.bump');
    await settleTo(actual, 'none|2||');
    expect(log()).toEqual([]);
    click('.toggle');
    await settleTo(actual, 'grid|2|Total 2|');
    expect(log()).toEqual(['up 2']);
  });
});
