import { describe, expect, test } from 'vitest';

import {
  checkCss,
  checkScript,
  getBlocks,
  getRuntimeFiles,
  hasFeature,
  loadFloor,
  syntaxPaths,
} from './check-browsers.ts';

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
    const real = loadFloor('cover 95%, not ie 11');
    expect(real.has('chrome')).toBe(true);
    expect(real.has('ie')).toBe(false);
  });
});

describe('BCD paths', () => {
  test('every syntax path exists in the installed data', () => {
    for (const path of syntaxPaths()) {
      expect([path, hasFeature(path)]).toEqual([path, true]);
    }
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
});
