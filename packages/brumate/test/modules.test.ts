import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseSync } from 'oxc-parser';
import { build as viteBuild, createServer } from 'vite';
import { describe, expect, it } from 'vitest';
import { CompileError, compile } from '../src/index.ts';
import type { CompileResult } from '../src/index.ts';
import { mayExportFunction } from '../src/modules.ts';
import { generateShared } from '../src/shared-module.ts';
import { render } from '../src/runtime/server.ts';
import brumate from '../src/vite.ts';

const header =
  "<script>\n  import { $signal } from 'brumate/signals';\n  import { counter } from './counter.brm.ts';\n";

/** Compiles a component next to modules, given by their names in /app. */
function build(
  script: string,
  modules: Record<string, string>,
  markup = '<p>{count}</p>',
): CompileResult {
  return compile(`${header}${script}\n</script>\n\n${markup}\n`, {
    filename: 'App.brm',
    path: '/app/App.brm',
    resolveModule: (specifier, importer) => {
      const path = new URL(specifier, `file://${importer}`).pathname;
      const source = modules[path.slice('/app/'.length)];
      return source === undefined ? undefined : { path, source };
    },
  });
}

/** The message of the compile error, with the place it points at in the component. */
function failure(script: string, modules: Record<string, string>): string {
  try {
    build(script, modules);
  } catch (error) {
    if (error instanceof CompileError) {
      return error.message;
    }
    throw error;
  }
  throw new Error('It compiled');
}

const counter = `import { $memo, $signal } from 'brumate/signals';

export function counter(start: number) {
  let count = $signal(start);
  const double = $memo(count * 2);
  return { count, double, increment: () => count++ };
}
`;

