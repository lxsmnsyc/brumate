import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import browserslist from 'browserslist';
import { describe, expect, test } from 'vitest';

import {
  checkCss,
  checkScript,
  getBlocks,
  getRuntimeFiles,
  getScans,
  hasFeature,
  hasViolations,
  loadFloor,
  argumentPaths,
  readQuery,
  scanAll,
  syntaxPaths,
} from './check-browsers.ts';
import type { Report, Scan } from './check-browsers.ts';

// A small floor, so the test does not move when browserslist data moves.
const floor = loadFloor('chrome 103, firefox 115, safari 15.6, ios_saf 15.6');

function names(source: string, file = 'sample.ts'): string[] {
  return checkScript(source, file, floor).violations.map((violation) => violation.name);
}

describe('floor', () => {
  test('keeps the oldest version of each browser', () => {
    expect(floor.get('chrome')).toEqual([103]);
    expect(floor.get('safari_ios')).toEqual([15, 6]);
  });

  test('reads the query of .browserslistrc', () => {
    const real = loadFloor(readQuery());
    expect([...real.keys()].toSorted()).toEqual([
      'chrome',
      'edge',
      'firefox',
      'safari',
      'safari_ios',
    ]);
  });
});

// Reads `build.target` from the Vite that `packages/brumate` installs. The root does not depend on
// Vite, so it is resolved from that package.
async function getViteTarget(): Promise<string[]> {
  const require = createRequire(new URL('../packages/brumate/package.json', import.meta.url));
  const vite = (await import(pathToFileURL(require.resolve('vite')).href)) as {
    resolveConfig(
      inline: { configFile: false; root: string },
      command: 'build',
    ): Promise<{ build: { target: string[] } }>;
  };
  const root = fileURLToPath(new URL('.', import.meta.url));
  const config = await vite.resolveConfig({ configFile: false, root }, 'build');
  return config.build.target;
}

describe("Vite's default target", () => {
  test('.browserslistrc names the same browsers and minimum versions', async () => {
    // Step 1: `safari16.4` to browser and version. Vite says `ios` where browserslist says `ios_saf`.
    const expected: Record<string, number> = {};
    for (const target of await getViteTarget()) {
      const match = /^([a-z]+)(\d+(?:\.\d+)?)$/.exec(target);
      if (match === null) {
        throw new Error(`unknown build.target entry: ${target}`);
      }
      const [, name, version] = match;
      expected[name === 'ios' ? 'ios_saf' : name] = Number(version);
    }
    // Step 2: the oldest version of each browser of the query. Every browser of the query counts,
    // so one that Vite does not name fails too.
    const actual: Record<string, number> = {};
    for (const entry of browserslist(readQuery())) {
      const [name, versions] = entry.split(' ');
      const version = Number.parseFloat(versions.split('-')[0]);
      actual[name] = Math.min(version, actual[name] ?? version);
    }
    expect(actual).toEqual(expected);
  });
});

describe('BCD paths', () => {
  test('every syntax path exists in the installed data', () => {
    for (const path of syntaxPaths()) {
      expect([path, hasFeature(path)]).toEqual([path, true]);
    }
  });
});

// A newer floor than that of the other tests, at which `FormData` still has no submitter.
const chrome111 = loadFloor('chrome 111, firefox 114, safari 16.4');

function argumentNames(source: string, isBuilt = false): string[] {
  const file = isBuilt ? 'sample.js' : 'sample.ts';
  return checkScript(source, file, chrome111, 0, isBuilt).violations.map((one) => one.name);
}

