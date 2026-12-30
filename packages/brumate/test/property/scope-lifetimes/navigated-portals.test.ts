// @vitest-environment happy-dom
/** The `#portal`s of a page that client navigation shows, when a layout stays. */
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { handleRoute } from '../../../src/runtime/server.ts';
import type { Loader, RouteNode } from '../../../src/runtime/server.ts';
import { idle } from '../support/idle.ts';
import { log, prepareFiles, releaseFiles, resetGlobals } from './async-pages.ts';
import type { Prepared } from '../block-machines/harness.ts';

/** A component that logs its name in a `$client` callback and its cleanup. */
const leaf = `<script>
  import { $client, $props } from 'brumate/signals';

  const { name } = $props<{ name: string }>();

  $client(() => {
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`up:\${name}\`);
    return () => log.push(\`down:\${name}\`);
  }, 'load');
</script>

<i>{name}</i>
`;

/** A layout with portals of its own, which stays when the route changes. */
const layout = `<script>
  import { $props } from 'brumate/signals';
  import Leaf from './Leaf.brm';

  const { children } = $props<{ children?: unknown }>();
</script>

<html>
<head><title>Page</title></head>
<body>
<a class="next" href="/next">Next</a>
<a class="back" href="/">Back</a>
<main>{children}</main>
<div id="slot"></div>
#portal {
  <Leaf name="layout" />
}
#portal {
  <b>plain layout</b>
  #portal {
    <b>nested layout</b>
  }
}
</body>
</html>
`;

const next = `<script>
  import Leaf from './Leaf.brm';
</script>

<p>next</p>
#portal ("#slot") {
  <Leaf name="targeted" />
}
#portal {
  <Leaf name="route" />
}
#portal {
  <b>plain route</b>
  #portal {
    <b>nested route</b>
  }
}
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

/** The texts of the portals in the page, in no order. */
function portals(): string[] {
  const texts: string[] = [];
  for (const element of document.querySelectorAll('i, b')) {
    texts.push(element.textContent!);
  }
  return texts.toSorted();
}

/** How many comments of the body have the data. */
function comments(data: string): number {
  let count = 0;
  for (const node of document.body.childNodes) {
    if (node.nodeType === 8 && (node as Comment).data === data) {
      count++;
    }
  }
  return count;
}

describe('a page that client navigation shows', () => {
  // A prerendered file starts its IDs at 0, so navigation moves them.
  it.each([
    ['the server starts above the page', true],
    ['both pages start at 0', false],
  ])(
    'adds the portals of the route, and removes them with it, when %s',
    { timeout: 60_000 },
    async (_case, based) => {
      resetGlobals();
      prepared ??= prepareFiles('navigated', {
        'Leaf.brm': leaf,
        '_layout.brm': layout,
        'index.brm': '<p>first</p>\n',
        'next.brm': next,
      });
      const tree: RouteNode = {
        layout: serverModule('_layout.brm'),
        page: serverModule('index.brm'),
        static: { next: { page: serverModule('next.brm') } },
      };
      // A comment of the page that starts as the marker of a portal does, before the portals.
      async function render(url: string, init?: RequestInit): Promise<Response> {
        const request = new Request(new URL(url, 'http://localhost'), based ? init : undefined);
        const response = (await handleRoute(tree, request))!;
        const text = await response.text();
        return new Response(text.replace('</main>', '</main><!--Please-->'), {
          headers: response.headers,
        });
      }
      const first = await (await render('/')).text();
      onTestFinished(() => {
        vi.unstubAllGlobals();
        history.replaceState({}, '', '/');
        document.body.innerHTML = '';
      });
      vi.stubGlobal(
        'fetch',
        vi.fn((url: URL | string, init?: RequestInit) => render(String(url), init)),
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
      const stays = ['layout', 'nested layout', 'plain layout'];
      await vi.waitFor(() => expect(log()).toEqual(['up:layout']), { timeout: 5000 });

      // Twice, so the second visit also starts from a page that navigation changed.
      for (let visit = 0; visit < 2; visit++) {
        document.querySelector<HTMLElement>('.next')!.click();
        // oxlint-disable-next-line no-await-in-loop -- Each visit follows the one before.
        await vi.waitFor(
          () =>
            expect(portals()).toEqual(
              [...stays, 'nested route', 'plain route', 'route', 'targeted'].toSorted(),
            ),
          {
            timeout: 5000,
          },
        );
        // The comment of the new page does not arrive with its portals.
        expect(comments('Please')).toBe(1);
        // oxlint-disable-next-line no-await-in-loop -- Waits for the page.
        await vi.waitFor(
          () => expect(log()).toEqual(expect.arrayContaining(['up:route', 'up:targeted'])),
          { timeout: 5000 },
        );
        document.querySelector<HTMLElement>('.back')!.click();
        // oxlint-disable-next-line no-await-in-loop -- Waits for the page.
        await vi.waitFor(() => expect(portals()).toEqual(stays), { timeout: 5000 });
        // oxlint-disable-next-line no-await-in-loop -- Waits for the page.
        await idle();
        expect(log().slice(-2).toSorted()).toEqual(['down:route', 'down:targeted']);
      }
    },
  );
});
