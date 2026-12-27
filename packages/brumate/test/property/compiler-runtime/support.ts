import { open, prepare, release } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { visibleMarkup } from '../template-markers/dom.ts';

/**
 * The page of the oracle tests. One generated component, `Inner.brm`, is rendered twice in one page:
 * by the server, which the loader resumes (`.srv`), and by the browser from scratch after a click on
 * `.show` (`.cli`). The model of a test gives the third view. Its three views are the server HTML
 * before the loader runs, the resumed page and the browser render.
 */

/** The longest time that a property may take. `FC_RUNS=2000` needs minutes. */
export { longTest } from '../block-machines/harness.ts';

/** The cases of a property that compiles two pages for each case. */
export function pageRuns(cap = 500): number {
  const wanted = Number(process.env.FC_RUNS ?? 100);
  return Math.min(Number.isInteger(wanted) ? wanted : 100, cap);
}

/** The page that holds the two renders. `attributes` are the props, written in markup. */
export function hostSource(attributes: string): string {
  return [
    '<script>',
    "  import { $signal } from 'brumate/signals';",
    "  import Inner from './Inner.brm';",
    '  let on = $signal(false);',
    '</script>',
    '<button class="show" onClick=(() => (on = true))>Show</button>',
    `<section class="srv"><Inner ${attributes} /></section>`,
    '<section class="cli">',
    '  #if (on) {',
    `    <Inner ${attributes} />`,
    '  }',
    '</section>',
    '',
  ].join('\n');
}

export type Mode = 'server' | 'resume' | 'browser';

export interface Views {
  /** The markup of the root element `main` of each render, as a user sees it. */
  read: (mode: Mode) => string;
  /** Clicks the button with the class in the render of the mode. */
  click: (mode: Mode, name: string) => void;
}

function section(mode: 'resume' | 'browser'): Element {
  const element = document.querySelector(mode === 'resume' ? '.srv' : '.cli');
  if (element === null) {
    throw new Error(`No section for ${mode}`);
  }
  return element;
}

/** The root element of a render, which the generated component writes as `main`. */
function rootOf(container: Element): string {
  const main = container.querySelector('main');
  return main === null ? '(no main)' : visibleMarkup(main);
}

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * Compiles the host and `Inner.brm` (and the files of `extra`), opens the page and gives the three
 * views. `show` renders the browser copy and waits for it. Call `finish` at the end of a case.
 */
export async function openPage(
  name: string,
  inner: string,
  attributes: string,
  extra: Record<string, string> = {},
  options: { show?: boolean } = {},
): Promise<{ views: Views; opened: Opened; prepared: Prepared; finish: () => void }> {
  const prepared = prepare(name, hostSource(attributes), { 'Inner.brm': inner, ...extra });
  const opened = await open(prepared, {});
  // The server HTML, before the loader and the state records change it.
  const template = document.createElement('template');
  template.innerHTML = opened.html;
  const server = rootOf(template.content as unknown as Element);
  const views: Views = {
    read(mode) {
      return mode === 'server' ? server : rootOf(section(mode));
    },
    click(mode, button) {
      if (mode === 'server') {
        throw new Error('The server render has no events');
      }
      const element = section(mode).querySelector<HTMLElement>(`.${button}`);
      if (element === null) {
        throw new Error(`No button ${button} in ${mode}`);
      }
      element.click();
    },
  };
  // The browser renders its copy from scratch.
  if (options.show !== false) {
    document.querySelector<HTMLElement>('.show')!.click();
    const deadline = Date.now() + 3000;
    while (rootOf(section('browser')) === '(no main)' && Date.now() < deadline) {
      // oxlint-disable-next-line no-await-in-loop -- Waits for the render of the click.
      await pause(1);
    }
    await pause(3);
  }
  return {
    views,
    opened,
    prepared,
    finish() {
      opened.stop();
      release(prepared);
    },
  };
}

/**
 * Waits until `read` gives `expected`, for at most 3 s, then a moment for late changes. It returns
 * the last value, so a test compares it and prints both.
 */
export async function settled(read: () => string, expected: string): Promise<string> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && read() !== expected) {
    // oxlint-disable-next-line no-await-in-loop -- The steps of a case run in order.
    await pause(1);
  }
  await pause(4);
  return read();
}

/** Throws when a condition fails, so a check can run inside a branch. */
export function check(ok: boolean, message: string): void {
  if (!ok) {
    throw new Error(message);
  }
}

/** The text that a test prints with a failure: the source and the views side by side. */
export function describeCase(source: string, lines: string[]): string {
  return `${lines.join('\n')}\n--- source ---\n${source}`;
}