describe('reactive logic in modules', () => {
  it('copies the body in place of the call, with names that do not clash', () => {
    const result = build(
      '  let double = $signal(0);\n  const { count, increment } = counter(1);',
      { 'counter.brm.ts': counter },
      '<button onClick=increment>{count} {double}</button>',
    );
    // A literal argument is written into the code, so it is not a value in the state of the page.
    expect(result.file.source).toContain('let count = $signal(1);');
    // `double` is not destructured, so its local gets a name of its own.
    expect(result.file.source).toContain('const counter_double = $memo(count * 2);');
    expect(result.file.source).toContain('const increment = () => count++;');
    expect(result.modules).toEqual(['/app/counter.brm.ts']);
  });

  it('reads a name argument through the parameter, so a signal passed in stays reactive', () => {
    const result = build('  let base = $signal(3);\n  const { count } = counter(base);', {
      'counter.brm.ts': counter,
    });
    expect(result.file.source).toContain('let count = $signal(base);');
  });

  it('keeps a local for a parameter that the function assigns to', () => {
    const result = build('  let base = $signal(3);\n  const { count } = counter(base);', {
      'counter.brm.ts': `import { $signal } from 'brumate/signals';\nexport function counter(start: number) {\n  start = start * 2;\n  let count = $signal(start);\n  return { count };\n}\n`,
    });
    // Writing the parameter must not write the component's signal.
    expect(result.file.source).toContain('let counter_start = (base);');
    expect(result.file.source).toContain('counter_start = counter_start * 2;');
  });

  it('imports what the function reads from its module, from the component', () => {
    const result = build('  const { count } = counter(1);', {
      'counter.brm.ts': `import { $signal } from 'brumate/signals';\nimport { clamp } from './lib/math.ts';\nexport const MAX = 9;\nexport function counter(start: number) {\n  let count = $signal(clamp(start, MAX));\n  return { count };\n}\n`,
    });
    expect(result.file.source).toContain("import { clamp } from './lib/math.ts';");
    expect(result.file.source).toContain("import { MAX } from './counter.brm.ts';");
  });

  it('follows module functions that call module functions', () => {
    const result = build('  const { count } = counter(1);', {
      'counter.brm.ts': `import { base } from './base.brm.ts';\nexport function counter(start: number) {\n  const { value } = base(start);\n  return { count: value };\n}\n`,
      'base.brm.ts': `import { $signal } from 'brumate/signals';\nexport function base(start: number) {\n  let value = $signal(start);\n  return { value };\n}\n`,
    });
    expect(result.file.source).toContain('$signal(');
    expect(result.modules.toSorted()).toEqual(['/app/base.brm.ts', '/app/counter.brm.ts']);
  });

  it('reports an error in the module at the call, with its place in the module', () => {
    const message = failure('  const { count } = counter(1);', {
      'counter.brm.ts': `import { $memo, $signal } from 'brumate/signals';\nexport function counter(start: number) {\n  let count = $signal(start);\n  const double = $memo(count++);\n  return { count, double };\n}\n`,
    });
    expect(message).toContain('(in counter.brm.ts:4:');
    expect(message).toMatch(/\(App\.brm:4:3\)$/);
  });

  it.each([
    [
      'a call inside a function',
      '  function make() {\n    return counter(1);\n  }',
      /at the top level of a script/,
    ],
    [
      'a call without destructuring',
      '  const result = counter(1);',
      /Destructure what counter returns/,
    ],
    ['a key that it does not return', '  const { total } = counter(1);', /does not return total/],
  ])('rejects %s', (_, script, error) => {
    expect(failure(script, { 'counter.brm.ts': counter })).toMatch(error);
  });

  it('asks to export a name of the module that the function reads', () => {
    const message = failure('  const { count } = counter(1);', {
      'counter.brm.ts': `import { $signal } from 'brumate/signals';\nconst START = 1;\nexport function counter() {\n  let count = $signal(START);\n  return { count };\n}\n`,
    });
    expect(message).toContain('reads START, which ./counter.brm.ts does not export');
  });

  it('maps the copied code back to the module', () => {
    const result = build(
      '  const { count, increment } = counter(1);',
      { 'counter.brm.ts': counter },
      '<button onClick=increment>{count}</button>',
    );
    const handler = Object.keys(result.maps.parts).find((part) => part !== 'update')!;
    expect(result.maps.parts[handler]!.sources).toEqual(['App.brm', '/app/counter.brm.ts']);
    expect(result.maps.parts[handler]!.sourcesContent[1]).toBe(counter);
  });

  it('calls shared code for what runs in the browser, so two calls ship it once', () => {
    const result = build(
      '  const { count, increment } = counter(1);\n  const { count: other, increment: bump } = counter(2);',
      { 'counter.brm.ts': counter },
      '<button onClick=increment>{count}</button><button onClick=bump>{other}</button>',
    );
    const parts = Object.values(result.parts).join('\n');
    expect(parts).toContain('import * as $$m0 from "./counter.brm.ts?brumate-shared";');
    // Each handler passes the slot of its own count, and the memo gets a literal start.
    expect(parts).toMatch(
      /const increment\$ = \(\$\$s, \.\.\.\$\$a\) => \$\$m0\.s\d+\(\$\$s, \[\d+\], \.\.\.\$\$a\);/,
    );
    expect(parts).not.toContain('count++');
  });

  it('reports a local that the function returns under two keys', () => {
    expect(() =>
      build(
        '  const { up, cancel } = counter();',
        {
          'counter.brm.ts': `import { $signal } from 'brumate/signals';\nexport function counter() {\n  let down = $signal(false);\n  function up() {\n    down = false;\n  }\n  return { up, cancel: up };\n}\n`,
        },
        '<button onPointerUp=up onPointerCancel=cancel>Press</button>',
      ),
    ).toThrow('counter returns up as up and as cancel');
  });

  it('copies code that needs the component to compile it, such as $isPending', () => {
    const result = build(
      '  const { count, busy } = counter(1);',
      {
        'counter.brm.ts': `import { $isPending, $memo, $signal } from 'brumate/signals';\nexport function counter(start: number) {\n  let count = $signal(start);\n  const later = $memo(Promise.resolve(count));\n  const busy = $memo($isPending(later));\n  return { count, busy, increment: () => count++ };\n}\n`,
      },
      '<button onClick=(() => count++)>{count} {busy}</button>',
    );
    expect(result.parts.update).toContain('$$b.pending(');
  });
});

