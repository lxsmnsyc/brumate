// @vitest-environment happy-dom
// A body that streams in takes the place of a fallback, whose scopes are destroyed, with their
// cleanups, whatever the order of the core, the swap and the state record.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { render } from '../../../src/runtime/server.ts';
import { errors, open } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { idle } from '../support/idle.ts';
import { log, prepareFiles, releaseFiles, resetGlobals } from './async-pages.ts';

const prepared: Prepared[] = [];
let page: Opened | undefined;

afterAll(() => {
  for (const entry of prepared) {
    releaseFiles(entry);
  }
});

afterEach(() => {
  page?.stop();
  page = undefined;
  const holder = globalThis as { $bQ?: unknown; $brm?: unknown };
  delete holder.$bQ;
  delete holder.$brm;
  resetGlobals();
});

const LEAF = `<script>
  import { $client, $props } from 'brumate/signals';

  const { name, children } = $props<{ name: string; children?: unknown }>();

  $client(() => {
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`up:\${name}\`);
    return () => log.push(\`down:\${name}\`);
  }, 'load');
</script>

<i>{name}</i>
<div>{children}</div>
`;

// Its cleanup logs whether its element is still in the page.
const FIELD = `<script>
  import { $client, $signal } from 'brumate/signals';

  let field = $signal<HTMLInputElement | null>(null);

  $client(() => {
    const log = ((globalThis as any).scopeLog ??= []);
    const element = field!;
    log.push('up:field');
    return () => log.push(\`down:field:\${element.isConnected}\`);
  }, 'load');
</script>

<input aria-label="field" ref=$bind(field) />
`;

// A component of a body, with no trigger. The loader can start a trigger of a body before the
// state record of the body ran, which is not what these tests are about.
const STILL = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { name } = $props<{ name: string }>();
  let clicks = $signal(0);
</script>

<i>{name}</i><button onClick=(() => clicks++)>{clicks}</button>
`;

const LATER = `export function later(ms: number, fails = false): Promise<{ name: string }> {
  return new Promise((done, fail) => {
    setTimeout(() => (fails ? fail(new Error('no')) : done({ name: 'v' + ms })), ms);
  });
}
`;

/** Whether an order has the core run between the swap and the record. */
function between(order: string): boolean {
  return order.startsWith('between');
}

/** A page with the markup in a section, where \`Body\` is the component of the bodies. */
function prepare(markup: string, order = '', closes = true): Prepared {
  const block = `<section>\n${markup}\n</section>`;
  const entry = prepareFiles('streamed', {
    'Page.brm': `<script>
  import { $memo, $signal } from 'brumate/signals';
  import { later } from './later.ts';
  import Leaf from './Leaf.brm';
  import Field from './Field.brm';
  import Body from './${between(order) ? 'Still' : 'Leaf'}.brm';

  let show = $signal(true);
  let fast = $signal(5);
  let slow = $signal(40);
  const first = $memo(later(fast));
  const second = $memo(later(slow));
  const failing = $memo(later(fast, true));
</script>

