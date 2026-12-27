/**
 * CMP-03, CMP-04, CMP-10 and CMP-11: the modules of one file agree. Every helper they call
 * exists, every part they import exists, and the scope kinds, anchors and handler names of the
 * server, client and render modules are the same.
 */
import { describe, expect, it } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { longTest } from './support.ts';
import * as clientRuntime from '../../../src/runtime/client.ts';
import * as serverRuntime from '../../../src/runtime/server.ts';
import { arbitrarySource } from './sources.ts';
import { compileGenerated, exportedNames, helpersCalled, importsOf, modulesOf } from './support.ts';
import type { CompileResult } from '../../../src/compile.ts';

const clientNames = new Set(Object.keys(clientRuntime));
const serverNames = new Set(Object.keys(serverRuntime));

/** The exports of every client module of a result, by the name that imports use. */
function clientExports(result: CompileResult): Map<string, Set<string>> {
  const exports = new Map<string, Set<string>>();
  exports.set('entry', new Set(exportedNames(result.client)));
  for (const [part, code] of Object.entries(result.parts)) {
    exports.set(`part=${part}`, new Set(exportedNames(code)));
  }
  return exports;
}

describe('helpers of the runtime', { timeout: longTest }, () => {
  // CMP-03: each `$$b.<name>` of a client, part or render module is an export of the client runtime.
  it('are exports of the client runtime in client, part and render modules', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const modules = modulesOf(compileGenerated(source));
      for (const [name, code] of Object.entries(modules)) {
        if (name === 'server') {
          continue;
        }
        for (const helper of helpersCalled(code)) {
          expect(clientNames.has(helper), `${name} calls $$b.${helper}`).toBe(true);
        }
        // A named import from the runtime is checked too.
        const runtimeImports = importsOf(code).filter((item) => item.source === 'brumate/client');
        for (const imported of runtimeImports.flatMap((item) => item.names)) {
          expect(clientNames.has(imported), `${name} imports ${imported}`).toBe(true);
        }
      }
    });
  });

  // CMP-03: each `$$b.<name>` of the server module is an export of the server runtime.
  it('are exports of the server runtime in the server module', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const { server } = compileGenerated(source);
      for (const helper of helpersCalled(server)) {
        expect(serverNames.has(helper), `server calls $$b.${helper}`).toBe(true);
      }
    });
  });
});

describe('parts', { timeout: longTest }, () => {
  // CMP-04: each `?brumate-client&part=` import names a part that the result holds.
  it('exist for every part import of the client, part and render modules', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const result = compileGenerated(source);
      const parts = new Set(Object.keys(result.parts));
      for (const [name, code] of Object.entries(modulesOf(result))) {
        for (const match of code.matchAll(/\?brumate-client&part=(\w+)/g)) {
          expect(parts.has(match[1]!), `${name} imports part ${match[1]}`).toBe(true);
        }
      }
    });
  });

  // CMP-04: each name that a module imports from a part is an export of that part.
  it('export each name that the render module and the parts import from them', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const result = compileGenerated(source);
      const exports = clientExports(result);
      for (const [name, code] of Object.entries(modulesOf(result))) {
        for (const item of importsOf(code)) {
          const part = /\?brumate-client&part=(\w+)$/.exec(item.source)?.[1];
          let target: string | undefined;
          if (part !== undefined) {
            target = `part=${part}`;
          } else if (item.source.endsWith('?brumate-client')) {
            target = 'entry';
          }
          if (target === undefined) {
            continue;
          }
          // The entry re-exports its parts, so a name of the entry is a name of any part.
          const names = new Set(exports.get(target) ?? []);
          if (target === 'entry') {
            for (const partNames of exports.values()) {
              for (const exported of partNames) {
                names.add(exported);
              }
            }
          }
          for (const imported of item.names) {
            expect(names.has(imported), `${name} imports ${imported} from ${target}`).toBe(true);
          }
        }
      }
    });
  });

  // CMP-10: the entry re-exports every part, except the shared part, which other modules import.
  it('are the parts that the client entry re-exports, or the shared part', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const result = compileGenerated(source);
      const reexported: string[] = [];
      for (const match of result.client.matchAll(
        /export \* from "[^"]*\?brumate-client&part=(\w+)"/g,
      )) {
        reexported.push(match[1]!);
      }
      const rest = Object.keys(result.parts).filter((part) => !reexported.includes(part));
      for (const part of rest) {
        expect(part).toBe('shared');
        const importers = Object.entries(modulesOf(result)).filter(
          ([name, code]) => name !== 'part:shared' && code.includes('part=shared"'),
        );
        expect(importers.length).toBeGreaterThan(0);
      }
      for (const part of reexported) {
        expect(result.parts[part], `part ${part}`).toBeDefined();
      }
    });
  });
});

/** The scope variables that a module declares, with the kind number of each. */
function scopeKinds(code: string, pattern: RegExp): Map<string, number> {
  const kinds = new Map<string, number>();
  for (const match of code.matchAll(pattern)) {
    kinds.set(match[1]!, Number(match[2]));
  }
  return kinds;
}

/** The anchor indexes that a module uses per scope kind. */
function anchorsByKind(
  code: string,
  kinds: Map<string, number>,
  pattern: RegExp,
): Map<number, Set<number>> {
  const anchors = new Map<number, Set<number>>();
  for (const match of code.matchAll(pattern)) {
    const kind = kinds.get(match[1]!);
    if (kind === undefined) {
      continue;
    }
    const set = anchors.get(kind) ?? new Set<number>();
    set.add(Number(match[2]));
    anchors.set(kind, set);
  }
  return anchors;
}

