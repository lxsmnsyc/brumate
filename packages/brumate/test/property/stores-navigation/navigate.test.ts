// @vitest-environment happy-dom
/* oxlint-disable vitest/no-conditional-expect -- A model test checks the page after the command that ran, so the checks follow the kind of command. */
/**
 * Client navigation (NAV-01, NAV-02).
 *
 * NAV-01: a visit keeps the layouts that stay the same, replaces only the routes that differ,
 * and a visit that started later is never undone by an older one.
 *
 * Model of the page: a chain of route keys from the outermost slot to the innermost one. A key
 * `L*` is a layout that holds a slot, the last key `P*` is a page. The page shows one element
 * for each key, in order, and one for the shell.
 *
 * Model of a visit from chain `old` to chain `next`: the layout at depth `d` stays when
 * `d` is not the last depth of `next` and `old[d] === next[d]`. The first depth that does not
 * stay is replaced with everything below it. Elements of the shell and of the layouts that
 * stay are the same DOM nodes; every other element is new. The visit reports `partial`.
 *
 * Overlap: visits start in order, each with a response that takes some time. A newer visit
 * aborts the older ones. Whatever the delays, the last visit started is the page that stays.
 *
 * NAV-02: the head of the new page is the head of the page after the visit, where a stylesheet
 * is the same by its URL, an inline style by its component (`b-style`) and any other element by
 * its markup, and an element in both heads stays the same DOM node. A full swap drops the
 * stylesheets and styles that the new page lacks; a swap of routes keeps them.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { longTest } from '../block-machines/harness.ts';
import { navigate } from '../../../src/runtime/navigate.ts';
import type { NavigationReport } from '../../../src/runtime/navigate.ts';

/** The state record of a page whose IDs start at `base` and end before `next`. */
function state(base: number, next: number): string {
  const root = base > 0 ? ` b-root="${base}"` : '';
  return `<script b-state b-scopes b-next="${next}" b-route="root"${root}>$bR(($R,$b)=>({}))</script>`;
}

/** The markup of the region at depth `d` of a chain, with the regions below it. */
function region(chain: string[], d: number, base: number): string {
  if (d >= chain.length) {
    return '';
  }
  const key = chain[d]!;
  const inner = key.startsWith('P')
    ? `<p class="${key}">${key}</p>`
    : `<aside class="${key}" b-b="${base + d + 1}:0">${key}</aside>${region(chain, d + 1, base)}`;
  return `<!--R${base + d}:children:${base + d + 1}:${encodeURIComponent(key)}-->${inner}<!--/R-->`;
}

/** The body of a page whose scope IDs start at `base`. */
function pageBody(chain: string[], base: number): string {
  return (
    `<nav class="shell" b-b="${base}:0">Menu</nav><main>${region(chain, 0, base)}</main>` +
    state(base, base + chain.length + 1)
  );
}

/** The elements that the chain shows in `main`, in order. */
function shown(): Element[] {
  return [...document.querySelectorAll('main > aside, main > p')];
}

const layouts = ['L1', 'L2', 'L3'];
const leaves = ['P1', 'P2'];

const chain = fc
  .tuple(fc.array(fc.constantFrom(...layouts), { maxLength: 3 }), fc.constantFrom(...leaves))
  .map(([above, leaf]) => above.concat(leaf));

/** The first depth that is replaced when the page goes from `old` to `next`. */
function replacedAt(old: string[], next: string[]): number {
  for (let d = 0; d < next.length; d++) {
    if (!(d < next.length - 1 && d < old.length && old[d] === next[d])) {
      return d;
    }
  }
  return next.length;
}

/**
 * A response that comes after `delay` ms, with a body that ends `late` ms after it. The request
 * fails when it is aborted before the response, as a fetch does.
 */
function later(
  make: () => string,
  delay: number,
  signal: AbortSignal | undefined,
  late = 0,
  options: { abortsBody?: boolean; head?: string } = {},
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const text = `<!doctype html><html><head><title>t</title>${options.head ?? ''}</head><body>${make()}</body></html>`;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          // A fetch fails the body that is still coming when its request is aborted.
          if (options.abortsBody) {
            signal?.addEventListener('abort', () => {
              try {
                controller.error(new DOMException('Aborted', 'AbortError'));
              } catch {
                // The body ended already.
              }
            });
          }
          setTimeout(() => {
            try {
              controller.enqueue(new TextEncoder().encode(text));
              controller.close();
            } catch {
              // The reader gave up, such as for a visit that a newer one replaced.
            }
          }, late);
        },
      });
      resolve(new Response(body, { headers: { 'content-type': 'text/html' } }));
    }, delay);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });
}

