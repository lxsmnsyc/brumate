/**
 * The exports of children that `$$b.children` calls, over every page of the render tests. The
 * browser runs one in place of the closure of the render, so it must declare each name it reads.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { analyzeProject, compile } from '../src/index.ts';

const input = new URL('./render/', import.meta.url);
const output = fileURLToPath(new URL('./.output/children-exports/', import.meta.url));
const oxlint = fileURLToPath(new URL('../../../node_modules/.bin/oxlint', import.meta.url));

/**
 * Children that reach what only the closure of the render has, which no render fixture does: a
 * template that reads a constant, called from the markup, through a function and through an arrow
 * function in a const.
 */
const closures: [string, string][] = [
  ['callsTemplate.brm', '{row()}'],
  ['callsFunction.brm', '{pick()}'],
  ['callsArrow.brm', '{arrow()}'],
  ['passesTemplate.brm', '{call(row)}'],
].map(([name, children]) => [
  name!,
  `<script>
  import { $signal } from 'brumate/signals';
  import Host from './Host.brm';

  const a = 'A';
  let count = $signal(0);
  const arrow = () => row();
  function pick() {
    return row();
  }
  function call(item: typeof row) {
    return item();
  }
</script>

<button onClick=(() => count++)>{count}</button>
<Host><b>${children}{count}</b></Host>
#template row() {
  <i>{a}</i>
}
`,
]);

/** The lines of an export, from its first line to the brace that closes it. */
function findExport(lines: string[], symbol: string): [number, number] | undefined {
  const start = lines.indexOf(`export function ${symbol}($$p) {`);
  return start === -1 ? undefined : [start, lines.indexOf('}', start)];
}

/** The problems of `no-undef` in the files, one line each. */
function lint(files: string[]): string[] {
  const config = `${output}oxlintrc.json`;
  writeFileSync(config, JSON.stringify({ env: { browser: true, es2024: true } }));
  const options = ['-c', config, '-A', 'all', '-D', 'no-undef', '--no-ignore', '--format=unix'];
  try {
    return execFileSync(oxlint, [...options, ...files], {
      encoding: 'utf8',
      maxBuffer: 1e8,
    }).split('\n');
  } catch (error) {
    // Oxlint fails when it finds a problem.
    return (error as { stdout: string }).stdout.split('\n');
  }
}

it('declares each name that a passed export of children reads', { timeout: 60_000 }, () => {
  const sources = new Map<string, string>(closures);
  for (const name of readdirSync(input)) {
    if (name.endsWith('.brm')) {
      sources.set(name, readFileSync(new URL(name, input), 'utf8'));
    }
  }
  const liveProps = analyzeProject(sources);
  mkdirSync(output, { recursive: true });

  // The lines of the passed exports, by the file that holds them.
  const passed = new Map<string, [number, number][]>();
  const code = new Map<string, string[]>();
  for (const [filename, source] of sources) {
    let compiled: ReturnType<typeof compile>;
    try {
      compiled = compile(source, { filename, liveProps: liveProps.get(filename) });
    } catch {
      // A fixture that shows a compile error.
      continue;
    }
    const parts = Object.entries({ entry: compiled.client, ...compiled.parts });
    const symbols = new Set<string>();
    for (const text of [compiled.render, ...Object.values(Object.fromEntries(parts))]) {
      for (const match of text.matchAll(/\}, \$\$(n\d+)\);/g)) {
        symbols.add(match[1]!);
      }
    }
    for (const symbol of symbols) {
      let found = false;
      for (const [part, text] of parts) {
        const lines = text.split('\n');
        const range = findExport(lines, symbol);
        if (range) {
          const file = `${output}${filename}.${part}.ts`;
          writeFileSync(file, text);
          code.set(file, lines);
          passed.set(file, [...(passed.get(file) ?? []), range]);
          found = true;
        }
      }
      expect(found, `${filename} has the export ${symbol}`).toBe(true);
    }
  }
  expect(passed.size).toBeGreaterThan(0);

  const unknown: string[] = [];
  for (const problem of lint([...passed.keys()])) {
    const match = /^(.+?):(\d+):(\d+): (.*)$/.exec(problem);
    if (!match) {
      continue;
    }
    const file = [...passed.keys()].find((name) => name.endsWith(match[1]!))!;
    const line = Number(match[2]) - 1;
    // A handler prop assigns a value of the render, and it does not run in an export.
    const rest = code.get(file)![line]!.slice(Number(match[3]) - 1);
    if (/^[\w$]+\s*(=(?!=)|\+\+|--|[+*/-]=)/.test(rest)) {
      continue;
    }
    if (passed.get(file)!.some(([start, end]) => start <= line && line <= end)) {
      unknown.push(`${file.slice(output.length)}:${line + 1} ${match[4]}`);
    }
  }
  expect(unknown).toEqual([]);
});
