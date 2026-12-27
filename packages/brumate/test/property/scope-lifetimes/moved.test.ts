// @vitest-environment happy-dom
/**
 * The order of cleanups on a page that client navigation moved to other IDs, such as a
 * prerendered file, which starts its IDs at 0.
 */
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { handleRoute } from '../../../src/runtime/server.ts';
import type { Loader, RouteNode } from '../../../src/runtime/server.ts';
import { idle } from '../support/idle.ts';
import { log, prepareFiles, releaseFiles, resetGlobals } from './async-pages.ts';
import { destroy } from '../../../src/runtime/client/scopes.ts';
import { comments, scopes } from '../../../src/runtime/client/state.ts';
import type { Scope } from '../../../src/runtime/client/state.ts';
import { indexMarkers } from '../../../src/runtime/client/blocks.ts';
import type { Prepared } from '../block-machines/harness.ts';

/** A component that logs its name in a `$client` cleanup. */
const leaf = `<script>
  import { $client, $props } from 'brumate/signals';

  const { name } = $props<{ name: string }>();

  $client(() => {
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`up:\${name}\`);
    return () => log.push(\`down:\${name}\`);
  }, 'load');
</script>

<i class="leaf">{name}</i>
`;

/** A layout with a block after its route, which stays when the route changes. */
const layout = `<script>
  import { $props, $signal } from 'brumate/signals';
  import Leaf from './Leaf.brm';

  const { children } = $props<{ children?: unknown }>();
  let footer = $signal(true);
</script>

<a class="next" href="/next">Next</a>
<button class="footer" onClick=(() => (footer = !footer))>Footer</button>
<main>{children}</main>
#if (footer) {
  <Leaf name="footer" />
}
`;

const next = `<script>
  import { $signal } from 'brumate/signals';
  import Holder from './Holder.brm';

  let show = $signal(true);
</script>

<button class="toggle" onClick=(() => (show = !show))>Toggle</button>
<div id="t"></div>
#if (show) {
  <Holder />
}
`;

/**
 * A component that writes a portal. It is the second scope of its page, which before the move has
 * the ID that the component of the layout has in the page before.
 */
const holder = `<script>
  import Leaf from './Leaf.brm';
</script>

<Leaf name="a" />
#portal ('#t') {
  <Leaf name="p" />
}
<Leaf name="c" />
`;

let prepared: Prepared | undefined;

afterAll(() => {
  if (prepared) {
    releaseFiles(prepared);
  }
});

function serverModule(name: string): Loader {
  return () => import(/* @vite-ignore */ pathToFileURL(join(prepared!.dir, `${name}.ts`)).href);
}

function runState(script: Element): void {
  Object.defineProperty(document, 'currentScript', { configurable: true, value: script });
  try {
    // oxlint-disable-next-line no-eval -- The script is a state record from the server.
    (0, eval)(script.textContent!);
  } finally {
    delete (document as { currentScript?: unknown }).currentScript;
  }
}

describe('a page whose IDs navigation moved', () => {
  it(
    'closes a portal in the order of the markup, and keeps what the layout holds',
    { timeout: 60_000 },
    async () => {
      resetGlobals();
      prepared = prepareFiles('moved', {
        'Leaf.brm': leaf,
        '_layout.brm': layout,
        'index.brm': '<p>first</p>\n',
        'next.brm': next,
        'Holder.brm': holder,
      });
      const tree: RouteNode = {
        layout: serverModule('_layout.brm'),
        page: serverModule('index.brm'),
        static: { next: { page: serverModule('next.brm') } },
      };
      // With no `x-brumate-base`, both pages start their IDs at 0, as prerendered files do.
      async function render(path: string): Promise<string> {
        const response = await handleRoute(tree, new Request(`http://localhost${path}`));
        return response!.text();
      }
      const first = await render('/');
      const second = await render('/next');
      onTestFinished(() => {
        vi.unstubAllGlobals();
        history.replaceState({}, '', '/');
        document.body.innerHTML = '';
      });
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(second, { headers: { 'content-type': 'text/html' } })),
      );
      const parsed = new DOMParser().parseFromString(first, 'text/html');
      document.body.innerHTML = parsed.body.innerHTML;
      for (const script of document.body.querySelectorAll('script[b-state]')) {
        runState(script);
      }
      vi.resetModules();
      const { start } = await import('../../../src/runtime/loader.ts');
      const stop = start({
        load: async (id) => {
          const name = prepared!.ids.get(id)!;
          return import(
            /* @vite-ignore */ pathToFileURL(join(prepared!.dir, `${name}.client.ts`)).href
          );
        },
      });
      onTestFinished(stop);
      // The test DOM does not run the state records that navigation adds, so they run as they come.
      const records = new MutationObserver((changes) => {
        for (const change of changes) {
          for (const node of change.addedNodes) {
            if (node.nodeName === 'SCRIPT' && (node as Element).hasAttribute('b-roots')) {
              runState(node as Element);
            }
          }
        }
      });
      records.observe(document.body, { childList: true });
      onTestFinished(() => records.disconnect());
      await vi.waitFor(() => expect(log()).toEqual(['up:footer']), { timeout: 5000 });
      document.querySelector<HTMLElement>('.next')!.click();
      await vi.waitFor(() => expect(document.querySelector('.toggle')).not.toBeNull());
      await vi.waitFor(
        () => expect(log().toSorted()).toEqual(['up:a', 'up:c', 'up:footer', 'up:p']),
        {
          timeout: 5000,
        },
      );
      await idle();
      const from = log().length;
      document.querySelector<HTMLElement>('.toggle')!.click();
      await vi.waitFor(() => expect(document.querySelectorAll('.leaf')).toHaveLength(1), {
        timeout: 5000,
      });
      await idle();
      expect(log().slice(from)).toEqual(['down:a', 'down:p', 'down:c']);
    },
  );
});

describe('a scope that left', () => {
  // IDs start again after a navigation, so a marker with the ID can belong to a later scope.
  it('is not destroyed again, and leaves the portal of a later scope with its ID', () => {
    const gone: Scope = { id: 7, k: 1, s: [] };
    const later: Scope = { id: 7, k: 1, s: [] };
    scopes.set(later.id, later);
    onTestFinished(() => {
      scopes.clear();
      comments.clear();
      document.body.innerHTML = '';
    });
    document.body.innerHTML = '<!--P7--><i>kept</i><!--/P-->';
    indexMarkers(document.body);
    destroy(gone);
    expect(document.body.textContent).toBe('kept');
    expect(scopes.get(7)).toBe(later);
  });
});