beforeAll(() => {
  // The DOM environment would fetch the stylesheets.
  const { settings } = (window as unknown as { happyDOM: { settings: Record<string, boolean> } })
    .happyDOM;
  settings.disableCSSFileLoading = true;
  settings.handleDisabledFileLoadingAsSuccess = true;
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  history.replaceState(null, '', '/');
});

describe('client navigation', { timeout: longTest }, () => {
  it('keeps the layouts that stay and replaces the routes that differ (NAV-01)', async () => {
    await assertProperty(
      fc.record({ first: chain, visits: fc.array(chain, { minLength: 1, maxLength: 5 }) }),
      async ({ first, visits }) => {
        document.head.innerHTML = '<title>A</title>';
        document.body.innerHTML = pageBody(first, 0);
        let current = first;
        let count = 0;
        for (const next of visits) {
          const before = shown();
          const shell = document.querySelector('nav.shell');
          let base = -1;
          vi.stubGlobal(
            'fetch',
            vi.fn(async (_url: string, init: RequestInit) => {
              base = Number(new Headers(init.headers).get('x-brumate-base'));
              return later(() => pageBody(next, base), 0, init.signal ?? undefined);
            }),
          );
          const reports: NavigationReport[] = [];
          vi.stubGlobal(Symbol.for('brumate.devtools') as never, {
            navigated: (report: NavigationReport) => reports.push(report),
          });
          let partial: boolean | undefined;
          // oxlint-disable-next-line no-await-in-loop
          await navigate({
            url: `/v${++count}`,
            push: true,
            leave: async (value) => {
              partial = value;
            },
            enter: () => {},
          });
          const at = replacedAt(current, next);
          const after = shown();
          // The page shows the new chain, one element for each key.
          expect(after.map((element) => element.textContent)).toEqual(next);
          // The shell and the layouts that stay are the same nodes; the rest are new.
          expect(document.querySelector('nav.shell')).toBe(shell);
          for (const [depth, element] of after.entries()) {
            if (depth < at) {
              expect(element).toBe(before[depth]);
            } else {
              expect(before).not.toContain(element);
            }
          }
          expect(partial).toBe(true);
          // The report names the one place that was replaced.
          expect(reports).toHaveLength(1);
          expect(reports[0]!.full).toBe(false);
          expect(reports[0]!.replaced).toHaveLength(1);
          // One start and one end marker for each region, so no region is twice in the page.
          const comments: string[] = [];
          const walker = document.createTreeWalker(document.body, 128);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            comments.push((node as Comment).data);
          }
          expect(comments.filter((data) => data.startsWith('R'))).toHaveLength(next.length);
          expect(comments.filter((data) => data === '/R')).toHaveLength(next.length);
          expect(location.pathname).toBe(`/v${count}`);
          current = next;
        }
      },
      { runs: Number(process.env.FC_RUNS) > 0 ? Math.min(Number(process.env.FC_RUNS), 300) : 100 },
    );
  });

  it('never lets an older visit undo a newer one (NAV-01)', async () => {
    await assertProperty(
      fc.record({
        first: chain,
        visits: fc.array(
          fc.record({
            chain,
            delay: fc.integer({ min: 0, max: 4 }),
            late: fc.integer({ min: 0, max: 4 }),
            gap: fc.integer({ min: 0, max: 4 }),
            leaveDelay: fc.constantFrom(0, 0, 30, 60),
            slowSheet: fc.boolean(),
            abortsBody: fc.boolean(),
          }),
          { minLength: 2, maxLength: 4 },
        ),
      }),
      async ({ first, visits }) => {
        document.head.innerHTML = '<title>A</title>';
        document.body.innerHTML = pageBody(first, 0);
        const done: Promise<void>[] = [];
        // What happened, in order: `start:i`, `leave:i` and `enter:i` for the i-th visit.
        const log: string[] = [];
        let count = 0;
        for (const [index, visit] of visits.entries()) {
          const number = index + 1;
          // A stylesheet that never loads holds a visit until a newer one stops it, so the last
          // visit has none.
          const sheet =
            visit.slowSheet && index < visits.length - 1
              ? `<link rel="stylesheet" href="/slow-${number}.css">`
              : '';
          vi.stubGlobal(
            'fetch',
            vi.fn(async (_url: string, init: RequestInit) => {
              const base = Number(new Headers(init.headers).get('x-brumate-base'));
              return later(
                () => pageBody(visit.chain, base),
                visit.delay * 5,
                init.signal ?? undefined,
                visit.late * 5,
                { abortsBody: visit.abortsBody, head: sheet },
              );
            }),
          );
          log.push(`start:${number}`);
          done.push(
            navigate({
              url: `/v${++count}`,
              push: true,
              leave: async () => {
                log.push(`leave:${number}`);
                await new Promise((resolve) => setTimeout(resolve, visit.leaveDelay));
              },
              enter: () => {
                log.push(`enter:${number}`);
              },
            }),
          );
          // oxlint-disable-next-line no-await-in-loop
          await new Promise((resolve) => setTimeout(resolve, visit.gap * 5));
        }
        // No visit fails, whether it was stopped or not.
        await Promise.all(done);
        // The last visit that started is the page, however the delays fall.
        const last = visits.at(-1)!;
        expect(shown().map((element) => element.textContent)).toEqual(last.chain);
        expect(location.pathname).toBe(`/v${count}`);
        expect(document.querySelectorAll('nav.shell')).toHaveLength(1);
        // The last visit leaves and enters once. An older visit does neither once a newer one
        // started: it may have left before, but it never enters.
        const total = visits.length;
        expect(log.filter((entry) => entry === `leave:${total}`)).toHaveLength(1);
        expect(log.filter((entry) => entry === `enter:${total}`)).toHaveLength(1);
        for (const [at, entry] of log.entries()) {
          const [kind, id] = entry.split(':');
          if (kind === 'start') {
            continue;
          }
          const newer = log.indexOf(`start:${Number(id) + 1}`);
          const stale = newer !== -1 && newer < at;
          if (kind === 'enter') {
            expect(stale).toBe(false);
          }
          // A visit leaves at most once, and enters at most once.
          expect(log.filter((other) => other === entry)).toHaveLength(1);
        }
        // Whoever left a page also stopped before a newer visit: a `leave` after the start of a
        // newer visit means the visit passed its guard late.
        for (const [at, entry] of log.entries()) {
          if (entry.startsWith('leave:')) {
            const id = Number(entry.split(':')[1]);
            const newer = log.slice(0, at).some((other) => {
              const [kind, number] = other.split(':');
              return kind === 'start' && Number(number) > id;
            });
            expect(newer).toBe(false);
          }
        }
      },
      { runs: Number(process.env.FC_RUNS) > 0 ? Math.min(Number(process.env.FC_RUNS), 200) : 60 },
    );
  });

  it('replaces the whole page for a form post or a reload (NAV-01)', async () => {
    await assertProperty(
      fc.record({ first: chain, next: chain, reload: fc.boolean() }),
      async ({ first, next, reload }) => {
        document.head.innerHTML = '<title>A</title>';
        document.body.innerHTML = pageBody(first, 0);
        const shell = document.querySelector('nav.shell');
        const before = shown();
        vi.stubGlobal(
          'fetch',
          vi.fn(async (_url: string, init: RequestInit) => {
            const base = Number(new Headers(init.headers).get('x-brumate-base'));
            return later(() => pageBody(next, base), 0, init.signal ?? undefined);
          }),
        );
        let partial: boolean | undefined;
        await navigate({
          url: '/post',
          push: true,
          ...(reload ? { reload: true } : { init: { method: 'POST' } }),
          leave: async (value) => {
            partial = value;
          },
          enter: () => {},
        });
        // Nothing is kept: a form can change what shows anywhere on the page.
        expect(partial).toBe(false);
        expect(shown().map((element) => element.textContent)).toEqual(next);
        expect(document.querySelector('nav.shell')).not.toBe(shell);
        for (const element of shown()) {
          expect(before).not.toContain(element);
        }
      },
    );
  });
});

