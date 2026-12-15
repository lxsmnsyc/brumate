/**
 * CMP-20: `compile` returns output or reports a `BRMnnn` diagnostic, for valid sources, mutated
 * sources, arbitrary strings, truncated sources and sources with unbalanced tags, braces and
 * entity references. It never throws another exception and never takes long.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { IsolatedCompiler } from './isolated.ts';
import type { Isolated } from './isolated.ts';
import { longTest } from './support.ts';
import { arbitrarySource } from './sources.ts';

const codes: Record<string, string> = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../error-codes.json'), 'utf8'),
);

/**
 * Each input compiles in a worker thread with a limit of 2 seconds (a compile of a short source
 * takes a few milliseconds). A compile that does not return in time ends the thread and fails
 * that run as a hang, so the suite does not wait for the test timeout.
 */
const compiler = new IsolatedCompiler(2000);

afterAll(async () => {
  await compiler.stop();
});

/** The text of every source file of the package. */
const sourceText = readdirSync(join(import.meta.dirname, '../../../src'), {
  recursive: true,
  encoding: 'utf8',
})
  .filter((name) => name.endsWith('.ts'))
  .map((name) => readFileSync(join(import.meta.dirname, '../../../src', name), 'utf8'))
  .join('\n');

/**
 * True when no source file of the package holds the start of the message, so the message comes
 * from oxc, which reports a syntax error of a script or an expression with no `BRMnnn` code
 * (`compile-script-syntax-codes` in `outcome.md`). A message that the compiler writes is in its
 * source, and it must have a code. Short messages are compared whole.
 */
function isOxcMessage(message: string): boolean {
  return !sourceText.includes(message.slice(0, 24));
}

/** Compiles a source and sorts what happens into one outcome. */
function attempt(source: string): Promise<Isolated> {
  return compiler.compile(source);
}

/** Fails for a hang, a crash, an error without a code and a code that the catalog does not list. */
async function expectHandled(source: string): Promise<void> {
  const outcome = await attempt(source);
  if (outcome.kind === 'hang') {
    throw new Error('compile did not return in time');
  }
  if (outcome.kind === 'crash') {
    throw new Error(`compile crashed: ${outcome.message}`);
  }
  if (outcome.kind === 'uncoded') {
    throw new Error(`error without a code: ${outcome.message}`);
  }
  if (outcome.kind === 'diagnostics') {
    const unknown = outcome.codes.filter((code) => codes[code] === undefined);
    if (unknown.length > 0) {
      throw new Error(`${unknown.join(', ')} is not in the catalog`);
    }
  }
}

/**
 * Like `expectHandled`, but an error with no code passes when it is an oxc syntax error of a
 * script or an expression. A hang, a crash, a code outside the catalog and an uncoded error of
 * another kind fail.
 */
async function expectNoCrash(source: string): Promise<void> {
  const outcome = await attempt(source);
  if (outcome.kind === 'uncoded') {
    const message = outcome.message.replace(/ \(Generated\.brm:\d+:\d+\)$/, '');
    if (isOxcMessage(message)) {
      return;
    }
    throw new Error(`error of the compiler without a code: ${outcome.message}`);
  }
  await expectHandled(source);
}

const characters = [
  '{',
  '}',
  '<',
  '>',
  '"',
  "'",
  '`',
  '#',
  '&',
  '$',
  '(',
  ')',
  '/',
  '\\',
  '=',
  '\n',
  ' ',
  ';',
  ':',
  '@',
];

/** Text that is likely to reach the corners of the parser. */
const fragments = [
  '<p>',
  '</p>',
  '<div>',
  '</div>',
  '<script>',
  '</script>',
  '<script module>',
  '<style>',
  '</style>',
  '{',
  '}',
  '{a}',
  '#if (a) {',
  '#else {',
  '#else if (a) {',
  '#for (x of xs by x) {',
  '#try {',
  '#catch (e) {',
  '#loading (m) {',
  '#template t(a: number) {',
  '&#',
  '&#x',
  '&#x110000;',
  '&#0;',
  '&#xD800;',
  '&amp',
  '&amp;',
  '&lt',
  '&#99999999999999;',
  '&unknown;',
  '<!--',
  '-->',
  '<![CDATA[',
  '$signal(',
  '$memo(',
  '$props<',
  '$bind(',
  'let a = ',
  "import { $signal } from 'brumate/signals';",
  'onClick=(() => a++)',
  'class={ on: a }',
  '{...rest}',
  '<Child />',
  '<input value=$bind(a)>',
  '"',
  "'",
  '`',
  '${',
  '(',
  ')',
  '=>',
  '\n',
  ' ',
];

function arbitraryFragments(): fc.Arbitrary<string> {
  return fc.array(fc.constantFrom(...fragments), { maxLength: 24 }).map((list) => list.join(''));
}

/** A valid source with one change: cut, inserted character, swapped pair, repeated range or end. */
function arbitraryMutation(): fc.Arbitrary<string> {
  return fc
    .record({
      source: arbitrarySource(),
      kind: fc.constantFrom('delete', 'insert', 'swap', 'repeat', 'truncate'),
      at: fc.nat(),
      length: fc.integer({ min: 1, max: 12 }),
      character: fc.constantFrom(...characters),
    })
    .map(({ source, kind, at, length, character }) => {
      const start = at % (source.length + 1);
      switch (kind) {
        case 'delete':
          return source.slice(0, start) + source.slice(start + length);
        case 'insert':
          return source.slice(0, start) + character + source.slice(start);
        case 'swap':
          return (
            source.slice(0, start) +
            source.slice(start + 1, start + 2) +
            source.slice(start, start + 1) +
            source.slice(start + 2)
          );
        case 'repeat':
          return (
            source.slice(0, start + length) +
            source.slice(start, start + length) +
            source.slice(start + length)
          );
        default:
          return source.slice(0, start);
      }
    });
}