describe('arguments and options', () => {
  test('every argument path exists in the installed data', () => {
    for (const path of argumentPaths()) {
      expect([path, hasFeature(path)]).toEqual([path, true]);
    }
  });

  test('reports the submitter of FormData, also behind a test of it', () => {
    expect(argumentNames('const data = new FormData(form, submitter);')).toEqual(['submitter']);
    expect(argumentNames('const data = submitter ? new FormData(form, submitter) : null;')).toEqual(
      ['submitter'],
    );
    expect(argumentNames('const data = new FormData(form);')).toEqual([]);
    expect(argumentNames('new window.FormData(form, submitter);')).toEqual(['submitter']);
    expect(argumentNames('new globalThis.FormData(form, submitter);')).toEqual(['submitter']);
  });

  test('does not report it in a function with a probe, as in a build', () => {
    const probed =
      'function read(e,t){try{new FormData(document.createElement(`form`),e)}catch{return new FormData(e,t)}return old(e,t)}';
    expect(argumentNames(probed, true)).toEqual([]);
    // The probe of another function does not count.
    expect(argumentNames(`${probed}function other(e,t){return new FormData(e,t)}`, true)).toEqual([
      'submitter',
    ]);
  });

  test('does not take a `try` around a use for a probe', () => {
    const source =
      'function read(form, submitter) { try { return new FormData(form, submitter); } catch { return null; } }';
    expect(argumentNames(source)).toEqual(['submitter']);
  });

  test('reports an argument of a method of URLSearchParams only', () => {
    expect(argumentNames('url.searchParams.has(name, value);')).toEqual(['value_parameter']);
    expect(
      argumentNames('const params = new URLSearchParams(); params.delete(name, value);'),
    ).toEqual(['value_parameter']);
    expect(argumentNames('cache.delete(request, options);')).toEqual([]);
  });

  test('reports an option that BCD lists, in a literal or a variable', () => {
    expect(argumentNames('fetch(url, { keepalive: true });')).toEqual(['keepalive']);
    expect(argumentNames('input.focus({ focusVisible: true });')).toEqual(['focusVisible']);
    expect(argumentNames('const options = { priority: `low` }; fetch(url, options);')).toEqual([
      'priority',
    ]);
    expect(argumentNames('element.attachShadow({ mode, clonable: true } as Init);')).toEqual([
      'clonable',
    ]);
    expect(argumentNames('input.focus({ preventScroll: true });')).toEqual([]);
    // A function of the file has its own options.
    expect(argumentNames('function fetch() {} fetch(url, { priority: 1 });')).toEqual([]);
  });

  test('reads the constructors of Intl', () => {
    expect(argumentNames('new Intl.PluralRules(locale, options);')).toEqual(['options_parameter']);
    expect(argumentNames('new Intl.PluralRules(locale);')).toEqual([]);
  });

  test('does not report the default value of an option', () => {
    expect(argumentNames('new Intl.NumberFormat(locale, { roundingIncrement: 1 });')).toEqual([]);
    expect(argumentNames('new Intl.NumberFormat(locale, { roundingIncrement: 5 });')).toEqual([
      'roundingIncrement',
    ]);
    // A minified build writes the string as a template.
    for (const value of ["'halfExpand'", '`halfExpand`']) {
      expect(argumentNames(`new Intl.NumberFormat(locale, { roundingMode: ${value} });`)).toEqual(
        [],
      );
    }
    expect(argumentNames("new Intl.NumberFormat(locale, { roundingMode: 'floor' });")).toEqual([
      'roundingMode',
    ]);
  });

  test('does not report an option that loses nothing where it is missing', () => {
    expect(argumentNames(`new Request(url, { method, body, duplex: 'half' });`)).toEqual([]);
  });
});

describe('scripts', () => {
  test('reports an API newer than the floor, with the first version', () => {
    const { violations } = checkScript('const sorted = list.toSorted();', 'sample.ts', floor);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ kind: 'api', name: 'toSorted', line: 1 });
    expect(violations[0].needs).toContainEqual({ browser: 'chrome', first: '110' });
  });

  test('reports syntax newer than the floor', () => {
    expect(names('const found = /(?<=a)b/.test(text);')).toEqual(['regex lookbehind']);
    expect(names("const found = new RegExp(`(?<=a)${text}`, 'g');")).toEqual(['regex lookbehind']);
    expect(names('class A { static { setup(); } }')).toEqual(['static block']);
  });

  test('reports a static member of a global', () => {
    expect(names('const sorted = Object.groupBy(list, key);')).toEqual(['groupBy']);
    expect(names('const ok = Object.hasOwn(value, key);')).toEqual([]);
  });

  test('reports a member of a global object, and none for HTML popover', () => {
    expect(names('document.startViewTransition(update);')).toEqual(['startViewTransition']);
    expect(names('dialog.showPopover();')).toEqual(['showPopover']);
    expect(names('const kind = new Popover(props);')).toEqual([]);
  });

  test('does not report an API inside the floor', () => {
    const source = `
      const a = list.at(-1);
      const b = text.replaceAll('a', 'b');
      const c = Object.hasOwn(value, key);
      const d = structuredClone(value);
    `;
    expect(names(source)).toEqual([]);
  });

  test('does not report a name that the file declares itself', () => {
    expect(names('function structuredClone() {}\nstructuredClone();')).toEqual([]);
    expect(names("import * as v from 'validator';\nv.union(a, b);")).toEqual([]);
  });

  test('does not report a member of a type that user code names too', () => {
    expect(names('transition.ready.then(done);\nitem.take();')).toEqual([]);
  });

  test('reports an unguarded use and skips guarded ones', () => {
    const source = `
      // reported
      document.startViewTransition(update);
      window.requestIdleCallback(run);
      // guarded by typeof
      if (typeof document.startViewTransition === 'function') {
        document.startViewTransition(update);
      }
      const start = typeof document.startViewTransition === 'function' ? document.startViewTransition(a) : b();
      // guarded by ?? and ||
      const idle = window.requestIdleCallback ?? setTimeout;
      const wait = window.requestIdleCallback || setTimeout;
      // guarded by && and in
      const ok = 'startViewTransition' in document && document.startViewTransition(update);
      const live = element.checkVisibility && element.checkVisibility();
      // guarded by an optional call
      element.checkVisibility?.();
      // guarded by a negated test
      const shown = typeof element.checkVisibility !== 'function' || element.checkVisibility();
    `;
    const found = checkScript(source, 'sample.ts', floor).violations;
    expect(found.map((violation) => [violation.name, violation.line])).toEqual([
      ['startViewTransition', 3],
      ['requestIdleCallback', 4],
    ]);
  });

  test('a guard on another name does not count', () => {
    const source = `
      if (typeof document.checkVisibility === 'function') {
        document.startViewTransition(update);
      }
    `;
    expect(names(source)).toEqual(['startViewTransition']);
  });

  test('never guards syntax', () => {
    const source = `
      if (typeof RegExp === 'function') {
        const found = /(?<=a)b/.test(text);
      }
    `;
    expect(names(source)).toEqual(['regex lookbehind']);
  });

  test('reads TypeScript', () => {
    const source = `
      interface Box { items: string[] }
      const box = { items: [] } as Box;
      export function last(items: string[]): string | undefined {
        return items.toReversed()[0];
      }
    `;
    expect(names(source)).toEqual(['toReversed']);
  });
});

