import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { vi } from 'vitest';
import { compile } from '../../../src/index.ts';
import { render } from '../../../src/runtime/server.ts';
import type { CompileResult } from '../../../src/compile.ts';
import { waitForLastCore, watchCore } from './idle.ts';

const root = resolve(import.meta.dirname, '../../.output/property');

export interface Page {
  /** The result of the compile, with its diagnostics. */
  compiled: CompileResult;
  /** The HTML that the server renders, before the state records. */
  html: string;
  /** The state records of the page. */
  state: string;
  /** Stops the loader and empties the document. */
  stop: () => void;
}

/** Compiles a source. It throws on an error and on a warning. */
export function compileSource(source: string, filename = 'Generated.brm'): CompileResult {
  const compiled = compile(source, { filename, path: join(root, filename) });
  if (compiled.warnings.length > 0) {
    const messages = compiled.warnings.map((warning) => warning.message);
    throw new Error(`Warnings for ${filename}: ${messages.join('; ')}\n${source}`);
  }
  return compiled;
}

/** Runs a state record, as a browser does while it parses the page. */
function runState(script: Element): void {
  Object.defineProperty(document, 'currentScript', { configurable: true, value: script });
  try {
    // oxlint-disable-next-line no-eval -- The script is a state record from the server.
    (0, eval)(script.textContent!);
  } finally {
    delete (document as { currentScript?: unknown }).currentScript;
  }
}

function toRender(code: string): string {
  return code
    .replace(/\.brm\?brumate-render"/g, '.brm.render.ts"')
    .replace(/\.brm\?brumate-client&part=(\w+)"/g, '.brm.client.$1.ts"')
    .replace(/\.brm\?brumate-client"/g, '.brm.client.ts"');
}

/**
 * Compiles a `.brm` source, renders it on the server, puts the HTML in the
 * document and resumes it with the loader. Call it in a test file that runs
 * in happy-dom (`// @vitest-environment happy-dom`). Call `stop` when done.
 */
export async function loadPage(source: string, props: Record<string, unknown> = {}): Promise<Page> {
  // The core of the page before can still be on the way, such as when no event reached it.
  await waitForLastCore();
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, 'page-'));
  const filename = 'Generated.brm';
  const compiled = compileSource(source, filename);
  const file = (name: string): string => pathToFileURL(join(dir, name)).href;

  // Write the modules where the Vite plugin would serve them.
  for (const [part, code] of Object.entries(compiled.parts)) {
    writeFileSync(join(dir, `${filename}.client.${part}.ts`), toRender(code));
  }
  writeFileSync(join(dir, `${filename}.ts`), compiled.server.replace(/\.brm'/g, ".brm.ts'"));
  writeFileSync(join(dir, `${filename}.client.ts`), toRender(compiled.client));
  writeFileSync(join(dir, `${filename}.render.ts`), toRender(compiled.render));

  // Render on the server, then put the page in the document.
  const server = await import(/* @vite-ignore */ file(`${filename}.ts`));
  const { html, state } = await render(server.default, props);
  document.body.innerHTML = html + state;
  for (const script of document.body.querySelectorAll('script[b-state]')) {
    runState(script);
  }

  // Resume with the loader, which reads the state and loads the client module.
  vi.resetModules();
  const { start } = await import('../../../src/runtime/loader.ts');
  const stopLoader = start({
    load: async (id) => {
      if (id !== compiled.plan.id) {
        throw new Error(`Unknown module ${id}`);
      }
      return import(/* @vite-ignore */ file(`${filename}.client.ts`));
    },
  });
  await watchCore();
  return {
    compiled,
    html,
    state,
    stop() {
      stopLoader();
      document.body.innerHTML = '';
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