type HeadItem =
  | { t: 'sheet'; n: number; absolute: boolean; extra: number }
  | { t: 'style'; n: number; nonce: number }
  | { t: 'meta'; n: number; value: number };

const item = fc.oneof(
  fc.record({
    t: fc.constant('sheet' as const),
    n: fc.integer({ min: 0, max: 3 }),
    absolute: fc.boolean(),
    extra: fc.integer({ min: 0, max: 2 }),
  }),
  fc.record({
    t: fc.constant('style' as const),
    n: fc.integer({ min: 0, max: 3 }),
    nonce: fc.integer({ min: 0, max: 2 }),
  }),
  fc.record({
    t: fc.constant('meta' as const),
    n: fc.integer({ min: 0, max: 2 }),
    value: fc.integer({ min: 0, max: 1 }),
  }),
);

/** The markup of a head element, which differs in details that do not make it another one. */
function headMarkup(entry: HeadItem): string {
  if (entry.t === 'sheet') {
    const href = entry.absolute ? `http://localhost:3000/s${entry.n}.css` : `/s${entry.n}.css`;
    return `<link rel="stylesheet" href="${href}" data-extra="${entry.extra}">`;
  }
  if (entry.t === 'style') {
    return `<style b-style="C${entry.n}" nonce="n${entry.nonce}">c${entry.nonce}{}</style>`;
  }
  return `<meta name="m${entry.n}" content="v${entry.value}">`;
}