describe('scopes and anchors', { timeout: longTest }, () => {
  // CMP-10: every scope kind that a module creates is a scope of the plan. The server leaves out
  // the scopes of bodies that it never renders, such as the fallback of a `#loading` block, which
  // the render and client modules create.
  it('that the client modules create are scopes of the plan', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const result = compileGenerated(source);
      const ids = new Set(result.plan.graph.model.scopes.map((scope) => scope.id));
      for (const [name, code] of Object.entries(modulesOf(result))) {
        for (const match of code.matchAll(/\$\$b\.createScope\((\d+)/g)) {
          expect(ids.has(Number(match[1])), `${name} creates scope ${match[1]}`).toBe(true);
        }
      }
      // The component scope is the first kind in both.
      expect(result.server).toContain('$$ctx.scope(1,');
      expect(result.render).toContain('$$b.createScope(1,');
    });
  });

  // CMP-09 and CMP-10: each kind number of a module is the ID of one scope of the plan.
  it('are scope IDs of the plan', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const result = compileGenerated(source);
      const ids = new Set<number>();
      for (const scope of result.plan.graph.model.scopes) {
        ids.add(scope.id);
      }
      for (const kind of scopeKinds(
        result.server,
        /(\$\$s\d+) = \$\$ctx\.scope\((\d+)/g,
      ).values()) {
        expect(ids.has(kind), `server scope ${kind}`).toBe(true);
      }
      // The keys of the update table are scope kinds too.
      for (const match of result.table.matchAll(/^export const g = (.*);$/gm)) {
        const table = new Function(`return ${match[1]}`)() as Record<string, unknown>;
        for (const key of Object.keys(table)) {
          expect(ids.has(Number(key)), `table scope ${key}`).toBe(true);
        }
      }
    });
  });

  // CMP-10: for a scope kind that both create, the anchors that the render module keeps are anchors
  // that the server writes for it, and the server's are below the number of anchors that the plan counts.
  it('use the same anchor indexes in the server and the render module', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const result = compileGenerated(source);
      const serverKinds = scopeKinds(result.server, /(\$\$s\d+) = \$\$ctx\.scope\((\d+)/g);
      const renderKinds = scopeKinds(result.render, /(\$\$s\d+) = \$\$b\.createScope\((\d+)/g);
      const server = anchorsByKind(result.server, serverKinds, /(\$\$s\d+) \+ ":(\d+)/g);
      const render = anchorsByKind(result.render, renderKinds, /\$\$b\.keep\((\$\$s\d+), (\d+)/g);
      const counts = new Map<number, number>();
      for (const plan of result.plan.scopes.values()) {
        counts.set(plan.scope.id, plan.anchors);
      }
      for (const [kind, indexes] of server) {
        for (const index of indexes) {
          expect(index, `server anchor of scope ${kind}`).toBeLessThan(counts.get(kind) ?? 0);
        }
      }
      for (const [kind, indexes] of render) {
        // The server leaves out the scopes of bodies that it never renders.
        if (![...serverKinds.values()].includes(kind)) {
          continue;
        }
        const written = server.get(kind) ?? new Set<number>();
        for (const index of indexes) {
          expect(written.has(index), `render keeps anchor ${index} of scope ${kind}`).toBe(true);
        }
      }
    });
  });

  // CMP-10: each handler that markup names (`#hN`) is exported by the entry or one of its parts.
  it('name handlers that the client entry exports', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const result = compileGenerated(source);
      const exported = new Set<string>();
      for (const names of clientExports(result).values()) {
        for (const name of names) {
          exported.add(name);
        }
      }
      for (const code of [result.server, result.render]) {
        for (const match of code.matchAll(/#(h\d+)/g)) {
          expect(exported.has(match[1]!), `handler ${match[1]}`).toBe(true);
        }
      }
      // Each name of the update tables is exported too.
      for (const match of result.table.matchAll(/"([a-z]\d+)"/g)) {
        expect(exported.has(match[1]!), `table entry ${match[1]}`).toBe(true);
      }
    });
  });
});

describe('function IDs', { timeout: longTest }, () => {
  // CMP-11: the same file name gives the same component ID, and other names give other IDs.
  it('are stable for one file name and differ for different ones', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const names = ['One.brm', 'Two.brm', 'Three.brm', 'Four.brm'];
      const ids = names.map((name) => compileGenerated(source, name).plan.id);
      expect(new Set(ids).size).toBe(names.length);
      expect(compileGenerated(source, names[0]).plan.id).toBe(ids[0]);
    });
  });

  // CMP-11: the handler IDs of one component are all different.
  it('of the handlers in one component are all different', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const result = compileGenerated(source);
      const names = [...result.client.matchAll(/export \* from "[^"]*part=(\w+)"/g)].map(
        (match) => match[1],
      );
      expect(new Set(names).size).toBe(names.length);
      const references = [...result.server.matchAll(/\b[\w$]+#(\w+)/g)].map((match) => match[1]!);
      const handlers = references.filter((name) => /^h\d+$/.test(name));
      for (const handler of handlers) {
        expect(result.client).toContain(`part=${handler}"`);
      }
    });
  });
});