<button class="toggle" onClick=(() => (show = !show))>Show</button>
${closes ? `#if (show) {\n${block}\n}` : block}
`,
    'Leaf.brm': LEAF,
    'Field.brm': FIELD,
    'Still.brm': STILL,
    'later.ts': LATER,
  });
  prepared.push(entry);
  return entry;
}

async function settle(): Promise<void> {
  await idle();
  await new Promise((done) => setTimeout(done, 5));
  await idle();
}

/** The names that the leaves of the client have, and `?` for a scope of another component. */
async function live(compiled: Prepared): Promise<string[]> {
  const { scopes } = await import('../../../src/runtime/client/state.ts');
  const names: string[] = [];
  for (const scope of scopes.values()) {
    const file = scope.m === undefined ? undefined : compiled.ids.get(scope.m);
    if (file !== undefined && file !== 'Page.brm') {
      names.push(file === 'Leaf.brm' || file === 'Still.brm' ? 'Leaf' : file);
    }
  }
  return names.toSorted();
}

function entries(prefix: string): string[] {
  return log()
    .filter((entry) => entry.startsWith(prefix))
    .map((entry) => entry.slice(prefix.length))
    .toSorted();
}

function section(): string {
  return document.querySelector('section')!.textContent!.trim();
}

/** The orders of the core, the swap and the state record of a body. */
const ORDERS = ['before the swap', 'after the swap', 'between, core first', 'between, record last'];

/** Opens the page in an order, and returns once every body and record has arrived. */
async function arrive(compiled: Prepared, order: string): Promise<void> {
  resetGlobals();
  const holder = globalThis as { $bQ?: unknown[]; $brm?: unknown[] };
  // As while a swap waits for stylesheets: the records of bodies wait in `$bQ`. The record of the
  // page, which defines `$bR`, runs at once.
  const held: unknown[] = [];
  if (order.startsWith('between')) {
    Object.defineProperty(holder, '$bQ', {
      configurable: true,
      get: () =>
        document.currentScript?.textContent?.startsWith('function $bR') ? undefined : held,
    });
  }
  const late = order === 'before the swap' || order === 'between, core first';
  page = await open(compiled, {}, { lateChunks: late });
  await settle();
  if (late) {
    await page.stream();
    await settle();
  }
  // Records waited only in the orders that hold them.
  expect(held.length > 0).toBe(between(order));
  if (between(order)) {
    delete holder.$bQ;
    (holder.$brm ??= []).push(...held);
    await settle();
  }
}

const FALLBACK = `#loading (first) {
  <b>{first.name}</b>
  <Body name="both" />
} #else {
  <Leaf name="both" />
  <Leaf name="box"><Leaf name="inside" /></Leaf>
  <Field />
  #if (show) {
    <Leaf name="if" />
  }
  #portal {
    <Leaf name="portal" />
  }
}`;

// The block in the fallback sends its body before the outer block, then after it.
function inFallback(outer: string, inner: string): string {
  return `#loading (${outer}) {
