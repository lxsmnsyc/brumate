import { vi } from 'vitest';
import { crossSerialize } from 'seroval/write';
import { packState, stateScript, streamState } from '../../../src/runtime/server.ts';
import type { ItemSource, StateMap } from '../../../src/runtime/server.ts';
import { serialOptions, syncPlugins } from '../../../src/runtime/serial.ts';
import type { PageState, ScopeId } from '../../../src/runtime/shared.ts';
import type { Scope } from '../../../src/runtime/client/state.ts';

// Drives the state records of a state that the test makes up, without a compiled page: the server
// writes the records with `streamState` and `stateScript`, the document holds them, and the core
// reads them. A real render sets `next`, `root`, `route`, `nonce`, `params` and `build` on the
// records, which this driver does not, so the values of a page go through `page-state.test.ts`
// and `html.test.ts`, which compile a page and render it. The driver stays for what a compiled page
// cannot make: a forest of scopes of any shape and order (`state-scopes.test.ts`), the shape of
// items that are left out because their list is in the state (`writeStateWithSources`), and a
// promise that a test settles with a generated graph (`state-values.test.ts`).

/** Runs a state record, as a browser does while it parses the page. */
export function runScript(script: Element): void {
  Object.defineProperty(document, 'currentScript', { configurable: true, value: script });
  try {
    // oxlint-disable-next-line no-eval -- The script is a state record from the server.
    (0, eval)(script.textContent!);
  } finally {
    delete (document as { currentScript?: unknown }).currentScript;
  }
}

/** What the server writes for a state: one script per record, the first one with the scopes. */
export async function writeState(state: PageState | StateMap): Promise<string[]> {
  const codes: string[] = [];
  await streamState(state, (code) => {
    codes.push(code);
  });
  const scripts: string[] = [];
  for (const [index, code] of codes.entries()) {
    scripts.push(stateScript(code, index === 0, { define: index === 0 }));
  }
  return scripts;
}

/**
 * The record of a state whose list items are left out, because their list is in the state
 * (`sources`). `streamState` takes no sources, so this writes the one record as the render does
 * when the state holds no promise.
 */
export function writeStateWithSources(
  state: PageState | StateMap,
  sources: Map<ScopeId, ItemSource>,
): string[] {
  const code = crossSerialize(packState(state, sources), {
    plugins: syncPlugins,
    ...serialOptions(),
    refs: new Map(),
    assignSharedRefsOnly: true,
  });
  return [stateScript(code, true, { define: true })];
}

/** The core after it read a page. */
export interface Resumed {
  scopes: Map<ScopeId, Scope>;
  /** Stops the core and empties the document. */
  stop: () => void;
}

/**
 * Puts the scripts in the document, runs them, and starts the core, as the loader does for a
 * page. The core is new each time, so no scope of an earlier page is left.
 */
export async function resumeScripts(scripts: string[], html = ''): Promise<Resumed> {
  delete (globalThis as { $brm?: unknown }).$brm;
  document.body.innerHTML = html + scripts.join('');
  for (const script of document.body.querySelectorAll('script[b-state]')) {
    runScript(script);
  }
  vi.resetModules();
  const { init, dispose } = await import('../../../src/runtime/client/resume.ts');
  const { scopes } = await import('../../../src/runtime/client/state.ts');
  init({
    load: () => undefined,
    listen: () => {},
    onError: (error) => {
      throw error;
    },
  });
  return {
    scopes,
    stop() {
      dispose();
      document.body.innerHTML = '';
    },
  };
}
