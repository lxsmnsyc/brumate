// @vitest-environment happy-dom
// A partial navigation brings a `#defer` block with a live fallback. Its list of scopes moves
// with the route, so the body destroys the fallback.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { handleRoute } from '../../../src/runtime/server.ts';
import type { RouteNode } from '../../../src/runtime/server.ts';
import { log, prepareFiles, releaseFiles, resetGlobals } from './async-pages.ts';

const compiled = prepareFiles('streamed-routes', {
  '_layout.brm': `<script>
  import { $props } from 'brumate/signals';
  const { children } = $props<{ children?: unknown }>();
</script>

<nav>Menu</nav>
<main>{children}</main>
`,
  'a.brm': '<p>a</p>\n',
  'b.brm': `<script>
  import Leaf from './Leaf.brm';
</script>

#defer ('visible') {
  <p>body</p>
} #else {
  <Leaf name="wait" />
}
<Leaf name="after" />
`,
  'Leaf.brm': `<script>
  import { $client, $props } from 'brumate/signals';
  const { name } = $props<{ name: string }>();

  $client(() => {
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`up:\${name}\`);
    return () => log.push(\`down:\${name}\`);
  }, 'load');
</script>

<i>{name}</i>
`,
});

afterAll(() => {
  releaseFiles(compiled);
  resetGlobals();
  vi.unstubAllGlobals();
});

function file(name: string): () => Promise<unknown> {
  return () => import(/* @vite-ignore */ pathToFileURL(join(compiled.dir, `${name}.ts`)).href);
}

const tree = {
  layout: file('_layout.brm'),
  static: { a: { page: file('a.brm') }, b: { page: file('b.brm') } },
} as unknown as RouteNode;

async function answer(path: string, headers?: HeadersInit): Promise<Response> {
  return (await handleRoute(tree, new Request(`http://localhost:3000${path}`, { headers })))!;
}

async function settle(): Promise<void> {
  await new Promise((done) => setTimeout(done, 30));
}

describe('a #defer block that a partial navigation brings', () => {
  for (const ids of ['the server starts at the base', 'navigation moves']) {
    it(`destroys its fallback when the body arrives, with IDs that ${ids}`, async () => {
      resetGlobals();
      delete (globalThis as { $brm?: unknown }).$brm;
      const first = new DOMParser().parseFromString(await (await answer('/a')).text(), 'text/html');
      document.body.innerHTML = first.body.innerHTML;
      for (const script of document.body.querySelectorAll('script[b-state]')) {
        Object.defineProperty(document, 'currentScript', { configurable: true, value: script });
        // oxlint-disable-next-line no-eval -- A state record of the server.
        (0, eval)(script.textContent!);
        delete (document as { currentScript?: unknown }).currentScript;
      }
      const { settings } = (
        window as unknown as { happyDOM: { settings: Record<string, boolean> } }
      ).happyDOM;
      settings.enableJavaScriptEvaluation = true;
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const headers = new Headers(init.headers);
        // A static file renders its IDs from 0, whatever the request asks for.
        if (ids === 'navigation moves' && !headers.has('x-brumate-defer')) {
          headers.delete('x-brumate-base');
        }
        return answer(new URL(url, 'http://localhost:3000').pathname, headers);
      });
      vi.resetModules();
      const { start } = await import('../../../src/runtime/loader.ts');
      const errors: unknown[] = [];
      const stop = start({
        onError: (error) => errors.push(error),
        load: async (id) =>
          import(
            /* @vite-ignore */ pathToFileURL(
              join(compiled.dir, `${compiled.ids.get(id)}.client.ts`),
            ).href
          ),
      });
      const nav = document.querySelector('nav');
      const { navigate } = await import('../../../src/runtime/routes.ts');
      await navigate('/b');
      await settle();
      // The layout stayed, and the list is in the route, after the fallback.
      expect(document.querySelector('nav')).toBe(nav);
      expect(document.querySelector('main template[b-held]')).not.toBeNull();
      expect(log().toSorted()).toEqual(['up:after', 'up:wait']);
      const { loadDeferred } = await import('../../../src/runtime/defer.ts');
      history.replaceState(null, '', '/b');
      await loadDeferred(document.querySelector('template[b-defer]')!);
      await settle();
      expect(document.querySelector('main')!.textContent).toContain('body');
      expect(log().toSorted()).toEqual(['down:wait', 'up:after', 'up:wait']);
      expect(errors).toEqual([]);
      stop();
      settings.enableJavaScriptEvaluation = false;
    });
  }
});
