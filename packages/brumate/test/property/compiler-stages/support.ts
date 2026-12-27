import { parseSync } from 'oxc-parser';
import { compile } from '../../../src/index.ts';
import { children } from '../../../src/oxc.ts';
import type { oxc } from '../../../src/oxc.ts';
import type { CompileResult } from '../../../src/compile.ts';
import { resolveModule } from './sources.ts';

/** Compiles a generated source as `Generated.brm`, with the reactive module that sources import. */
export function compileGenerated(source: string, filename = 'Generated.brm'): CompileResult {
  return compile(source, { filename, path: `/app/${filename}`, resolveModule });
}

/** Every module of a compile result, by a name that tells which one it is. */
export function modulesOf(result: CompileResult): Record<string, string> {
  const modules: Record<string, string> = {
    server: result.server,
    client: result.client,
    render: result.render,
  };
  for (const [part, code] of Object.entries(result.parts)) {
    modules[`part:${part}`] = code;
  }
  return modules;
}

/** The names that a module exports. `export *` is not followed. */
export function exportedNames(code: string): string[] {
  const { program } = parseSync('module.ts', code, { lang: 'ts' });
  const names: string[] = [];
  for (const statement of program.body) {
    if (statement.type !== 'ExportNamedDeclaration') {
      continue;
    }
    const declaration = statement.declaration;
    if (declaration?.type === 'VariableDeclaration') {
      for (const item of declaration.declarations) {
        if (item.id.type === 'Identifier') {
          names.push(item.id.name);
        }
      }
    } else if (declaration && 'id' in declaration && declaration.id) {
      names.push((declaration.id as { name: string }).name);
    }
    for (const specifier of statement.specifiers) {
      const exported = specifier.exported;
      names.push(exported.type === 'Identifier' ? exported.name : String(exported.value));
    }
  }
  return names;
}

/** The sources that a module imports from, with the names it takes from each. */
export function importsOf(code: string): Array<{ source: string; names: string[] }> {
  const { program } = parseSync('module.ts', code, { lang: 'ts' });
  const imports: Array<{ source: string; names: string[] }> = [];
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration') {
      const names: string[] = [];
      for (const specifier of statement.specifiers) {
        if (specifier.type === 'ImportSpecifier') {
          const imported = specifier.imported;
          names.push(imported.type === 'Identifier' ? imported.name : String(imported.value));
        }
      }
      imports.push({ source: statement.source.value, names });
    }
  }
  return imports;
}

/**
 * The names `$$b.<name>` that a module uses as values. A type such as `$$b.Raw` is not one: it is
 * a qualified name, not a member expression.
 */
export function helpersCalled(code: string): Set<string> {
  const { program } = parseSync('module.ts', code, { lang: 'ts' });
  const names = new Set<string>();
  const pending: oxc.Node[] = [program];
  for (const node of pending) {
    if (
      node.type === 'MemberExpression' &&
      node.object.type === 'Identifier' &&
      node.object.name === '$$b' &&
      !node.computed &&
      node.property.type === 'Identifier'
    ) {
      names.add(node.property.name);
    }
    for (const [, child] of children(node)) {
      pending.push(child);
    }
  }
  return names;
}

/** The time limit of a test that runs many cases. `FC_RUNS=2000` needs minutes. */
export const longTest = 600_000;

/** The names that a module writes with an update (`a++`) or a compound assignment (`a += 1`). */
export function compoundWrites(code: string): Set<string> {
  const { program } = parseSync('module.ts', code, { lang: 'ts' });
  const names = new Set<string>();
  const pending: oxc.Node[] = [program];
  for (const node of pending) {
    if (
      node.type === 'AssignmentExpression' &&
      node.operator !== '=' &&
      node.left.type === 'Identifier'
    ) {
      names.add(node.left.name);
    } else if (node.type === 'UpdateExpression' && node.argument.type === 'Identifier') {
      names.add(node.argument.name);
    }
    for (const [, child] of children(node)) {
      pending.push(child);
    }
  }
  return names;
}