/** What makes two head elements the same one. */
function identity(entry: HeadItem): string {
  if (entry.t === 'sheet') {
    return `sheet:${entry.n}`;
  }
  return entry.t === 'style' ? `style:${entry.n}` : `meta:${entry.n}:${entry.value}`;
}

/** The head of a page: one element for each identity, the first one that the list names. */
function unique(list: HeadItem[]): HeadItem[] {
  const seen = new Set<string>();
  const out: HeadItem[] = [];
  for (const entry of list) {
    if (!seen.has(identity(entry))) {
      seen.add(identity(entry));
      out.push(entry);
    }
  }
  return out;
}

/** The identity of an element of the page's head, as the model names it. */
function identityOf(element: Element): string {
  if (element.matches('link')) {
    return `sheet:${/s(\d)\.css/.exec(element.getAttribute('href')!)![1]}`;
  }
  if (element.matches('style')) {
    return `style:${element.getAttribute('b-style')!.slice(1)}`;
  }
  return `meta:${element.getAttribute('name')!.slice(1)}:${element.getAttribute('content')!.slice(1)}`;
}

describe('head of a navigation (NAV-02)', { timeout: longTest }, () => {
  // The DOM environment loads no file, so a preload of a stylesheet ends here, as it does in a browser.
  let loads: MutationObserver | undefined;
  beforeAll(() => {
    loads = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element && node.matches('link[rel="preload"]')) {
            queueMicrotask(() => node.dispatchEvent(new Event('load')));
          }
        }
      }
    });
    loads.observe(document.head, { childList: true });
  });
  afterAll(() => loads?.disconnect());

  it('keeps what both heads have by URL, component or markup, and never loads a style again', async () => {
    await assertProperty(
      fc.record({
        before: fc.array(item, { maxLength: 6 }),
        after: fc.array(item, { maxLength: 6 }),
        routes: fc.boolean(),
      }),
      async ({ before, after, routes }) => {
        const old = unique(before);
        const next = unique(after);
        document.head.innerHTML = old.map(headMarkup).join('');
        document.body.innerHTML = routes ? pageBody(['L1', 'P1'], 0) : '<p>old</p>';
        const kept = new Map<string, Element>();
        for (const element of document.head.children) {
          kept.set(identityOf(element), element);
        }
        vi.stubGlobal(
          'fetch',
          vi.fn(
            async (_url: string, init: RequestInit) =>
              new Response(
                `<!doctype html><html><head>${next.map(headMarkup).join('')}</head><body>${
                  routes
                    ? pageBody(
                        ['L1', 'P2'],
                        Number(new Headers(init.headers).get('x-brumate-base')),
                      )
                    : '<p>new</p>'
                }</body></html>`,
                { headers: { 'content-type': 'text/html' } },
              ),
          ),
        );
        await navigate({ url: '/next', push: true, leave: async () => {}, enter: () => {} });
        // The expected identities: the new head, and for a swap of routes the sheets and styles
        // of the old head too, which the kept layouts can use.
        const expected = new Set(next.map(identity));
        if (routes) {
          for (const entry of old) {
            if (entry.t !== 'meta') {
              expected.add(identity(entry));
            }
          }
        }
        const present = [...document.head.children]
          .filter((element) => element.matches('link, style[b-style], meta[name^="m"]'))
          .map(identityOf);
        expect(new Set(present)).toEqual(expected);
        // Each identity once.
        expect(present).toHaveLength(expected.size);
        // An element of the old head that the new head also has is the same node.
        for (const entry of next) {
          const same = kept.get(identity(entry));
          if (same) {
            expect(document.head.contains(same)).toBe(true);
          }
        }
        document.head.innerHTML = '';
        history.replaceState(null, '', '/');
      },
    );
  });
});
