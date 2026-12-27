// The compiled pages that the tests of this folder render through the real path: `compile`, then
// `render` or `handleRoute`, as the server does.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compile } from '../../../src/index.ts';
import type { Component } from '../../../src/runtime/server.ts';

const root = resolve(import.meta.dirname, '../../.output/property');

/** A compiled page: its server component, its client module and the ID of its root component. */
export interface CompiledPage {
  server: { default: Component<never>; [name: string]: unknown };
  id: string;
  dir: string;
  remove: () => void;
}

function toRender(code: string): string {
  return code
    .replace(/\.brm\?brumate-render"/g, '.brm.render.ts"')
    .replace(/\.brm\?brumate-client&part=(\w+)"/g, '.brm.client.$1.ts"')
    .replace(/\.brm\?brumate-client"/g, '.brm.client.ts"');
}

/** Compiles a source and writes the modules, as the Vite plugin would serve them. */
export async function compilePage(name: string, source: string): Promise<CompiledPage> {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, `${name}-`));
  const filename = `${name}.brm`;
  const compiled = compile(source, { filename, path: join(dir, filename) });
  if (compiled.warnings.length > 0) {
    const messages = compiled.warnings.map((warning) => warning.message);
    throw new Error(`Warnings for ${filename}: ${messages.join('; ')}\n${source}`);
  }
  for (const [part, code] of Object.entries(compiled.parts)) {
    writeFileSync(join(dir, `${filename}.client.${part}.ts`), toRender(code));
  }
  writeFileSync(join(dir, `${filename}.ts`), compiled.server.replace(/\.brm'/g, ".brm.ts'"));
  writeFileSync(join(dir, `${filename}.client.ts`), toRender(compiled.client));
  writeFileSync(join(dir, `${filename}.render.ts`), toRender(compiled.render));
  const server = await import(/* @vite-ignore */ pathToFileURL(join(dir, `${filename}.ts`)).href);
  return {
    server,
    id: compiled.plan.id,
    dir,
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** The file of a client module of a compiled page, for the loader. */
export function clientFile(page: CompiledPage, name: string): string {
  return pathToFileURL(join(page.dir, `${name}.brm.client.ts`)).href;
}
