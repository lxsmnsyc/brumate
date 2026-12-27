// @vitest-environment happy-dom
import * as fc from 'fast-check';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertProperty } from '../support/run.ts';
import {
  applyInOrder,
  applyStream,
  pageMarkup,
  resetSwaps,
  scopesOf,
  stateRecords,
  withCatches,
  withoutModuleNames,
} from './dom.ts';
import { arbitraryDeferPage, arbitraryProps, printDeferPage } from './defer-pages.ts';
import {
  SHARED,
  UNUSED,
  arbitraryPage,
  arbitraryThrowPage,
  arbitrarySchedule,
  cleanPages,
  gatesOf,
  loadServer,
  printPage,
  runPage,
  tick,
} from './pages.ts';
import type { Body, PageSpec, Run, Schedule } from './pages.ts';
import {
  RequestEvent,
  deferTarget,
  memo,
  read,
  render,
  renderToStream,
} from '../../../src/runtime/server.ts';

beforeEach(() => {
  // Failing bodies log their errors, which these tests expect.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  resetSwaps();
  document.body.innerHTML = '';
});

afterAll(() => {
  cleanPages();
});

/** A page, and two schedules for it. */
function arbitraryRuns(
  failures = false,
): fc.Arbitrary<{ spec: PageSpec; first: Schedule; second: Schedule }> {
  return arbitraryPage().chain((spec) =>
    fc
      .tuple(arbitrarySchedule(spec, failures), arbitrarySchedule(spec, failures))
      .map(([first, second]) => ({ spec, first, second: { ...second, failing: first.failing } })),
  );
}

/** Applies a run and reads the page: its markup, and the scopes of its state records. */
function readPage(run: Run, inOrder: boolean): { markup: string; scopes: string[] } {
  if (inOrder) {
    applyInOrder(run);
  } else {
    applyStream(run);
  }
  const markup = withoutModuleNames(withCatches(pageMarkup()));
  return { markup, scopes: scopesOf(stateRecords()) };
}