describe('string keys', () => {
  test('are read like a name', () => {
    expect(names('document["startViewTransition"](update);')).toEqual(['startViewTransition']);
    expect(names('document[`startViewTransition`](update);')).toEqual(['startViewTransition']);
    expect(names('const role = el["role"];')).toEqual(['role']);
    expect(names('list?.["toSorted"]();')).toEqual([]);
  });

  test('that the code computes are not read', () => {
    expect(names('el[role];\nel[`to${kind}`]();')).toEqual([]);
  });

  test('count in a guard', () => {
    expect(names('typeof document[`startViewTransition`] === `function` && run();')).toEqual([]);
    expect(
      names('if (`startViewTransition` in document) document[`startViewTransition`](update);'),
    ).toEqual([]);
    expect(names('el[`toSorted`] && el[`toSorted`]();')).toEqual([]);
  });

  test('do not make a guard of a template that is only text', () => {
    expect(names('list.includes(`toSorted`) ? list.toSorted() : list;')).toEqual(['toSorted']);
  });

  test('do not make a guard of a template with a value', () => {
    expect(names('`toSorted${x}` in y && list.toSorted();')).toEqual(['toSorted']);
    expect(names('`to${x}Sorted` in y && list.toSorted();')).toEqual(['toSorted']);
  });
});

// The names of the violations and of the unsure sites of a built file.
function checkBuilt(source: string): [string[], string[]] {
  const result = checkScript(source, 'chunk.js', floor, 0, true);
  return [
    result.violations.map((violation) => violation.name),
    result.unsure.map((violation) => violation.name),
  ];
}

