// @vitest-environment happy-dom
/** The `#portal` of the fallback of a streamed block, which a partial navigation brings. */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { handleRoute } from '../../../src/runtime/server.ts';
import type { RouteNode } from '../../../src/runtime/server.ts';
import { log, prepareFiles, releaseFiles, resetGlobals } from './async-pages.ts';

const compiled = prepareFiles('navigated-fallback', {
  '_layout.brm': `<script>
  import { $props } from 'brumate/signals';
  const { children } = $props<{ children?: unknown }>();
</script>

<html>
<head><title>Page</title></head>
<body>
<nav>Menu</nav>
<main>{children}</main>
</body>
</html>
`,
  'a.brm': '<p>a</p>\n',
  'b.brm': `<script>
  import { $memo } from 'brumate/signals';
  import Leaf from './Leaf.brm';

  const data = $memo(
    new Promise<string>((done) => {
      (globalThis as any).releaseBody = () => done('body');
    }),
  );
</script>

#loading (data) {
  <p class="got">{data}</p>
} #else {
  <p>wait</p>
  #portal {
    <Leaf name="far" />
  }
}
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

async function answer(path: string, given?: HeadersInit): Promise<Response> {
  // A browser, which the server streams to.
  const headers = new Headers(given);
  headers.set('user-agent', 'Mozilla/5.0 (Macintosh) Safari/605.1.15');
  return (await handleRoute(tree, new Request(`http://localhost:3000${path}`, { headers })))!;
}

describe('a streamed block that a partial navigation brings', () => {
  it('shows the portal of its fallback until the body arrives', { timeout: 30_000 }, async () => {
    resetGlobals();
    const first = new DOMParser().parseFromString(await (await answer('/a')).text(), 'text/html');
    document.body.innerHTML = first.body.innerHTML;
    for (const script of document.body.querySelectorAll('script[b-state]')) {
      Object.defineProperty(document, 'currentScript', { configurable: true, value: script });
      // oxlint-disable-next-line no-eval -- A state record of the server.
      (0, eval)(script.textContent!);
      delete (document as { currentScript?: unknown }).currentScript;
    }
    const { settings } = (window as unknown as { happyDOM: { settings: Record<string, boolean> } })
      .happyDOM;
    settings.enableJavaScriptEvaluation = true;
    onTestFinished(() => {
      settings.enableJavaScriptEvaluation = false;
    });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
      answer(new URL(url, 'http://localhost:3000').pathname, init.headers),
    );
    vi.resetModules();
    const { start } = await import('../../../src/runtime/loader.ts');
    const errors: unknown[] = [];
    const stop = start({
      onError: (error) => errors.push(error),
      load: async (id) =>
        import(
          /* @vite-ignore */ pathToFileURL(join(compiled.dir, `${compiled.ids.get(id)}.client.ts`))
            .href
        ),
    });
    onTestFinished(stop);
    const { navigate } = await import('../../../src/runtime/routes.ts');
    const done = navigate('/b');
    await vi.waitFor(() => expect(document.querySelector('i')?.textContent).toBe('far'), {
      timeout: 5000,
    });
    await vi.waitFor(() => expect(log()).toEqual(['up:far']), { timeout: 5000 });
    (globalThis as { releaseBody?: () => void }).releaseBody!();
    await done;
    await vi.waitFor(() => expect(document.querySelector('.got')?.textContent).toBe('body'), {
      timeout: 5000,
    });
    await vi.waitFor(() => expect(log()).toEqual(['up:far', 'down:far']), { timeout: 5000 });
    expect(document.querySelector('i')).toBeNull();
    expect(errors).toEqual([]);
  });
});
