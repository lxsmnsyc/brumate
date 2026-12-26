// @vitest-environment happy-dom
// oxlint-disable vitest/valid-expect, vitest/no-conditional-expect -- A message names the module, and reads that are no memo are skipped.
/**
 * Rules of the compiler output.
 *
 * - CMP-08: a context value is read once, so a read of a signal in it is an error. What a
 *   function in it reads is read when the function runs.
 * - CMP-18: the guard of a `$gate` is in every module that computes its value, with its imports.
 * - CMP-21: the browser renders the `#else` of a `#loading (memo)` block, never its body.
 * - CMP-22: calls of a server function with equal arguments in one render share a result.
 * - CMP-07: an unread memo has no code in the browser, and a memo that the page reads has.
 * - CMP-11: the hash of a function name is stable, and differs for different names.
 * - CMP-23: a compound write keeps its meaning.
 * - ORD-23: a memo has a higher rank, the number in `m<rank>`, than each memo that it reads.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { click, open, prepare, release, settleTo } from '../block-machines/harness.ts';
import type { Prepared } from '../block-machines/harness.ts';
import { assertProperty } from '../support/run.ts';
import { functionId, hash } from '../../../src/plan.ts';
import { idle } from '../support/idle.ts';
import { compileGenerated, importsOf, longTest, modulesOf } from './support.ts';

const root = resolve(import.meta.dirname, '../../.output/property-rules');
const prepared: Prepared[] = [];
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  for (const page of prepared) {
    release(page);
  }
});

/** A component that provides `value`, which reads the signal `count`. */
function provider(value: string): string {
  return `<script>
  import { $setContext, $signal } from 'brumate/signals';
  import Reader from './Reader.brm';
  import { Count } from './ctx.ts';

  let count = $signal(0);
  $setContext(Count, ${value});
</script>

<button class="up" onClick=(() => count++)>Up</button>
<Reader />
`;
}

describe('a context value', { timeout: longTest }, () => {
  it('cannot read a signal outside a function', () => {
    expect(() => compileGenerated(provider('count'))).toThrow(/is read once/);
    expect(() => compileGenerated(provider('{ now: count }'))).toThrow(/is read once/);
  });

  it('reads a signal inside a function when the function runs', async () => {
    const page = prepare('context-once', provider('() => count'), {
      'ctx.ts': `import { createContext } from 'brumate/context';

export const Count = createContext<() => number>('once-count');
`,
      'Reader.brm': `<script>
  import { $getContext, $signal } from 'brumate/signals';
  import { Count } from './ctx.ts';

  const read = $getContext(Count);
  let seen = $signal(-1);
</script>

<button class="read" onClick=(() => (seen = read!()))>{seen}</button>
`,
    });
    prepared.push(page);
    const opened = await open(page, {});
    const shown = (): string => document.querySelector('.read')!.textContent!;
    for (const count of [1, 2]) {
      click('.up');
      click('.read');
      // oxlint-disable-next-line no-await-in-loop -- Each click follows the one before.
      await settleTo(shown, String(count));
      expect(shown()).toBe(String(count));
    }
    opened.stop();
  });
});

describe('the guard of a $gate', { timeout: longTest }, () => {
  // The places that read the gate decide which parts compute it.
  const readers = fc.subarray(
    [
      '<p>{kept}</p>',
      '<button onClick=(() => seen(kept))>See</button>',
      '#if (n > 1) {\n  <b>{kept}</b>\n}',
    ],
    { minLength: 1 },
  );

  it('is in each module that computes the value, with its imports', async () => {
    await assertProperty(readers, (markup) => {
      const modules = modulesOf(
        compileGenerated(`<script>
  import { $gate, $signal } from 'brumate/signals';
  import { allow, seen } from './rules.ts';

  let n = $signal(0);
  const kept = $gate(n, (_, next) => allow(next));
</script>

<button onClick=(() => n++)>Add</button>
${markup.join('\n')}
`),
      );
      let gates = 0;
      for (const [name, code] of Object.entries(modules)) {
        if (name === 'server' || !code.includes('$$b.gate(')) {
          continue;
        }
        gates++;
        const imported = importsOf(code).flatMap((found) => found.names);
        expect(code, name).toContain('allow(next)');
        expect(imported, name).toContain('allow');
      }
      expect(gates).toBeGreaterThan(0);
    });
  });
});