describe('server rendering and streaming', () => {
  it('STR-01, STR-02, STR-10: the page after the swaps and the page in order are the page of the model, whatever the order of the data', async () => {
    await assertProperty(arbitraryRuns(), async ({ spec, first, second }) => {
      const source = printPage(spec);
      const expected = expectPage(spec, new Set());
      const ids = modelIds(spec);
      const one = readPage(await runPage(source, first), false);
      checkPage(one.markup, spec, expected, ids);
      const two = readPage(await runPage(source, second), false);
      checkPage(two.markup, spec, expected, ids);
      const orderedRun = await runPage(source, first, { inOrder: true });
      // STR-07: every body is ready before the page is sent, so no body follows it.
      expect(orderedRun.chunks.join('').includes('<template b-l=')).toBe(false);
      const ordered = readPage(orderedRun, true);
      checkPage(ordered.markup, spec, expected, ids);
      // The markup holds the scope and block IDs, so it is the same for every order.
      expect(two.markup).toBe(one.markup);
      expect(ordered.markup).toBe(one.markup);
      // The scopes that the records declare are the same set.
      expect(two.scopes).toEqual(one.scopes);
      expect(ordered.scopes).toEqual(one.scopes);
    });
  }, 120_000);

  it('STR-03, STR-04: each memo computes once on its first read, and a memo nothing reads never computes', async () => {
    await assertProperty(arbitraryRuns(), async ({ spec, first }) => {
      const source = printPage(spec);
      for (const inOrder of [false, true]) {
        // oxlint-disable-next-line no-await-in-loop -- The runs of one source must not overlap.
        const run = await runPage(source, first, { inOrder });
        for (const id of gatesOf(spec)) {
          expect(run.calls.get(id), `gate ${id}, in order ${inOrder}`).toBe(1);
        }
        expect(run.calls.has(UNUSED)).toBe(false);
        // A memo that read a loading memo has its value once the load settles.
        readPage(run, inOrder);
        for (const body of allBodies(spec)) {
          expect(document.querySelector(`.b${body.id}`)?.textContent).toBe(textOf(body));
        }
      }
    });
  }, 120_000);

  it('STR-05, STR-14: a body that fails changes no other body, and ends in a catch or a fail, not both', async () => {
    await assertProperty(arbitraryRuns(true), async ({ spec, first }) => {
      const source = printPage(spec);
      const expected = expectPage(spec, new Set(first.failing));
      const streamed = await runPage(source, first);
      const after = readPage(streamed, false);
      // Each body shows its value, its fallback, its catch, or nothing when a body around it failed.
      checkPage(after.markup, spec, expected, modelIds(spec));
      // A failed body that has a `#try` sends one catch record for each failed body, even when a `#try` holds two, and one without sends a fail record.
      const sent = streamed.chunks.join('');
      const catches = sent.match(/b-catch="/g)?.length ?? 0;
      const fails = sent.match(/b-fail="/g)?.length ?? 0;
      expect({ fails, catches }).toEqual({ fails: expected.bare, catches: expected.catchRecords });
    });
  }, 120_000);

  it('STR-02, STR-06: the page in order is the page of the model, and has the scopes of the streamed page', async () => {
    await assertProperty(arbitraryRuns(true), async ({ spec, first }) => {
      const source = printPage(spec);
      const expected = expectPage(spec, new Set(first.failing));
      const after = readPage(await runPage(source, first), false);
      const ordered = readPage(await runPage(source, first, { inOrder: true }), true);
      checkPage(ordered.markup, spec, expected, modelIds(spec));
      expect(ordered.markup).toBe(after.markup);
      expect(ordered.scopes).toEqual(after.scopes);
    });
  }, 120_000);

  it('STR-06: a `#try` body that opens a block and throws leaves no scope of its own, and the numbers of the rest stay', async () => {
    await assertProperty(arbitraryThrowPage(), async (spec) => {
      const gates = { early: gatesOf(spec), late: [], failing: [] };
      // The scopes inside the `#try` of a body that throws: its block IDs start with the `#try` ID.
      const lost = [...modelIds(spec)]
        .filter(([id]) => allBodies(spec).find((body) => body.id === id)!.throws)
        .map(([, scope]) => `${scope.slice(0, -'.0.0'.length)}.`);
      const kept = (text: string): boolean => !lost.some((prefix) => text.startsWith(prefix));
      for (const inOrder of [false, true]) {
        // oxlint-disable-next-line no-await-in-loop -- The runs of one source must not overlap.
        const thrown = readPage(await runPage(printPage(spec), gates, { inOrder }), inOrder);
        // oxlint-disable-next-line no-await-in-loop -- The runs of one source must not overlap.
        const calm = readPage(
          await runPage(printPage(spec, { calm: true }), gates, { inOrder }),
          inOrder,
        );
        expect(thrown.scopes).toEqual(calm.scopes.filter(kept));
        expect(buttonScopes(thrown.markup)).toEqual(buttonScopes(calm.markup).filter(kept));
      }
    });
  }, 120_000);

  it('STR-08: the first render sends the whole document, and the bodies follow it', async () => {
    await assertProperty(arbitraryRuns(), async ({ spec, first }) => {
      const module = await loadServer(printPage(spec, { document: true }));
      const stream = renderToStream(module.default as never, {}, { inOrder: false });
      const reader = stream.getReader();
      const chunks: string[] = [];
      const opening = openGates(module, first);
      for (let step = await reader.read(); !step.done; step = await reader.read()) {
        chunks.push(step.value);
      }
      await opening;
      const [head, ...rest] = chunks;
      expect(head!.startsWith('<!doctype html><html')).toBe(true);
      expect(head!.includes('</body>') && head!.includes('</html>')).toBe(true);
      // The first chunk holds no body, and every swap comes after the document ends.
      expect(head!.includes('<template b-l=')).toBe(false);
      // A body that is ready when the body around it renders is written in place, with no template.
      const swaps = rest.join('').match(/<template b-l="/g)?.length ?? 0;
      expect(swaps).toBeGreaterThan(0);
      expect(swaps).toBeLessThanOrEqual(countBodies(spec));
      expect(head!.endsWith('</html>')).toBe(true);
    });
  }, 120_000);

  it('STR-13: a reader that leaves aborts the signal of the event and gets no more chunks', async () => {
    await assertProperty(
      arbitraryPage().chain((spec) =>
        fc.tuple(fc.constant(spec), arbitrarySchedule(spec), fc.nat(gatesOf(spec).length)),
      ),
      async ([spec, schedule, stopAfter]) => {
        const module = await loadServer(printPage(spec));
        const event = new RequestEvent(new Request('http://localhost/'));
        const reader = renderToStream(
          module.default as never,
          {},
          { event, inOrder: false },
        ).getReader();
        const chunks: string[] = [];
        let open = true;
        let ended = false;
        let left = false;
        const reading = (async () => {
          while (open) {
            const step = await reader.read();
            if (step.done) {
              // A stream that closes after the reader left is not an ended page.
              ended = !left;
              return;
            }
            chunks.push(step.value);
          }
        })();
        // Open gates, one at a time, until the reader has seen `stopAfter` chunks.
        const order = [...schedule.early, ...schedule.late];
        let next = 0;
        while (chunks.length <= stopAfter && next < order.length) {
          module.open(order[next++]!);
          await tick();
          await tick();
        }
        open = false;
        left = true;
        await reader.cancel();
        await reading;
        await tick();
        const seen = chunks.length;
        for (; next < order.length; next++) {
          module.open(order[next]!);
        }
        await tick();
        await tick();
        // A stream that ended before the reader left has nothing to stop.
        expect(ended || event.signal.aborted).toBe(true);
        expect(chunks.length).toBe(seen);
      },
    );
  }, 120_000);

  it('STR-03: a memo computes once however often it is read', () => {
    let computed = 0;
    const node = memo(() => ++computed);
    expect([read(node), read(node), computed]).toEqual([1, 1, 1]);
    // A compute that throws is not run again either.
    const failing = memo(() => {
      computed++;
      throw new Error('failed');
    });
    expect(() => read(failing)).toThrow('failed');
    expect(() => read(failing)).toThrow('failed');
    expect(computed).toBe(2);
  });

  it('STR-13: an aborted request sends no body that is ready after it', async () => {
    await assertProperty(arbitraryRuns(), async ({ spec, first }) => {
      const module = await loadServer(printPage(spec));
      const event = new RequestEvent(new Request('http://localhost/'));
      const reader = renderToStream(
        module.default as never,
        {},
        { event, inOrder: false },
      ).getReader();
      const chunks: string[] = [];
      const reading = (async () => {
        for (let step = await reader.read(); !step.done; step = await reader.read()) {
          chunks.push(step.value);
        }
      })();
      await tick();
      event.abort();
      await tick();
      const sent = chunks.join('').split('<template b-l=').length;
      await openGates(module, first);
      await reading;
      expect(chunks.join('').split('<template b-l=')).toHaveLength(sent);
    });
  }, 120_000);

  it('STR-09, STR-11: a second render finds the block of the first, and numbers it the same', async () => {
    await assertProperty(
      fc.tuple(arbitraryDeferPage(), arbitraryProps()),
      async ([spec, [first, second]]) => {
        const module = await loadServer(printDeferPage(spec));
        const page = await render(module.default as never, first);
        const anchor = /b-b="([^"]+)" b-defer="idle:([^:"]+):/.exec(page.html);
        expect({ found: anchor !== null, html: page.html }).toMatchObject({ found: true });
        // The request of the browser, with the data of another render.
        const target = deferTarget(
          new Request('http://localhost/', {
            headers: { 'x-brumate-defer': `${anchor![2]} ${anchor![1]}` },
          }),
        )!;
        const { boundary, at } = target;
        const parts = await render(module.default as never, second, { defer: target });
        expect(parts.defer, `boundary ${boundary} at ${at}`).toBe('found');
        let body = '';
        for await (const chunk of parts.pending) {
          body += chunk;
        }
        // The body has the scopes that the page in order gives it for the same data.
        const ordered = await render(module.default as never, second, { inOrder: true });
        const inner = /<template b-l="[^"]+">(.*?)<\/template><script>/s.exec(body);
        expect(inner).not.toBeNull();
        expect(ordered.html.includes(inner![1]!)).toBe(true);
      },
    );
  }, 120_000);
});

/** The scope that each `<button b-b>` of a page names, in document order. */
function buttonScopes(markup: string): string[] {
  return [...markup.matchAll(/<button b-b="([^"]*)"/g)].map((match) => match[1]!);
}

/**
 * The `b-b` value that the button of each body has, from the numbering of the decisions: a `#try` and a
 * `#loading` block each take the next boundary number of the space around them, written after the ID of
 * that space, and the body is numbered after the ID of its `#loading` block.
 */
function modelIds(spec: PageSpec): Map<number, string> {
  const ids = new Map<number, string>();
  function visit(bodies: Body[], prefix: string): void {
    let next = 0;
    for (const body of bodies) {
      let space = prefix;
      if (body.guarded) {
        space = `${prefix}${next++}.`;
        // The `#loading` block of a `#try` body is the first block of the space of the `#try`.
        const loading = `${space}0`;
        ids.set(body.id, `${loading}.0`);
        visit(body.children, `${loading}.`);
        continue;
      }
      const loading = `${space}${next++}`;
      ids.set(body.id, `${loading}.0`);
      visit(body.children, `${loading}.`);
    }
  }
  visit(spec.bodies, '');
  return ids;
}

/** Checks a page, in the form that the browser leaves it in, against the model of its spec. */
function checkPage(
  markup: string,
  spec: PageSpec,
  expected: Expectation,
  ids: Map<number, string>,
): void {
  // The view has each `#catch` in place of its body, as the loader of the browser puts it.
  const view = document.createElement('div');
  view.innerHTML = markup;
  for (const body of allBodies(spec)) {
    const shows = expected.shows.get(body.id)!;
    const paragraph = view.querySelector(`.b${body.id}`);
    expect({ body: body.id, text: paragraph?.textContent ?? null }).toEqual({
      body: body.id,
      text: shows.text,
    });
    expect({ body: body.id, fallback: markup.includes(`wait${body.id}`) }).toEqual({
      body: body.id,
      fallback: shows.fallback,
    });
    expect({ body: body.id, caught: markup.includes(`caught${body.id}`) }).toEqual({
      body: body.id,
      caught: shows.caught,
    });
    // The scope of a body that shows is numbered after its block.
    expect({
      body: body.id,
      scope: paragraph?.nextElementSibling?.getAttribute('b-b') ?? null,
    }).toEqual({ body: body.id, scope: shows.text === null ? null : `${ids.get(body.id)}:0` });
  }
}

/** The bodies of a page, parents first. */
function allBodies(spec: PageSpec): Body[] {
  const bodies: Body[] = [];
  function visit(body: Body): void {
    bodies.push(body);
    body.children.forEach(visit);
  }
  spec.bodies.forEach(visit);
  return bodies;
}

function countBodies(spec: PageSpec): number {
  return allBodies(spec).length;
}

/** The text of the paragraph of a body whose memos all settled. */
function textOf(body: Body): string {
  const parts = [`m${body.id}:v${body.id}`];
  if (body.shared) {
    parts.push(`s0:v${SHARED}`);
  }
  if (body.chained) {
    parts.push(`s1:s0:v${SHARED}`);
  }
  return parts.join(' ');
}

interface Shows {
  /** The text of the body, or null when it does not show. */
  text: string | null;
  fallback: boolean;
  caught: boolean;
}

interface Expectation {
  shows: Map<number, Shows>;
  /** Failed bodies that no `#try` holds. */
  bare: number;
  /** The `b-catch` records the stream sends: one for each failed body that a `#try` holds. */
  catchRecords: number;
}

/**
 * What the final page shows for each body, from the gates that fail. A body that fails shows its
 * fallback. When a `#try` holds it, or holds a body around it, the `#catch` of the outermost such
 * `#try` shows in place of everything inside it.
 */
function expectPage(spec: PageSpec, failing: Set<number>): Expectation {
  const failsOwn = (body: Body): boolean =>
    failing.has(body.id) || ((body.shared || body.chained) && failing.has(SHARED));
  const shows = new Map<number, Shows>();
  const guards = new Set<number>();
  let bare = 0;
  let caught = 0;
  // The bodies that render: no body around them fails. A failed body is the nearest `#try` out.
  function find(body: Body, chain: Body[]): void {
    const own = [...chain, body];
    if (failsOwn(body)) {
      const guard = own.findLast((item) => item.guarded);
      if (guard) {
        caught++;
        guards.add(guard.id);
      } else {
        bare++;
      }
      return;
    }
    for (const child of body.children) {
      find(child, own);
    }
  }
  for (const body of spec.bodies) {
    find(body, []);
  }
  // A `#catch` that sits inside another one shows nothing.
  function show(body: Body, within: boolean, around: boolean): void {
    const catches = !within && guards.has(body.id);
    const hidden = within || catches;
    const ok = !hidden && !around && !failsOwn(body);
    shows.set(body.id, {
      text: ok ? textOf(body) : null,
      fallback: !hidden && !around && failsOwn(body),
      caught: catches,
    });
    for (const child of body.children) {
      show(child, hidden, around || failsOwn(body));
    }
  }
  for (const body of spec.bodies) {
    show(body, false, false);
  }
  return { shows, bare, catchRecords: caught };
}

/** Opens the gates of a schedule, one turn apart, once the render has started. */
async function openGates(
  module: { open: (id: number) => void; fail: (id: number) => void },
  schedule: Schedule,
): Promise<void> {
  for (const id of [...schedule.early, ...schedule.late]) {
    // oxlint-disable-next-line no-await-in-loop -- Each gate opens on a turn of its own.
    await tick();
    if (schedule.failing.includes(id)) {
      module.fail(id);
    } else {
      module.open(id);
    }
  }
}

describe('documented behavior and single cases', () => {
  // STR-13. The decisions promise that the signal aborts and that no more bodies go out. They do
  // not promise that started work stops: a body that renders after the abort may start the memo
  // loads of its own. Code that fetches reads the signal. This example pins the behavior today.
  it('STR-13: work that a left page started is not cancelled, and a body that renders later may start memos', async () => {
    const spec: PageSpec = {
      bodies: [
        {
          id: 0,
          shared: false,
          chained: false,
          guarded: false,
          throws: false,
          children: [
            { id: 1, shared: false, chained: false, guarded: false, throws: false, children: [] },
          ],
        },
      ],
    };
    const module = await loadServer(printPage(spec));
    const event = new RequestEvent(new Request('http://localhost/'));
    const reader = renderToStream(
      module.default as never,
      {},
      { event, inOrder: false },
    ).getReader();
    await reader.read();
    await reader.cancel();
    expect(event.signal.aborted).toBe(true);
    const started = [...module.calls.keys()];
    module.open(0);
    module.open(1);
    await tick();
    await tick();
    // The memo of body 1 starts after the reader left.
    expect([...module.calls.keys()].filter((id) => !started.includes(id))).toEqual([1]);
  });

  // A `#try` body 0 holds a plain body 1 and a `#try` body 3; body 1 holds a `#try` body 2 that
  // opens a block and throws; every gate is open before the render. The template of body 1 must
  // not reach the browser before the template of body 0 that holds its marker.
  it('STR-06: a streamed body keeps its content when a #try inside it throws', async () => {
    const body = (id: number, guarded: boolean, children: Body[], throws = false): Body => ({
      id,
      shared: true,
      chained: id !== 3,
      guarded,
      throws,
      children,
    });
    const spec: PageSpec = {
      bodies: [body(0, true, [body(1, false, [body(2, true, [], true)]), body(3, true, [])])],
    };
    const gates = { early: gatesOf(spec), late: [], failing: [] };
    const streamed = readPage(await runPage(printPage(spec), gates), false);
    expect(streamed.markup.includes('wait1')).toBe(false);
    expect(streamed.markup.includes('caught2')).toBe(true);
  });

  // An unguarded body 0 holds a `#try` body 1, where gate 1 rejects. The page in order shows the
  // `#catch` of body 1, as the streamed page does.
  it('STR-10: a #try that holds a failed #loading body shows its catch in the page in order', async () => {
    const spec: PageSpec = {
      bodies: [
        {
          id: 0,
          shared: false,
          chained: false,
          guarded: false,
          throws: false,
          children: [
            { id: 1, shared: false, chained: false, guarded: true, throws: false, children: [] },
          ],
        },
      ],
    };
    const schedule: Schedule = { early: [0, 1], late: [], failing: [1] };
    const ordered = readPage(await runPage(printPage(spec), schedule, { inOrder: true }), true);
    expect(() =>
      checkPage(ordered.markup, spec, expectPage(spec, new Set([1])), modelIds(spec)),
    ).not.toThrow();
  });
});