describe('ARIA names in built output', () => {
  test('on a plain object are unsure', () => {
    expect(checkBuilt('const field = { role: "textbox" };\nuse(field.role);')).toEqual([
      [],
      ['role'],
    ]);
    expect(checkBuilt('use(mergeAttributes([a, b])[`role`], state.ariaLabel);')).toEqual([
      [],
      ['role', 'ariaLabel'],
    ]);
  });

  test('on an element are still reported', () => {
    expect(checkBuilt('use(document.body.role);')).toEqual([['role'], []]);
    expect(checkBuilt('use(a.closest("li").ariaLabel);')).toEqual([['ariaLabel'], []]);
    expect(
      checkBuilt('const a = b.querySelector("ul") ?? b;\nfunction f() { a.role = "menu"; }'),
    ).toEqual([['role'], []]);
    expect(
      checkBuilt('for (let a = b.firstElementChild; a; a = a.nextElementSibling) use(a.role);'),
    ).toEqual([['role'], []]);
  });

  test('on the result of each element call are still reported', () => {
    for (const call of ['querySelector', 'closest', 'getElementById', 'elementFromPoint']) {
      expect([call, checkBuilt(`use(a.${call}(b).role);`)]).toEqual([call, [['role'], []]]);
    }
    expect(checkBuilt('use(document.createElement("a").role);')).toEqual([['role'], []]);
    expect(checkBuilt('use(document.createElementNS(a, "g").role);')).toEqual([['role'], []]);
  });

  test('`body` counts on `document` only', () => {
    expect(checkBuilt('use(response.body.role);')).toEqual([[], ['role']]);
  });

  test('follows a variable to its declaration', () => {
    for (const source of [
      'if (x) { var a = document.body; } use(a.role);',
      'function f() { for (;;) { var a = document.body; break; } return a.role; }',
      'switch (x) { case 1: const a = document.body; break; case 2: use(a.role); }',
      'const a = document.body, b = a; function f(a) { return b.role; }',
    ]) {
      expect([source, checkBuilt(source)]).toEqual([source, [['role'], []]]);
    }
  });

  test('a method and an element reference are never unsure', () => {
    expect(checkBuilt('e.target.ariaNotify("Saved");')).toEqual([['ariaNotify'], []]);
    expect(checkBuilt('use(a.ariaControlsElements, a.ariaActiveDescendantElement);')).toEqual([
      ['ariaControlsElements', 'ariaActiveDescendantElement'],
      [],
    ]);
  });

  test('a parameter hides an outer element', () => {
    expect(checkBuilt('const a = document.body;\nfunction f(a) { return a.role; }')).toEqual([
      [],
      ['role'],
    ]);
  });

  test('other names on an unknown receiver are still reported', () => {
    expect(checkBuilt('list.toSorted();')).toEqual([['toSorted'], []]);
    expect(checkBuilt('e.target.setHTMLUnsafe(html);')).toEqual([['setHTMLUnsafe'], []]);
  });

  test('source files have no unsure sites', () => {
    expect(names('use(field.role);')).toEqual(['role']);
  });
});

// Scans one file of each area, written to a folder of its own.
function scanPair(shipped: string, built: string): Report {
  const folder = mkdtempSync(join(tmpdir(), 'browsers-'));
  const scans: Scan[] = [
    { file: join(folder, 'shipped.ts'), area: 'shipped' },
    { file: join(folder, 'built.js'), area: 'built' },
  ];
  writeFileSync(scans[0].file, shipped);
  writeFileSync(scans[1].file, built);
  const report = scanAll(scans, floor, folder);
  rmSync(folder, { recursive: true });
  return report;
}

describe('report', () => {
  test('lists unsure sites of built files only, without setting the exit code', () => {
    const report = scanPair('export {};', 'use(field.role);');
    expect(report.unsure.map((violation) => violation.file)).toEqual(['built.js']);
    expect(report.built).toEqual([]);
    expect(hasViolations(report)).toBe(false);
  });

  test('keeps the same use in a shipped file as a violation', () => {
    const report = scanPair('use(field.role);', 'export {};');
    expect(report.shipped.map((violation) => violation.file)).toEqual(['shipped.ts']);
    expect(report.unsure).toEqual([]);
    expect(hasViolations(report)).toBe(true);
  });

  test('sets the exit code for a built violation', () => {
    expect(hasViolations(scanPair('export {};', 'use(document.body.role);'))).toBe(true);
  });
});

describe('CSS', () => {
  test('reports a property, a function, a pseudo-class, an at-rule and nesting', () => {
    const source = `
      .a { text-wrap: balance; color: color-mix(in srgb, red, blue); height: 100dvh; }
      .b:has(.c) { display: block; }
      @container (min-width: 10px) { .d { margin: 0; } }
      .e { & .f { color: red; } }
    `;
    const found = checkCss(source, 'sample.css', floor).violations.map(
      (violation) => violation.name,
    );
    expect(found).toContain('text-wrap');
    expect(found).toContain('color-mix()');
    expect(found).toContain('unit dvh');
    expect(found).toContain(':has');
    expect(found).toContain('@container');
    expect(found).toContain('nesting');
  });

  test('does not report CSS inside the floor', () => {
    const source = `
      .a { inset: 0; min-width: min(10px, 50%); width: clamp(1px, 2vw, 3px); gap: 4px; }
      .a:focus-visible, .a:focus-within { outline: 0; }
      .b:not(.c, .d) { display: grid; aspect-ratio: 1; }
    `;
    expect(checkCss(source, 'sample.css', floor).violations).toEqual([]);
  });

  test('reads a .brm style that holds a ${} value', () => {
    const source =
      '<style>\n  .a {\n    background: ${color};\n    text-wrap: balance;\n  }\n</style>';
    const [block] = getBlocks(source);
    const { violations, error } = checkCss(block.source, 'Sample.brm', floor, block.lineOffset);
    expect(error).toBeUndefined();
    expect(violations.map((violation) => [violation.name, violation.line])).toEqual([
      ['text-wrap', 4],
    ]);
  });
});