<b>{${outer}.name}</b>
<Body name="body" />
} #else {
<Leaf name="one" />
#loading (${inner}) {
  <b>{${inner}.name}</b>
  <Body name="inner" />
} #else {
  <Leaf name="wait" />
}
}`;
}
describe('a fallback that the stream replaces', () => {
  for (const order of ORDERS) {
    it(`is destroyed when the core starts ${order}`, async () => {
      const compiled = prepare(FALLBACK, order);
      await arrive(compiled, order);
      expect(section()).toBe(between(order) ? 'v5both0' : 'v5both');
      expect(await live(compiled)).toEqual(['Leaf']);
      // The content of the portal of the fallback left with it.
      expect([...document.querySelectorAll('i')].map((node) => node.textContent)).not.toContain(
        'portal',
      );
      const ran = entries('up:');
      const down = entries('down:').map((name) => name.replace(/:.*/, ''));
      // The body's `both` stays. Each fallback component that ran is cleaned up once.
      expect(ran.length).toBe(down.length + (between(order) ? 0 : 1));
      const all = ['both', 'box', 'field', 'if', 'inside', 'portal'];
      // With the core before the swap, every component of the fallback ran.
      expect(order === 'before the swap' ? down : all).toEqual(all);
      const before = log().length;
      document.querySelector<HTMLElement>('.toggle')!.click();
      await settle();
      expect(log().slice(before)).toEqual(between(order) ? [] : ['down:both']);
      expect(await live(compiled)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  it('runs the cleanups after the markup left, also with a focused field', async () => {
    const compiled = prepare('#loading (first) {\n<b>{first.name}</b>\n} #else {\n<Field />\n}');
    resetGlobals();
    page = await open(compiled, {}, { lateChunks: true });
    await settle();
    document.querySelector('input')!.focus();
    await page.stream();
    await settle();
    expect(log()).toEqual(['up:field', 'down:field:false']);
    expect(await live(compiled)).toEqual([]);
    expect(errors).toEqual([]);
  });

  const two = `#loading (second) {
  <b>{second.name}</b>
} #else {
  <Leaf name="one" />
}
#loading (first) {
  <b>{first.name}</b>
} #else {
  <Leaf name="two" />
}`;
  const inBody = `#loading (first) {
  <Body name="outer" />
  <b>{first.name}</b>
  #loading (second) {
    <b>{second.name}</b>
    <Body name="inner" />
  } #else {
    <Body name="wait" />
  }
} #else {
  <Leaf name="one" />
}`;
  for (const [name, markup, bodies] of [
    ['of blocks that settle in the reverse order', two, []],
    ['of a block in a body', inBody, ['inner', 'outer']],
    ['with a block that settles first', inFallback('second', 'first'), ['body']],
    ['with a block that settles last', inFallback('first', 'second'), ['body']],
  ] as const) {
    for (const order of ORDERS) {
      it(`destroys the fallbacks ${name}, with the core ${order}`, async () => {
        const compiled = prepare(markup, order);
        await arrive(compiled, order);
        expect(await live(compiled)).toEqual(bodies.map(() => 'Leaf'));
        // Each component that ran and left is cleaned up once.
        const left = entries('up:');
        for (const body of between(order) ? [] : bodies) {
          left.splice(left.indexOf(body), 1);
        }
        expect(entries('down:')).toEqual(left);
        expect(errors).toEqual([]);
      });
    }
  }

  for (const order of ORDERS) {
    it(`keeps the fallback of a body that fails, with the core ${order}`, async () => {
      const compiled = prepare(
        '#loading (failing) {\n<b>{failing.name}</b>\n} #else {\n<Leaf name="one" />\n}',
      );
      await arrive(compiled, order);
      expect(await live(compiled)).toEqual(['Leaf']);
      expect(entries('down:')).toEqual([]);
    });

    it(`destroys the fallback that an error body replaces, with the core ${order}`, async () => {
      const compiled = prepare(`#try {
  #loading (failing) {
    <b>{failing.name}</b>
  } #else {
    <Leaf name="one" />
  }
} #catch {
  <Leaf name="error" />
}`);
      await arrive(compiled, order);
      expect(section()).toBe('error');
      expect(await live(compiled)).toEqual(['Leaf']);
      expect(entries('down:')).toEqual(entries('up:').filter((entry) => entry !== 'error'));
      expect(errors).toEqual([]);
    });
  }

  const deferred = `#defer ('visible') {
  <Leaf name="both" />
} #else {
  <Leaf name="both" />
  <Field />
}
<Leaf name="after" />`;

  it('destroys the fallback of a #loading block inside a #defer body', async () => {
    const compiled = prepare(
      `#defer ('visible') {
  #loading (first) {
    <b>{first.name}</b>
  } #else {
    <Leaf name="wait" />
  }
} #else {
  <span />
}`,
      '',
      false,
    );
    resetGlobals();
    page = await open(compiled, {});
    await settle();
    append(await request(compiled));
    await settle();
    expect(await live(compiled)).toEqual([]);
    expect(entries('down:')).toEqual(entries('up:'));
    expect(errors).toEqual([]);
  });

  it('sends a #defer body with no list of scopes, which the page holds', async () => {
    const compiled = prepare(deferred, '', false);
    resetGlobals();
    page = await open(compiled, {});
    await settle();
    // The page names the fallback from its own render, in the block of the `#defer`.
    const held = document.querySelector('template[b-held]')!;
    expect(held.parentElement!.tagName).toBe('SECTION');
    expect(held.previousSibling!.textContent).toBe('/l');
    expect(await request(compiled)).not.toContain(' b-gone=');
  });

  for (const order of ['fallback', 'body']) {
    it(`sends no body of a block in the ${order} of a #try that #catch replaced`, async () => {
      const inner = `#loading (second) {
  <b>{second.name}</b>
  <Body name="lost" />
} #else {
  <span />
}`;
      const outer =
        order === 'fallback'
          ? `#loading (failing) {\n<b>{failing.name}</b>\n} #else {\n${inner}\n}`
          : `#loading (first) {\n<b>{first.name}</b>\n${inner}\n} #else {\n<span />\n}\n#loading (failing) {\n<b>{failing.name}</b>\n} #else {\n<span />\n}`;
      const compiled = prepare(`#try {\n${outer}\n} #catch {\n<Body name="error" />\n}`);
      await arrive(compiled, 'before the swap');
      expect(await live(compiled)).toEqual(['Leaf']);
      expect(errors).toEqual([]);
    });
  }

  it('leaves the last item of a #defer body as the last child', async () => {
    const compiled = prepare(
      `<ul>
  #defer ('visible') {
    <li>body</li>
  } #else {
    <li><Leaf name="wait" /></li>
  }
</ul>`,
      '',
      false,
    );
    resetGlobals();
    page = await open(compiled, {});
    await settle();
    append(await request(compiled));
    await settle();
    expect(await live(compiled)).toEqual([]);
    expect(document.querySelector('ul > :last-child')?.textContent).toBe('body');
  });

  it('destroys the fallback of a #defer block, with the core started before', async () => {
    const compiled = prepare(deferred, '', false);
    resetGlobals();
    page = await open(compiled, {});
    await settle();
    const answer = await request(compiled);
    expect(entries('up:')).toEqual(['after', 'both', 'field']);
    append(answer);
    await settle();
    expect(await live(compiled)).toEqual(['Leaf', 'Leaf']);
    expect(entries('down:')).toEqual(['both', 'field:false']);
    expect(errors).toEqual([]);
  });

  it('destroys the fallback of a #defer block, with the core started after', async () => {
    const compiled = prepare(deferred, '', false);
    resetGlobals();
    page = await open(compiled, {});
    await settle();
    const answer = await request(compiled);
    page.stop();
    page = undefined;
    // The core reads the page after the body is in place.
    const holder = globalThis as { $brm?: unknown[] };
    delete holder.$brm;
    resetGlobals();
    const server = await serverOf(compiled);
    const { html, state } = await render(server.default, {});
    append(html + state + answer);
    const { init, dispose } = await import('../../../src/runtime/client/resume.ts');
    const { scopes } = await import('../../../src/runtime/client/state.ts');
    scopes.clear();
    init({ load: async () => ({}) } as never);
    expect(await live(compiled)).toEqual(['Leaf', 'Leaf']);
    dispose();
    document.body.innerHTML = '';
  });
});

async function serverOf(compiled: Prepared) {
  return import(/* @vite-ignore */ pathToFileURL(join(compiled.dir, 'Page.brm.ts')).href);
}

/** What the server answers when the `#defer` block of the open page asks for its body. */
async function request(compiled: Prepared): Promise<string> {
  const server = await serverOf(compiled);
  const template = document.querySelector('template[b-defer]')!;
  const [, boundary, base] = template.getAttribute('b-defer')!.split(':');
  const parts = await render(
    server.default,
    {},
    {
      defer: { boundary: Number(boundary), at: template.getAttribute('b-b')! },
      base: Number(base),
    },
  );
  let answer = '';
  for await (const chunk of parts.pending) {
    answer += chunk;
  }
  return answer;
}

/** Appends markup of the stream and runs its scripts in order, as a browser does. */
function append(html: string): void {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const node of Array.from(template.content.childNodes)) {
    document.body.append(node);
    if (node.nodeName === 'SCRIPT') {
      Object.defineProperty(document, 'currentScript', { configurable: true, value: node });
      // oxlint-disable-next-line no-eval -- A script of the server.
      (0, eval)(node.textContent!);
      delete (document as { currentScript?: unknown }).currentScript;
    }
  }
}