describe('a #loading (memo) block', { timeout: longTest }, () => {
  it('updates with the markup of its #else, and none of its body', () => {
    const modules = modulesOf(
      compileGenerated(`<script>
  import { $memo, $signal } from 'brumate/signals';

  let id = $signal(1);
  const user = $memo(Promise.resolve(id));
</script>

<button onClick=(() => id++)>Next</button>
#loading (user) {
  <p class="of-body">{user}</p>
} #else {
  <p class="of-else">loading</p>
}
`),
    );
    const client = Object.entries(modules)
      // The render of the whole component holds the body as a `#loading` boundary.
      .filter(([name]) => name !== 'server' && name !== 'render')
      .map(([, code]) => code)
      .join('\n');
    expect(client).toContain('of-else');
    expect(client).not.toContain('of-body');
  });
});

describe('calls of a server function in one render', { timeout: longTest }, () => {
  it('run once for each distinct argument', async () => {
    mkdirSync(root, { recursive: true });
    const args = fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 1, maxLength: 5 });
    await assertProperty(
      args,
      async (ids) => {
        const { server } = compileGenerated(`<script>
  import { $memo } from 'brumate/signals';

  async function find(id: number) {
    'use server';
    ((globalThis as { sharedCalls?: number[] }).sharedCalls ??= []).push(id);
    return id * 2;
  }
${ids.map((id, index) => `  const m${index} = $memo(find(${id}));`).join('\n')}
</script>

${ids.map((_, index) => `<p>{await m${index}}</p>`).join('\n')}
`);
        const file = join(mkdtempSync(join(root, 'page-')), 'Generated.brm.ts');
        writeFileSync(file, server);
        const module = await import(/* @vite-ignore */ pathToFileURL(file).href);
        // The runtime that the module imports, as the tests above reset the modules.
        const { render } = await import('../../../src/runtime/server.ts');
        const calls: number[] = [];
        (globalThis as { sharedCalls?: number[] }).sharedCalls = calls;
        const { html } = await render(module.default, {});
        for (const id of ids) {
          expect(html).toContain(String(id * 2));
        }
        expect(calls.toSorted()).toEqual([...new Set(ids)].toSorted());
      },
      { runs: 30 },
    );
  });
});

/** Memos, each a sum of the signal and of some memos declared before it. */
const memoChain = fc.array(fc.array(fc.nat(), { maxLength: 3 }), { minLength: 2, maxLength: 8 });