function cssNames(source: string): string[] {
  return checkCss(source, 'sample.css', floor).violations.map((violation) => violation.name);
}

describe('ignore comments', () => {
  test('hides the site on the next line only, in a script', () => {
    const source = [
      '// browsers-ignore: guarded by the caller',
      'list.toSorted();',
      'list.toReversed();',
    ].join('\n');
    const result = checkScript(source, 'sample.ts', floor, 10);
    expect(result.violations.map((violation) => violation.name)).toEqual(['toReversed']);
    expect(result.ignores).toEqual([
      { file: 'sample.ts', line: 12, reason: 'guarded by the caller' },
    ]);
  });

  test('needs a reason', () => {
    expect(names('// browsers-ignore\nlist.toSorted();')).toEqual(['toSorted']);
    expect(names('// browsers-ignore:   \nlist.toSorted();')).toEqual(['toSorted']);
  });

  test('is a comment of its own on the line before', () => {
    expect(names('start(); // browsers-ignore: no\nlist.toSorted();')).toEqual(['toSorted']);
    expect(names('// browsers-ignore: no\n\nlist.toSorted();')).toEqual(['toSorted']);
    expect(names('const text = `\n// browsers-ignore: no`;\nlist.toSorted();')).toEqual([
      'toSorted',
    ]);
  });

  test('hides the declaration on the next line only, in CSS', () => {
    const source = [
      '.a {',
      '  /* browsers-ignore: only matters in forced colors */',
      '  text-wrap: balance;',
      '  height: 100dvh;',
      '}',
    ].join('\n');
    const result = checkCss(source, 'sample.css', floor);
    expect(result.violations.map((violation) => violation.name)).toEqual(['unit dvh']);
    expect(result.ignores).toEqual([
      { file: 'sample.css', line: 3, reason: 'only matters in forced colors' },
    ]);
  });

  test('needs a reason and its own line in CSS', () => {
    expect(cssNames('.a {\n  /* browsers-ignore: */\n  text-wrap: balance;\n}')).toEqual([
      'text-wrap',
    ]);
    expect(
      cssNames('.a {\n  color: red; /* browsers-ignore: no */\n  text-wrap: balance;\n}'),
    ).toEqual(['text-wrap']);
  });
});

describe('.brm files', () => {
  test('finds script and style blocks with their line offsets', () => {
    const source = '<script>\n  const a = 1;\n</script>\n\n<style>\n  .a { color: red; }\n</style>';
    const blocks = getBlocks(source);
    expect(blocks.map((block) => [block.kind, block.lineOffset])).toEqual([
      ['script', 0],
      ['style', 4],
    ]);
  });
});

describe('files', () => {
  test('the runtime set holds the client and leaves the server out', () => {
    const files = getRuntimeFiles().map((file) => file.replace(/^.*\/runtime\//, ''));
    expect(files).toContain('boot.ts');
    expect(files).toContain('client/updates.ts');
    expect(files).not.toContain('server.ts');
    expect(files).not.toContain('request.ts');
  });

  test('a build folder with no script is an error', () => {
    expect(() => getScans(undefined, ['no-such-folder'])).toThrow(
      'No .js or .mjs file is in no-such-folder.',
    );
  });

  test('the runtime set holds every export of the package that a browser loads', () => {
    // The exports that run on the server, in tests or in dev only. Helpers of `./server` that a
    // browser build takes in are read by `--dist` alone.
    const elsewhere = new Set(['./server', './otel', './testing', './devtools']);
    const manifest = JSON.parse(
      readFileSync(new URL('../packages/brumate/package.json', import.meta.url), 'utf8'),
    ) as { exports: Record<string, { default?: string } | string> };
    const files = new Set(
      getRuntimeFiles().map((file) => file.replace(/^.*\/(?:runtime|brumate(?=\/forms\/))\//, '')),
    );
    const missing: string[] = [];
    for (const [name, entry] of Object.entries(manifest.exports)) {
      const target = typeof entry === 'string' ? entry : (entry.default ?? '');
      const built = /^\.\/dist\/runtime\/(.+)\.js$/.exec(target);
      const file = built ? `${built[1]}.ts` : /^\.\/(forms\/.+\.ts)$/.exec(target)?.[1];
      if (file !== undefined && !elsewhere.has(name) && !files.has(file)) {
        missing.push(name);
      }
    }
    expect(missing).toEqual([]);
  });
});