describe('imports that a prop passes', () => {
  const files: Record<string, string> = {
    'fns.ts': [
      'export function even(value: number) { return value % 2 === 0; }',
      'export const odd = (value: number) => value % 2 === 1;',
      'export const LIMIT = 4;',
      'export const DAYS = [1, 2];',
      'function local() {}',
      'export { local as renamed };',
      'export default function () {}',
    ].join('\n'),
    'more.ts': "export { even as again } from './fns.ts';\nexport * from './fns.ts';",
    'data.json': '{ "a": 1 }',
  };
  const resolve = (specifier: string, importer: string) => {
    const path = new URL(specifier, `file://${importer}`).pathname;
    const source = files[path.slice('/app/'.length)];
    return source === undefined ? undefined : { path, source };
  };
  const may = (specifier: string, name: string): boolean =>
    mayExportFunction(specifier, name, '/app/App.brm', resolve);

  it('are functions when the module exports one', () => {
    expect(may('./fns.ts', 'even')).toBe(true);
    expect(may('./fns.ts', 'odd')).toBe(true);
    expect(may('./fns.ts', 'renamed')).toBe(true);
    expect(may('./fns.ts', 'default')).toBe(true);
    expect(may('./more.ts', 'again')).toBe(true);
    expect(may('./more.ts', 'odd')).toBe(true);
  });

  it('are values when the module exports a value, and functions when it cannot be read', () => {
    expect(may('./fns.ts', 'LIMIT')).toBe(false);
    expect(may('./more.ts', 'DAYS')).toBe(false);
    expect(may('./data.json', 'default')).toBe(false);
    expect(may('./Card.brm', 'default')).toBe(false);
    expect(may('date-fns', 'isWeekend')).toBe(true);
  });

  it('marks a function prop, and passes a value as it is', () => {
    const result = compile(
      [
        '<script>',
        "  import Card from './Card.brm';",
        "  import { even, DAYS } from './fns.ts';",
        '</script>',
        '',
        '<Card keep=even days=DAYS />',
      ].join('\n'),
      { filename: 'App.brm', path: '/app/App.brm', resolveModule: resolve },
    );
    expect(result.server).toMatch(
      /"keep": \$\$ctx\.fn\(\(?even\)?, "App_\w+#h\d+", \$\$s\d+, \[\]\)/,
    );
    expect(result.server).toMatch(/"days": \(?DAYS\)?[ ,}]/);
    expect(Object.values(result.parts).join('\n')).not.toContain('DAYS');
  });
});

/** The errors of the three outputs, such as a name that one of them declares twice. */
function outputErrors(result: CompileResult): string[] {
  const errors: string[] = [];
  const outputs = [result.server, result.client, result.render, ...Object.values(result.parts)];
  for (const output of outputs) {
    for (const error of parseSync('output.ts', output, { showSemanticErrors: true }).errors) {
      errors.push(error.message);
    }
  }
  return errors;
}

/** A module of `useValue()`, with `name` above it and `VALUE` as the start of its signal. */
function own(name: string): string {
  return `import { $signal } from 'brumate/signals';\n${name}\nexport function useValue() {\n  let value = $signal<unknown>(VALUE);\n  return { value };\n}\n`;
}

/** Compiles a component whose `<script module>` holds `module`, and calls `useValue()`. */
function component(module: string, files: Record<string, string>): CompileResult {
  return compile(
    `<script module>\n  ${module}\n</script>\n\n<script>\n  import { useValue } from './state.brm.ts';\n  const { value } = useValue();\n</script>\n\n<p>{value}</p>\n`,
    {
      filename: 'App.brm',
      path: '/app/App.brm',
      resolveModule: (specifier, importer) => {
        const path = new URL(specifier, `file://${importer}`).pathname;
        const source = files[path.slice('/app/'.length)];
        return source === undefined ? undefined : { path, source };
      },
    },
  );
}