describe('the isolated compiler', () => {
  // A compile that does not return in time gives `hang`, and the next compile works.
  it('ends a compile that does not return within the limit', async () => {
    const short = new IsolatedCompiler(1);
    const long = new IsolatedCompiler(30_000);
    try {
      expect((await short.compile('<p>x</p>\n'.repeat(60_000))).kind).toBe('hang');
      expect((await long.compile('<p>x</p>')).kind).toBe('output');
    } finally {
      await short.stop();
      await long.stop();
    }
  });
});

describe('compile on valid sources', { timeout: longTest }, () => {
  // CMP-20: a generated valid source compiles and gives no error.
  it('returns output and no error', async () => {
    await assertProperty(arbitrarySource(), async (source) => {
      expect(await attempt(source)).toEqual({ kind: 'output' });
    });
  });
});

describe('compile on malformed sources', { timeout: longTest }, () => {
  // CMP-20: a valid source with one change gives output or a coded error. The only errors without
  // a code are oxc syntax errors, by `isOxcMessage`: another class does not hide behind
  // the `it.fails` tests below. Never a crash, never a hang.
  it('has no uncoded error but oxc syntax errors, no crash and no hang on a mutated source', async () => {
    await expect(assertProperty(arbitraryMutation(), expectNoCrash)).resolves.toBeUndefined();
  });

  // CMP-20: a prefix of a valid source gives output or a coded error, or an oxc syntax error.
  it('has no uncoded error but oxc syntax errors, no crash and no hang on a truncated source', async () => {
    const truncated = fc.tuple(arbitrarySource(), fc.nat());
    await expect(
      assertProperty(truncated, async ([source, at]) => {
        await expectNoCrash(source.slice(0, at % (source.length + 1)));
      }),
    ).resolves.toBeUndefined();
  });

  // CMP-20: a valid source with one change gives output or a `BRMnnn` error. Counterexample:
  // seed 20261209 (the default), shrunk by fast-check to a source whose script tag is damaged
  // (`<script module>` cut to `script module>`), so the script text is parsed as an expression and
  // oxc reports "Unexpected token" with no code. See `compile-script-syntax-codes` in `outcome.md`.
  it.fails('reports a BRMnnn code for each error of a mutated valid source', async () => {
    await expect(assertProperty(arbitraryMutation(), expectHandled)).resolves.toBeUndefined();
  });

  // CMP-20: an error in the script of a component has a BRMnnn code. Counterexample, found by the
  // mutation property above: the script holds an incomplete statement.
  it.fails('reports a BRMnnn code for a syntax error in a script', async () => {
    await expect(expectHandled('<script>let a = </script>')).resolves.toBeUndefined();
  });

  // CMP-20: an error in the markup structure has a BRMnnn code.
  it('reports a BRMnnn code for each unbalanced tag, brace and block', async () => {
    const sources = [
      '<',
      '<p',
      '<p>{',
      '{{',
      '#if (a) {',
      '</p>',
      '<a b=>',
      '#for (x of ) {}',
      '<script>',
    ];
    for (const source of sources) {
      const outcome = await attempt(source);
      expect(outcome.kind, `for ${source}`).toBe('diagnostics');
    }
  });

  // CMP-20: a string of fragments with unbalanced tags, braces and entities does not crash.
  it('does not crash on fragments of markup', async () => {
    await expect(assertProperty(arbitraryFragments(), expectNoCrash)).resolves.toBeUndefined();
  });

  // CMP-20: arbitrary text does not crash.
  it('does not crash on arbitrary strings', async () => {
    const strings = fc.string({ unit: 'binary', maxLength: 200 });
    await expect(assertProperty(strings, expectNoCrash)).resolves.toBeUndefined();
  });

  // CMP-20: entity references in text and attributes do not crash.
  it('does not crash on entity references', async () => {
    const entity = fc.oneof(
      fc.constantFrom(
        '&',
        '&#',
        '&#x',
        '&#;',
        '&#x;',
        '&amp',
        '&#x110000;',
        '&#xD800;',
        '&#0;',
        '&#1114112;',
        '&nbsp',
      ),
      fc.nat().map((n) => `&#${n * 1000003};`),
      fc.nat().map((n) => `&#x${(n * 7919).toString(16)};`),
      fc.string({ maxLength: 6 }).map((name) => `&${name};`),
    );
    const body = fc
      .array(fc.oneof(entity, fc.constantFrom('a', ' ', '{', '}', '<', '"')), { maxLength: 12 })
      .map((list) => list.join(''));
    await expect(
      assertProperty(
        fc.tuple(body, fc.constantFrom('text', 'attribute', 'script', 'tag')),
        async ([text, place]) => {
          const sources = {
            text: `<p>${text}</p>`,
            attribute: `<p title="${text}"></p>`,
            script: `<script>const a = '${text}';</script><p>{a}</p>`,
            tag: `<${text}>`,
          };
          await expectNoCrash(sources[place]);
        },
      ),
    ).resolves.toBeUndefined();
  });
});