describe('the ranks of memos (ORD-23)', () => {
  it('are higher than the ranks of the memos that each one reads', async () => {
    await assertProperty(memoChain, (chain) => {
      const reads = chain.map((picks, index) =>
        index === 0 ? [] : [...new Set(picks.map((pick) => pick % index))],
      );
      const lines: string[] = [];
      for (const [index, earlier] of reads.entries()) {
        const terms = ['n'];
        for (const read of earlier) {
          terms.push(`m_${read}`);
        }
        lines.push(`  const m_${index} = $memo(${terms.join(' + ')});`);
      }
      const shown = reads.map((_, index) => `{m_${index}}`).join(' ');
      const compiled = compileGenerated(`<script>
  import { $memo, $signal } from 'brumate/signals';
  let n = $signal(0);
${lines.join('\n')}
</script>

<button onClick=(() => n++)>{n}</button>
<p>${shown}</p>
`);
      const code = [compiled.client, ...Object.values(compiled.parts)].join('\n');
      // The memo functions, in any module, with the slot that each writes and those it reads.
      const found = new Map<number, { rank: number; reads: number[] }>();
      for (const [, rank, slot, body] of code.matchAll(
        /function m(\d+)\(\$\$s\) \{\s*\$\$b\.memo\(\$\$s, (\d+), \(\) => ([^\n]*)\);/g,
      )) {
        const slots: number[] = [];
        for (const [, read] of body!.matchAll(/\$\$b\.get\(\$\$s, (\d+)\)/g)) {
          slots.push(Number(read));
        }
        found.set(Number(slot), { rank: Number(rank), reads: slots });
      }
      expect(found.size).toBe(chain.length);
      let checked = 0;
      for (const memo of found.values()) {
        for (const slot of memo.reads) {
          const read = found.get(slot);
          if (read) {
            expect(memo.rank).toBeGreaterThan(read.rank);
            checked++;
          }
        }
      }
      expect(checked).toBe(reads.flat().length);
    });
  });
});

describe('unread memos (CMP-07)', () => {
  it('have no code in the browser, unlike the memos that the page reads', () => {
    const compiled = compileGenerated(`<script>
  import { $memo, $signal } from 'brumate/signals';
  let n = $signal(0);
  const shown = $memo(n * 2);
  const unread = $memo(n * 3);
  const behind = $memo(n * 5);
  const unreadToo = $memo(behind + 1);
</script>

<button onClick=(() => n++)>{n}</button>
<p>{shown}</p>
`);
    const code = [compiled.client, compiled.render, ...Object.values(compiled.parts)].join('\n');
    expect(code).toContain('* 2');
    for (const unread of ['* 3', '* 5', '+ 1']) {
      expect(code).not.toContain(unread);
    }
  });
});

describe('function IDs (CMP-11)', () => {
  it('are stable for an owner and a name, and differ for different ones', async () => {
    const names = fc.uniqueArray(fc.string({ minLength: 1, maxLength: 8 }), {
      minLength: 2,
      maxLength: 8,
    });
    await assertProperty(fc.tuple(names, fc.boolean()), ([list, hidden]) => {
      const ids = new Set<string>();
      const hashes = new Set<string>();
      for (const name of list) {
        expect(functionId('Owner', name, hidden)).toBe(functionId('Owner', name, hidden));
        ids.add(functionId('Owner', name, hidden));
        hashes.add(hash(name));
      }
      expect(ids.size).toBe(list.length);
      expect(hashes.size).toBe(list.length);
    });
  });
});

const compounds = `<script>
  import { $signal } from 'brumate/signals';
  let a = $signal(20);
  let b = $signal<number | null>(null);
  let c = $signal(0);
  let d = $signal(0);
  let e = $signal(0);
  let f = $signal(0);
  let show = $signal(true);
</script>

#if (show) {
  <button class="run" onClick=(() => {
    a += 4; a -= 3; a *= 2; a /= 3; a %= 9; a **= 2; a++; ++a; a--; --a; a -= 1;
    b ??= 7; b ??= 9;
    c ||= 5; c &&= c + 1;
    d = c++; e = ++c; f ??= 3;
  })>Run</button>
}
<p>{a} {b} {c} {d} {e} {f}</p>
`;

describe('compound writes (CMP-23)', { timeout: longTest }, () => {
  it('give what the same statements give on plain variables', async () => {
    const page = prepare('rules-compound', compounds);
    prepared.push(page);
    const opened = await open(page, {});
    click('.run');
    let a = 20;
    a += 4;
    a -= 3;
    a *= 2;
    a /= 3;
    a %= 9;
    a **= 2;
    a -= 1;
    // `c` is 6 before `d = c++; e = ++c;`, and `??=` keeps a 0.
    const wanted = `${a} 7 8 6 8 0`;
    await settleTo(() => document.querySelector('p')!.textContent!, wanted);
    expect(document.querySelector('p')!.textContent).toBe(wanted);
    opened.stop();
  });
});

// The component keeps a promise prop in a signal, and renders again in the browser.
const kept = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { value } = $props<{ value: Promise<number> }>();
  let kept = $signal(value);
</script>

<button class="write" onClick=(() => (kept = 2))>Write</button>
<p>{kept}</p>
`;

describe('a memo of a promise (CMP-14)', { timeout: longTest }, () => {
  it('is not computed early as a plain value', async () => {
    const page = prepare('rules-kept', kept);
    prepared.push(page);
    const opened = await open(page, { value: Promise.resolve(1) });
    await idle();
    expect(document.querySelector('p')!.textContent).toBe('1');
    click('.write');
    await settleTo(() => document.querySelector('p')!.textContent!, '2');
    opened.stop();
  });
});