/** A module of a helper `name` that reads `one` of the module `from`. */
function helper(name: string, from: string): string {
  return `import { $signal } from 'brumate/signals';\nimport { one } from './${from}.ts';\nexport function ${name}() {\n  let value = $signal(one);\n  return { value };\n}\n`;
}

describe('names that <script module> takes', () => {
  it.each([
    ['a type import', "import type { Color } from './color.ts';"],
    ['an inline type import', "import { one, type Color } from './color.ts';"],
    ['a value import', "import { Color } from './color.ts';"],
    ['a default import', "import Color from './color.ts';"],
    ['a namespace import', "import * as Color from './color.ts';"],
  ])('gives a helper an alias for %s of the same file', (_, module) => {
    const result = component(module, {
      'state.brm.ts': own("import { Color } from './color.ts';").replace('VALUE', 'new Color()'),
    });
    expect(result.file.source).toContain("import { Color as useValue_Color } from './color.ts';");
    expect(result.file.source).toContain('new useValue_Color()');
    expect(outputErrors(result)).toEqual([]);
  });

  it('keeps the name of another file for the helper', () => {
    const result = component("import { Color } from './color.ts';", {
      'state.brm.ts': own("import { Color } from './other.ts';").replace('VALUE', 'Color'),
    });
    expect(result.file.source).toContain("import { Color as useValue_Color } from './other.ts';");
    expect(result.file.source).toContain('$signal<unknown>(useValue_Color)');
    expect(outputErrors(result)).toEqual([]);
  });

  it.each([
    ['a function', 'function Color() {}'],
    ['a const', 'const Color = 1;'],
    ['a pattern', 'const { a: Color } = { a: 1 };'],
    ['an exported const', 'export const Color = 1;'],
    ['a class', 'class Color {}'],
    ['an enum', 'enum Color { Red }'],
    ['a type', 'type Color = number;'],
    ['an exported type', 'export type Color = number;'],
    ['an interface', 'interface Color {}'],
    ['a namespace', 'declare namespace Color {}'],
  ])('gives a helper an alias when the component declares %s', (_, module) => {
    const result = component(module, {
      'state.brm.ts': own('export const Color = 2;').replace('VALUE', 'Color'),
    });
    expect(result.file.source).toContain(
      "import { Color as useValue_Color } from './state.brm.ts';",
    );
    expect(result.file.source).toContain('$signal<unknown>(useValue_Color)');
    expect(outputErrors(result)).toEqual([]);
  });

  it('gives a type and an interface of the instance script an alias too', () => {
    for (const declaration of ['type Color = number;', 'interface Color {}']) {
      const result = build(`  ${declaration}\n  const { count } = counter(1);`, {
        'counter.brm.ts': `import { $signal } from 'brumate/signals';\nimport { Color } from './color.ts';\nexport function counter(start: number) {\n  let count = $signal(new Color(start));\n  return { count };\n}\n`,
      });
      expect(result.file.source).toContain('new counter_Color(1)');
      expect(outputErrors(result)).toEqual([]);
    }
  });

  it.each([
    ['', '$signal'],
    [' as signal', 'signal'],
  ])('reads a compile-time function that it imports%s', (alias, name) => {
    const result = component(`import { $signal${alias} } from 'brumate/signals';`, {
      'state.brm.ts': own('').replace('VALUE', '1'),
    });
    expect(result.file.source.match(/from 'brumate\/signals'/g)).toHaveLength(1);
    expect(result.file.source).toContain(`${name}<unknown>(1)`);
    expect(outputErrors(result)).toEqual([]);
  });

  it('gives two helpers with one name of different modules two names', () => {
    const result = compile(
      "<script module>\n  const one = 0;\n</script>\n\n<script>\n  import { first } from './first.brm.ts';\n  import { second } from './second.brm.ts';\n  const { value: a } = first();\n  const { value: b } = second();\n</script>\n\n<p>{one} {a} {b}</p>\n",
      {
        filename: 'App.brm',
        path: '/app/App.brm',
        resolveModule: (specifier, importer) => {
          const path = new URL(specifier, `file://${importer}`).pathname;
          const files: Record<string, string> = {
            '/app/first.brm.ts': helper('first', 'a'),
            '/app/second.brm.ts': helper('second', 'b'),
          };
          const source = files[path];
          return source === undefined ? undefined : { path, source };
        },
      },
    );
    expect(result.file.source).toContain("import { one as first_one } from './a.ts';");
    expect(result.file.source).toContain("import { one as second_one } from './b.ts';");
    expect(outputErrors(result)).toEqual([]);
  });

  it.each([
    ['a type import', "import type { Shade } from './color.ts';"],
    ['an inline type import', "import { type Shade } from './color.ts';"],
  ])('imports %s of a helper as a type', (_, line) => {
    const result = component("import type { Shade } from './color.ts';", {
      'state.brm.ts': own(line).replace('unknown>(VALUE', 'Shade>(1'),
    });
    expect(result.file.source).toContain(
      "import type { Shade as useValue_Shade } from './color.ts';",
    );
    expect(result.file.source).toContain('$signal<useValue_Shade>(1)');
    expect(outputErrors(result)).toEqual([]);
  });

  it('imports a name as a value when one function reads its type and another its value', () => {
    const result = build(
      "  import { kind } from './kind.brm.ts';\n  const { count } = counter(1);\n  const { made } = kind();",
      {
        'counter.brm.ts': `import { $signal } from 'brumate/signals';\nimport type { Color } from './color.ts';\nexport function counter(a: number) {\n  let count = $signal<Color | number>(a);\n  return { count };\n}\n`,
        'kind.brm.ts': `import { Color } from './color.ts';\nexport function kind() {\n  const made = new Color();\n  return { made };\n}\n`,
      },
    );
    expect(result.file.source).toContain("\nimport { Color } from './color.ts';");
    expect(result.file.source).not.toContain('import type');
    expect(result.file.source).toContain('new Color()');
    expect(outputErrors(result)).toEqual([]);
  });

  it('imports an interface that a module declares as a type', () => {
    const result = build('  const { count } = counter(1);', {
      'counter.brm.ts': `import { $signal } from 'brumate/signals';\nexport interface Item {\n  a: number;\n}\nexport function counter(a: number) {\n  let count = $signal<Item>({ a });\n  return { count };\n}\n`,
    });
    expect(result.file.source).toContain("import type { Item } from './counter.brm.ts';");
    expect(outputErrors(result)).toEqual([]);
  });

  it.each([
    ['an exported type', 'export type Item = number;'],
    ['a type that export lists', 'type Item = number;\nexport type { Item };'],
  ])('imports %s that a module declares as a type', (_, declaration) => {
    const result = build('  const { count } = counter(1);', {
      'counter.brm.ts': `import { $signal } from 'brumate/signals';\n${declaration}\nexport function counter(a: number) {\n  let count = $signal<Item>(a);\n  return { count };\n}\n`,
    });
    expect(result.file.source).toContain("import type { Item } from './counter.brm.ts';");
    expect(outputErrors(result)).toEqual([]);
  });

  it('imports a value that shares its name with an interface as a value', () => {
    const result = build('  const { count } = counter();', {
      'counter.brm.ts': `import { $signal } from 'brumate/signals';\nexport const Item = 1;\nexport interface Item {}\nexport function counter() {\n  let count = $signal(Item);\n  return { count };\n}\n`,
    });
    expect(result.file.source).toContain("import { Item } from './counter.brm.ts';");
    expect(outputErrors(result)).toEqual([]);
  });

  it.each([
    ['the instance script', '', "import type { Bindable } from 'brumate/signals';"],
    ['<script module>', "import type { Bindable } from 'brumate/signals';", ''],
  ])('keeps `type` of an import of brumate/signals in %s', (_, module, instance) => {
    const result = compile(
      `<script module>\n  ${module}\n</script>\n\n<script>\n  ${instance}\n  const { value }: { value?: Bindable<number> } = $props();\n</script>\n\n<p>{value}</p>\n`.replace(
        '$props()',
        '{}',
      ),
      { filename: 'App.brm' },
    );
    expect(result.server).toContain("import type { Bindable } from 'brumate/signals';");
  });

  it('keeps `type` of a type that a module imports from brumate/signals', () => {
    const result = build('  const { count } = counter(1);', {
      'counter.brm.ts': `import { $signal, type Signal } from 'brumate/signals';\nexport function counter(a: number) {\n  let count = $signal<Signal<number> | number>(a);\n  return { count };\n}\n`,
    });
    expect(result.server).not.toMatch(/import \{[^}]*Signal[^}]*\} from 'brumate\/signals'/);
    expect(outputErrors(result)).toEqual([]);
  });

  it('imports a name that an interface and a namespace share as a value', () => {
    const result = build('  const { count } = counter();', {
      'counter.brm.ts': `import { $signal } from 'brumate/signals';\nexport interface N {}\nexport namespace N {\n  export const x = 5;\n}\nexport function counter() {\n  let count = $signal(N.x);\n  return { count };\n}\n`,
    });
    expect(result.file.source).toContain("import { N } from './counter.brm.ts';");
    expect(outputErrors(result)).toEqual([]);
  });

  it.each([['export '], ['']])('does not import a %snamespace that holds types only', (keyword) => {
    const result = build('  const { count } = counter(1);', {
      'counter.brm.ts': `import { $signal } from 'brumate/signals';\n${keyword}namespace N {\n  export type Id = number;\n  export namespace M {\n    export interface Item {}\n  }\n}\nexport function counter(a: number) {\n  let count = $signal<N.Id>(a);\n  return { count };\n}\n`,
    });
    expect(result.file.source).not.toContain('{ N }');
    expect(outputErrors(result)).toEqual([]);
  });

  it('does not import an ambient namespace, which the module does not export at run time', () => {
    const result = build('  const { count } = counter(1);', {
      'counter.brm.ts': `import { $signal } from 'brumate/signals';\nexport declare namespace N {\n  const x: number;\n  type Id = number;\n}\nexport function counter(a: number) {\n  let count = $signal<N.Id>(a);\n  return { count };\n}\n`,
    });
    expect(result.file.source).not.toContain('{ N }');
  });

  it.each([
    ['a type', 'type Color = number;'],
    ['an interface', 'interface Color {\n    a: number;\n  }'],
    ['an enum', 'enum Color {\n    Red,\n  }'],
  ])('renames %s in the body of a function', (_, declaration) => {
    const files = {
      'counter.brm.ts': `import { $signal } from 'brumate/signals';\nexport function counter(a: number) {\n  ${declaration}\n  let count = $signal<Color | number>(a);\n  return { count };\n}\n`,
    };
    const twice = build(
      '  const { count } = counter(1);\n  const { count: other } = counter(2);',
      files,
    );
    expect(twice.file.source).toContain('$signal<counter_Color | number>');
    expect(twice.file.source).toContain('$signal<counter_Color2 | number>');
    expect(outputErrors(twice)).toEqual([]);
    const shared = component('type Color = string;', {
      'state.brm.ts': `import { $signal } from 'brumate/signals';\nexport function useValue() {\n  ${declaration}\n  let value = $signal<Color | number>(1);\n  return { value };\n}\n`,
    });
    expect(shared.file.source).toContain('$signal<useValue_Color | number>');
    expect(outputErrors(shared)).toEqual([]);
  });

  it('renames each class in the body of a function once', () => {
    const result = build('  const { count } = counter();', {
      'counter.brm.ts': `export function counter() {\n  class A {\n    static one = 1;\n    static two = A.one + 1;\n  }\n  class B extends A {}\n  const C = class Named {\n    static self() {\n      return Named;\n    }\n  };\n  const D = class A {\n    static self() {\n      return A;\n    }\n  };\n  const count = new B() instanceof A && C.self() === C && D.self() === D ? B.two : 0;\n  return { count };\n}\n`,
    });
    expect(result.file.source).toContain('class counter_A {');
    expect(result.file.source).toContain('class counter_B extends counter_A {}');
    expect(result.file.source).toContain('counter_A.one + 1');
    expect(result.file.source).toContain('new counter_B() instanceof counter_A');
    expect(result.file.source).toContain('class Named {');
    expect(outputErrors(result)).toEqual([]);
  });

  it('keeps an enum member that has the name of a local', () => {
    const result = build('  const { count } = counter();', {
      'counter.brm.ts': `export function counter() {\n  type Text = string;\n  enum Kind {\n    Text = 2,\n  }\n  const count: number = Kind.Text;\n  return { count };\n}\n`,
    });
    expect(result.file.source).toContain('Text = 2');
    expect(outputErrors(result)).toEqual([]);
  });

  it('reads a member of the enum, not a local of the same name, in an initializer', () => {
    const result = build('  const { count } = counter();', {
      'counter.brm.ts': `export function counter() {\n  const A = 10;\n  const base = 100;\n  enum K {\n    A = 1,\n    'a-b' = 2,\n    B = A,\n    C = A + base,\n  }\n  const count = K.B + K.C + A;\n  return { count };\n}\n`,
    });
    expect(result.file.source).toContain('B = A,');
    expect(result.file.source).toContain('C = A + counter_base,');
    expect(result.file.source).toContain("'a-b' = 2,");
    expect(result.file.source).toContain('counter_K.B + counter_K.C + counter_A');
    expect(outputErrors(result)).toEqual([]);
  });

  it('does not import an export of the module that an enum member hides', () => {
    const result = component('const A = 3;', {
      'state.brm.ts': `export const A = 10;\nexport function useValue() {\n  enum K {\n    A = 1,\n    B = A,\n  }\n  const value = K.B;\n  return { value };\n}\n`,
    });
    expect(result.file.source).toContain('B = A,');
    expect(result.file.source).not.toContain('useValue_A');
    expect(outputErrors(result)).toEqual([]);
  });

  it('does not import types into the shared module of a module', () => {
    const { code } = generateShared({
      path: '/app/counter.brm.ts',
      source: `import { $signal, type Signal } from 'brumate/signals';\nimport type { Kind } from './kind.ts';\nimport { type Unit, format } from './unit.ts';\nexport interface Item {}\nexport function counter() {\n  let count = $signal(0);\n  const log = () => {\n    const all: [Signal<number>, Kind, Unit, Item] | undefined = undefined;\n    return format(all, count);\n  };\n  return { count, log };\n}\n`,
    });
    expect(code).toMatch(/import \{ format \} from ["']\.\/unit\.ts["'];/);
    expect(code).not.toMatch(/import .*(Signal|Kind|Item)\b/);
    expect(code).not.toMatch(/import .*Unit /);
  });

  it('reads an enum of a function body from the call in the shared module', () => {
    const { code } = generateShared({
      path: '/app/counter.brm.ts',
      source: `export function counter() {\n  enum Kind {\n    One = 1,\n  }\n  const read = () => Kind.One;\n  return { read };\n}\n`,
    });
    expect(code).toContain('$$c.Kind.One');
  });

  it('does not import a name of <script module> that the instance script declares again', () => {
    const result = compile(
      '<script module>\n  const v = 2;\n</script>\n\n<script>\n  const v = 3;\n</script>\n\n<p>{v}</p>\n',
      { filename: 'App.brm' },
    );
    expect(result.render).not.toContain('part=shared');
  });

  it('builds with verbatimModuleSyntax and renders the value of each name', async () => {
    const root = fileURLToPath(new URL('./.output/module-script-names/', import.meta.url));
    rmSync(root, { recursive: true, force: true });
    mkdirSync(root, { recursive: true });
    writeFileSync(
      `${root}tsconfig.json`,
      '{ "compilerOptions": { "verbatimModuleSyntax": true } }',
    );
    writeFileSync(
      `${root}color.ts`,
      [
        "export const Color = { name: 'red' };",
        'export interface Shade {\n  name: string;\n}',
        'export interface Hue {\n  name: string;\n}',
        "export class Tone {\n  static tone = 'dark';\n}",
        '',
      ].join('\n'),
    );
    writeFileSync(
      `${root}state.brm.ts`,
      [
        "import { $signal } from 'brumate/signals';",
        "import { Color, type Shade } from './color.ts';",
        "import type { Hue, Tone } from './color.ts';",
        "export const size = 'large';",
        'export interface Unit {}',
        "export namespace Unit {\n  export const x = 'px';\n}",
        'export interface Label {\n  text: string;\n}',
        'type Count = number;',
        'export type { Count };',
        'export function useColor() {',
        '  let color = $signal<Shade & Hue>(Color);',
        '  let label = $signal<Label>({ text: size });',
        '  let count = $signal<Count | Tone>(1);',
        '  class Base {\n    static one = Unit.x;\n  }',
        '  enum Kind {\n    Flat = 1,\n  }',
        '  type Extra = Kind;',
        '  const extra: Extra = Kind.Flat;',
        '  const unit = extra ? Base.one : extra;',
        '  return { color, label, count, unit };',
        '}',
        '',
      ].join('\n'),
    );
    writeFileSync(
      `${root}tone.brm.ts`,
      "import { $signal } from 'brumate/signals';\nimport { Tone } from './color.ts';\nexport function useTone() {\n  let tone = $signal(Tone.tone);\n  return { tone };\n}\n",
    );
    writeFileSync(
      `${root}App.brm`,
      "<script module>\n  import { Color, type Shade } from './color.ts';\n  import type { Hue } from './color.ts';\n\n  const size: Shade & Hue = { name: 'small' };\n  const first = Color;\n  const tone = 'module';\n</script>\n\n<script>\n  import { useColor } from './state.brm.ts';\n  import { useTone } from './tone.brm.ts';\n  const { color, label, count, unit } = useColor();\n  const { tone } = useTone();\n\n  function reset() {\n    color = first;\n  }\n</script>\n\n<button onClick=reset>{color.name} {label.text} {size.name} {count} {tone} {unit}</button>\n",
    );
    const config = {
      root,
      configFile: false as const,
      logLevel: 'silent' as const,
      plugins: [brumate()],
      resolve: {
        alias: {
          'brumate/server': fileURLToPath(new URL('../src/runtime/server.ts', import.meta.url)),
          'brumate/client': fileURLToPath(new URL('../src/runtime/client.ts', import.meta.url)),
          'brumate/signals': fileURLToPath(new URL('../src/runtime/signals.ts', import.meta.url)),
        },
      },
    };
    const server = await createServer({
      ...config,
      appType: 'custom',
      server: { middlewareMode: true, ws: false },
    });
    try {
      const module = await server.ssrLoadModule('/App.brm');
      const { html } = await render(module.default, {});
      expect(html.replace(/<!--.*?-->/g, '')).toContain('>red large small 1 dark px</button>');
    } finally {
      await server.close();
    }
    for (const output of ['server', 'client', 'render']) {
      await viteBuild({
        ...config,
        build: {
          write: false,
          ssr: output === 'server',
          rollupOptions: {
            input: `${root}App.brm?brumate-${output}`,
            external: [/^brumate/],
            preserveEntrySignatures: 'strict',
          },
        },
      });
    }
  });
});
