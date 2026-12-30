// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { navigate, prefetch } from '../src/runtime/navigate.ts';
import type { NavigationReport } from '../src/runtime/navigate.ts';

/** A response that sends its body in the given pieces, one at a time. */
function respond(
  pieces: string[],
  init: ResponseInit = {},
): { response: Response; next: () => void } {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
  });
  const encoder = new TextEncoder();
  let index = 0;
  const next = (): void => {
    if (index < pieces.length) {
      controller.enqueue(encoder.encode(pieces[index++]));
    } else {
      controller.close();
    }
  };
  const response = new Response(body, {
    headers: { 'content-type': 'text/html; charset=utf-8' },
    ...init,
  });
  return { response, next };
}

/** A page with a layout scope, one route in its children slot, and its state. */
function page(layout: number, route: string, next: number): string {
  return (
    `<nav b-b="${layout}:0">Menu</nav>` +
    `<main><!--R${layout}:children:${layout + 1}:${encodeURIComponent(route)}--><p>${route}</p><!--/R--></main>` +
    pageState(next, layout)
  );
}

/** A `<main>` with one route in the children slot of a layout. */
function region(layout: number, route: string, content: string): string {
  return `<main><!--R${layout}:children:${layout + 1}:${encodeURIComponent(route)}-->${content}<!--/R--></main>`;
}

/** The first state record of a page with a root route. `base` is where its IDs start. */
function pageState(next: number, base = 0, nonce = ''): string {
  const root = base > 0 ? ` b-root="${base}"` : '';
  const attribute = nonce ? ` nonce="${nonce}"` : '';
  return `<script${attribute} b-state b-scopes b-next="${next}" b-route="root"${root}>$bR(($R,$b)=>({}))</script>`;
}

/** Navigates to a page whose body is its URL. */
async function visit(url: string, push: boolean, transition: boolean): Promise<void> {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(`<!doctype html><html><body><p>${url}</p></body></html>`, {
          headers: { 'content-type': 'text/html' },
        }),
    ),
  );
  await navigate({ url, push, transition, leave: async () => {}, enter: () => {} });
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A page with a head and a body. */
function html(body: string, head = '<title>Page</title>'): Response {
  return new Response(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`, {
    headers: { 'content-type': 'text/html' },
  });
}

describe('accessible navigation', () => {
  it('announces the page, and moves the focus to its heading, or to its main', async () => {
    document.body.innerHTML = '<a href="/a">A</a>';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => html('<main><h2>Sub</h2><h1>Issues</h1></main>')),
    );
    await navigate({
      url: '/issues',
      push: true,
      focus: true,
      leave: async () => {},
      enter: () => {},
    });
    expect(document.querySelector('[b-announcer]')?.textContent).toBe('Page');
    expect(document.querySelector('[b-announcer]')?.getAttribute('aria-live')).toBe('assertive');
    const heading = document.querySelector('h1')!;
    expect(document.activeElement).toBe(heading);
    expect(heading.getAttribute('tabindex')).toBe('-1');
    heading.blur();
    expect(heading.hasAttribute('tabindex')).toBe(false);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        html(
          '<main><p>No heading</p></main>',
          '<title>Same</title><meta name="brumate-announce" content="Search results">',
        ),
      ),
    );
    await navigate({
      url: '/search',
      push: true,
      focus: true,
      leave: async () => {},
      enter: () => {},
    });
    expect(document.querySelector('[b-announcer]')?.textContent).toBe('Search results');
    expect(document.activeElement).toBe(document.querySelector('main'));
    history.replaceState({}, '', '/');
  });

  it('keeps the focus and announces nothing when only the query string changes', async () => {
    history.replaceState({}, '', '/search');
    document.body.innerHTML = '<input class="query">';
    const input = document.querySelector<HTMLInputElement>('.query')!;
    input.focus();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => html('<input class="query"><h1>Results</h1>')),
    );
    await navigate({
      url: '/search?q=a',
      push: false,
      focus: true,
      leave: async () => {},
      enter: () => {},
    });
    expect(document.querySelector('[b-announcer]')).toBeNull();
    expect(document.activeElement?.tagName).not.toBe('H1');
    history.replaceState({}, '', '/');
  });

  it('keeps the scroll position when asked', async () => {
    document.body.innerHTML = '<p>Long</p>';
    const scrollTo = vi.fn<(x: number, y: number) => void>();
    vi.stubGlobal('scrollTo', scrollTo);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => html('<p>Next</p>')),
    );
    await navigate({
      url: '/next',
      push: true,
      scroll: false,
      leave: async () => {},
      enter: () => {},
    });
    expect(scrollTo).toHaveBeenCalledWith(0, window.scrollY);
    history.replaceState({}, '', '/');
  });
});

describe('navigate', () => {
  it('keeps the stylesheets that the loader added for bundles', async () => {
    // The DOM environment would fetch the stylesheets.
    const { settings } = (window as unknown as { happyDOM: { settings: Record<string, boolean> } })
      .happyDOM;
    settings.disableCSSFileLoading = true;
    settings.handleDisabledFileLoadingAsSuccess = true;
    document.head.innerHTML =
      '<link rel="stylesheet" href="/old.css"><link rel="stylesheet" href="/bundle.css" b-bundle="">';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => html('<p>next</p>')),
    );
    await navigate({ url: '/styled', push: true, leave: async () => {}, enter: () => {} });
    expect(document.head.querySelector('link[href="/old.css"]')).toBeNull();
    expect(document.head.querySelector('link[href="/bundle.css"]')).not.toBeNull();
    document.head.innerHTML = '';
    history.replaceState({}, '', '/');
  });

  it('swaps in the first render, then streams later markup into the body', async () => {
    document.head.innerHTML = '<title>Old</title><style b-style="Old">a{}</style>';
    document.body.innerHTML = '<p>old page</p>';
    const { response, next } = respond([
      '<!doctype html><html lang="en"><head><title>New</title><style b-style="New">b{}</style>',
      '</head><body><p class="fallback">Loading</p></body></ht',
      'ml><template b-l="0"><p class="later">Ready</p></templ',
      'ate><script>window.swapped = (window.swapped ?? 0) + 1</script>',
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );
    const calls: string[] = [];
    const done = navigate({
      url: '/next',
      push: true,
      leave: async () => {
        calls.push(`leave:${document.body.textContent}`);
      },
      enter: () => {
        calls.push(`enter:${document.body.textContent}`);
      },
    });
    next();
    await tick();
    next();
    await tick();
    // Nothing changes before the whole first render has arrived, up to </html>.
    expect(document.body.textContent).toBe('old page');
    next();
    await tick();
    expect(calls).toEqual(['leave:old page', 'enter:Loading']);
    expect(document.title).toBe('New');
    expect(document.documentElement.getAttribute('lang')).toBe('en');
    expect(document.head.innerHTML).toBe('<title>New</title><style b-style="New">b{}</style>');
    expect(location.pathname).toBe('/next');
    // Later markup arrives in pieces, and a node moves in once it is complete.
    expect(document.body.querySelector('template')).toBeNull();
    next();
    await tick();
    expect(document.body.querySelector('template[b-l="0"]')).not.toBeNull();
    next();
    await done;
    // Inline scripts are made again, so the browser runs them. The DOM environment of the tests does not run them.
    const script = document.body.querySelector('script');
    expect(script?.textContent).toBe('window.swapped = (window.swapped ?? 0) + 1');
    expect(script?.ownerDocument).toBe(document);
  });

  it('fires brumate:error for a #loading boundary whose body never arrives', async () => {
    document.head.innerHTML = '';
    document.body.innerHTML = '<p>old page</p>';
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const errors: unknown[] = [];
    const listen = (event: Event): void => {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    };
    window.addEventListener('brumate:error', listen);
    // A boundary that loses its body, and a #defer block, which waits for its trigger.
    const { response, next } = respond([
      '<!doctype html><html><head></head><body><!--l0--><p>Loading</p><!--/l-->' +
        '<template b-b="0:0" b-defer="visible:1:0"></template><!--l1--><p>Later</p><!--/l--></body></html>',
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );
    const done = navigate({ url: '/next', push: true, leave: async () => {}, enter: () => {} });
    next();
    await tick();
    // The stream ends before the body arrives.
    next();
    await done;
    window.removeEventListener('brumate:error', listen);
    log.mockRestore();
    expect(errors.map(String)).toEqual([
      'Error: The page stopped loading before this part arrived',
    ]);
    // The fallback stays.
    expect(document.body.textContent).toContain('Loading');
  });

  it('reports a body that failed once, and not again when the stream ends', async () => {
    document.head.innerHTML = '';
    document.body.innerHTML = '<p>old page</p>';
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const errors: unknown[] = [];
    const listen = (event: Event): void => {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    };
    window.addEventListener('brumate:error', listen);
    const { response, next } = respond([
      '<!doctype html><html><head></head><body><!--l0--><p>Loading</p><!--/l--></body></html>',
      '<script b-state b-fail="0">$bR(($R,$b)=>($R[0]=new Error("Nope")))</script>',
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );
    const done = navigate({ url: '/next', push: true, leave: async () => {}, enter: () => {} });
    next();
    await tick();
    next();
    next();
    await done;
    window.removeEventListener('brumate:error', listen);
    log.mockRestore();
    // The record fires the event in the core, which does not run in this test.
    expect(errors).toEqual([]);
  });

  it('fires brumate:error for the missing bodies when the connection fails', async () => {
    document.head.innerHTML = '';
    document.body.innerHTML = '<p>old page</p>';
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const errors: unknown[] = [];
    const listen = (event: Event): void => {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    };
    window.addEventListener('brumate:error', listen);
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(value) {
        controller = value;
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
      ),
    );
    const done = navigate({ url: '/next', push: true, leave: async () => {}, enter: () => {} });
    const settled = done.catch((error: unknown) => error);
    controller.enqueue(
      new TextEncoder().encode(
        '<!doctype html><html><head></head><body><!--l0--><p>Loading</p><!--/l--></body></html>',
      ),
    );
    await tick();
    controller.error(new Error('network down'));
    expect(String(await settled)).toBe('Error: network down');
    window.removeEventListener('brumate:error', listen);
    log.mockRestore();
    expect(errors.map(String)).toEqual([
      'Error: The page stopped loading before this part arrived',
    ]);
  });

  it('gives the swap scripts of a later page the nonce of the loaded page', async () => {
    vi.resetModules();
    const fresh = await import('../src/runtime/navigate.ts');
    document.head.innerHTML = '<script nonce="loaded-nonce">/* the loaded page */</script>';
    document.body.innerHTML = '<p>old page</p>';
    const { response, next } = respond([
      '<!doctype html><html><head></head><body><p>Loading</p></body></html>',
      '<template b-l="0"><p>Ready</p></template><script nonce="new-nonce">swap(0)</script>',
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );
    const done = fresh.navigate({
      url: '/next',
      push: true,
      leave: async () => {},
      enter: () => {},
    });
    next();
    await tick();
    next();
    next();
    await done;
    const script = document.body.querySelector('script')!;
    expect(script.textContent).toBe('swap(0)');
    // The policy of the loaded page allows its own nonce only.
    expect(script.nonce).toBe('loaded-nonce');
  });

  it('runs the state records of a later page with the nonce of the loaded page', async () => {
    vi.resetModules();
    const fresh = await import('../src/runtime/navigate.ts');
    document.head.innerHTML = '<script nonce="loaded-nonce">/* the loaded page */</script>';
    document.body.innerHTML = '<p>old page</p>';
    const { response, next } = respond([
      `<!doctype html><html><head></head><body><p>New</p>${pageState(3, 0, 'new-nonce')}</body></html>`,
      '<script nonce="new-nonce" b-state>$bR(($R,$b)=>(1))</script>',
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );
    const done = fresh.navigate({
      url: '/next',
      push: true,
      leave: async () => {},
      enter: () => {},
    });
    next();
    await tick();
    next();
    next();
    await done;
    // Both records are scripts that this document made, so the browser runs them, in order.
    const scripts = [...document.body.querySelectorAll<HTMLScriptElement>('script[b-state]')];
    expect(scripts.map((script) => script.nonce)).toEqual(['loaded-nonce', 'loaded-nonce']);
    expect(scripts[0]!.getAttribute('b-next')).toBe('3');
    expect(scripts[1]!.textContent).toBe('$bR(($R,$b)=>(1))');
  });

  it('shows the error of a form post as text', async () => {
    const response = new Response('Enter a <name>', {
      status: 422,
      headers: { 'content-type': 'text/plain' },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response),
    );
    await navigate({
      url: '/_brumate/x',
      init: { method: 'POST', body: new FormData() },
      push: true,
      leave: async () => {},
      enter: () => {},
    });
    expect(document.body.innerHTML).toBe('<pre>Enter a &lt;name&gt;</pre>');
  });

  it('keeps the layouts that stay, and replaces only the routes that change', async () => {
    document.head.innerHTML = '<title>A</title>';
    document.body.innerHTML = page(0, '/a', 2);
    const nav = document.querySelector('nav');
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => {
      const { response, next } = respond([
        `<!doctype html><html><head><title>B</title></head><body>${page(2, '/b', 4)}</body></html>`,
      ]);
      next();
      next();
      return response;
    });
    vi.stubGlobal('fetch', fetch);
    // The devtools learn what the navigation kept and replaced.
    const navigated = vi.fn<(report: NavigationReport) => void>();
    vi.stubGlobal(Symbol.for('brumate.devtools') as never, { navigated });
    let partial: boolean | undefined;
    await navigate({
      url: '/b',
      push: true,
      leave: async (value) => {
        partial = value;
      },
      enter: () => {},
    });
    // The server starts the new page above the IDs of this one.
    expect(new Headers(fetch.mock.calls[0]![1].headers).get('x-brumate-base')).toBe('2');
    expect(partial).toBe(true);
    expect(navigated.mock.calls[0]![0]).toMatchObject({
      url: '/b',
      kind: 'push',
      full: false,
      replaced: [{ slot: 'children', from: '/a', to: '/b' }],
    });
    // The root layout stayed. It is outside every slot.
    expect(navigated.mock.calls[0]![0].kept).toEqual(['root']);
    expect(document.querySelector('nav')).toBe(nav);
    // The comment of the slot names the layout scope that stayed, for the next navigation.
    expect(document.querySelector('main')!.innerHTML).toBe(
      `<!--R0:children:3:${encodeURIComponent('/b')}--><p>/b</p><!--/R-->`,
    );
    // The core drops the old route, adds the new one, and reads the new layout scope as the old one.
    const state = document.querySelectorAll('script[b-state]')[1]!;
    expect(state.getAttribute('b-drop')).toBe('1');
    expect(state.getAttribute('b-roots')).toBe('3');
    expect(state.getAttribute('b-alias')).toBe('2:0');
    // A copy, which the browser runs, so the core reads it.
    expect(state.ownerDocument).toBe(document);
    expect(state.textContent).toBe('$bR(($R,$b)=>({}))');
    expect(document.title).toBe('B');
  });

  it('moves the IDs in the head of a page that starts its IDs at 0', async () => {
    document.head.innerHTML = '<title>A</title>';
    document.body.innerHTML = page(0, '/a', 2);
    // A static file renders its IDs from 0, and its `#head` markup holds some, such as the anchor
    // of a `<title>` that follows a memo.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const { response, next } = respond([
          `<!doctype html><html><head><title b-b="1:0" b-t>B</title></head><body>${page(0, '/b', 2)}</body></html>`,
        ]);
        next();
        next();
        return response;
      }),
    );
    await navigate({ url: '/b', push: true, leave: async () => {}, enter: () => {} });
    expect(document.head.querySelector('title[b-t]')?.getAttribute('b-b')).toBe('3:0');
  });

  it('keeps the stylesheets of components that kept layouts still show', async () => {
    document.head.innerHTML = '<title>A</title>';
    // The old route holds the stylesheets of Badge, which the layout also shows, and of Card.
    document.body.innerHTML =
      region(
        0,
        '/a',
        '<style b-style="Badge_b1">b{}</style><style b-style="Card_c1">c{}</style><p>a</p>',
      ) + `<aside><b b-c-b1>Badge</b></aside>${pageState(2)}`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const { response, next } = respond([
          `<!doctype html><html><head><title>B</title></head><body>${region(2, '/b', '<p>b</p>')}<aside><b b-c-b1>Badge</b></aside>${pageState(4, 2)}</body></html>`,
        ]);
        next();
        next();
        return response;
      }),
    );
    await navigate({ url: '/b', push: true, leave: async () => {}, enter: () => {} });
    expect(document.head.querySelector('style[b-style="Badge_b1"]')).not.toBeNull();
    expect(document.querySelector('style[b-style="Card_c1"]')).toBeNull();
  });

  it('keeps the layouts of a page that starts its IDs at 0, by moving its IDs', async () => {
    document.head.innerHTML = '<title>A</title>';
    document.body.innerHTML = page(0, '/a', 2);
    const nav = document.querySelector('nav');
    // A static file renders its IDs from 0, whatever the request asks for.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const { response, next } = respond([
          `<!doctype html><html><head><title>B</title></head><body>${page(0, '/b', 2)}</body></html>`,
          // The scopes of a `#loading` body, and a body inside it, have the boundary's ID first.
          // A handler that a spread passed on names its owner's scope after `@`.
          '<template b-l="1"><p b-b="1.0:0" b-on="change=Box#h1@1.0 click=Box#h2@0@%5B1%5D click=Own#h3">later</p><!--l1.0--><!--/l--></template><script>$bS(1)</script>' +
            // The scopes of a fallback that the body replaces, and of a `#defer` block.
            '<script b-state b-scopes b-gone="0.0 1">$bR(($R,$b)=>({}))</script>' +
            '<template b-held="1" b-gone="0.0 1"></template>' +
            '<template b-l="1.0"><i b-b="1.0.0:0">inner</i></template><script>$bS("1.0")</script>',
        ]);
        next();
        next();
        next();
        return response;
      }),
    );
    const navigated = vi.fn<(report: NavigationReport) => void>();
    vi.stubGlobal(Symbol.for('brumate.devtools') as never, { navigated });
    let partial: boolean | undefined;
    await navigate({
      url: '/b',
      push: true,
      leave: async (value) => {
        partial = value;
      },
      enter: () => {},
    });
    expect(partial).toBe(true);
    // The devtools learn how far the IDs of the new page moved.
    expect(navigated.mock.calls[0]![0].shift).toBe(2);
    expect(document.querySelector('nav')).toBe(nav);
    // The IDs of the new route start above the IDs of the page: 2.
    // The comment of the slot names the layout scope that stayed, for the next navigation.
    expect(document.querySelector('main')!.innerHTML).toBe(
      `<!--R0:children:3:${encodeURIComponent('/b')}--><p>/b</p><!--/R-->`,
    );
    const state = document.querySelectorAll('script[b-state]')[1]!;
    expect(state.getAttribute('b-offset')).toBe('2');
    expect(state.getAttribute('b-root')).toBe('2');
    expect(state.getAttribute('b-next')).toBe('4');
    // Markup that streams in later moves too.
    expect(document.querySelector('script[b-gone]')!.getAttribute('b-gone')).toBe('2.0 3');
    const held = document.querySelector('template[b-held]')!;
    expect(held.getAttribute('b-held')).toBe('3');
    expect(held.getAttribute('b-gone')).toBe('2.0 3');
    const [outer, inner] = document.querySelectorAll<HTMLTemplateElement>('template:not([b-held])');
    expect(outer!.getAttribute('b-l')).toBe('3');
    expect(outer!.content.querySelector('p')?.getAttribute('b-b')).toBe('3.0:0');
    expect(outer!.content.querySelector('p')?.getAttribute('b-on')).toBe(
      'change=Box#h1@3.0 click=Box#h2@2@%5B1%5D click=Own#h3',
    );
    expect(outer!.content.childNodes[1]!.textContent).toBe('l3.0');
    expect(inner!.getAttribute('b-l')).toBe('3.0');
    expect(inner!.content.querySelector('i')?.getAttribute('b-b')).toBe('3.0.0:0');
    expect(
      [...document.body.querySelectorAll('script:not([b-state])')].map(
        (script) => script.textContent,
      ),
    ).toEqual(['$bS(3)', '$bS("3.0")']);
  });

  it('uses a page that its link started to load', async () => {
    document.head.innerHTML = '<title>A</title>';
    document.body.innerHTML = '<p>a</p>';
    const fetch = vi.fn<() => Promise<Response>>(async () => {
      const { response, next } = respond([
        '<!doctype html><html><head><title>Early</title></head><body><p>early</p></body></html>',
      ]);
      next();
      next();
      return response;
    });
    vi.stubGlobal('fetch', fetch);
    prefetch('http://localhost:3000/early#top');
    await navigate({
      url: 'http://localhost:3000/early',
      push: true,
      leave: async () => {},
      enter: () => {},
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(document.title).toBe('Early');
    // The page was used, so the next visit loads it again.
    await navigate({
      url: 'http://localhost:3000/early',
      push: true,
      leave: async () => {},
      enter: () => {},
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('settles without an error when a later navigation stops it', async () => {
    document.head.innerHTML = '<title>A</title>';
    document.body.innerHTML = '<p>a</p>';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (url: string, init: RequestInit) =>
          new Promise<Response>((resolve, reject) => {
            if (url.endsWith('/slow')) {
              init.signal!.addEventListener('abort', () =>
                reject(new DOMException('Aborted', 'AbortError')),
              );
              return;
            }
            resolve(
              new Response('<!doctype html><html><body><p>fast</p></body></html>', {
                headers: { 'content-type': 'text/html' },
              }),
            );
          }),
      ),
    );
    const slow = navigate({ url: '/slow', push: true, leave: async () => {}, enter: () => {} });
    await navigate({ url: '/fast', push: true, leave: async () => {}, enter: () => {} });
    await expect(slow).resolves.toBeUndefined();
    expect(document.body.textContent).toBe('fast');
  });

  it('stops pages that loaded early when a navigation does not use them', async () => {
    document.head.innerHTML = '<title>A</title>';
    document.body.innerHTML = '<p>a</p>';
    const signals = new Map<string, AbortSignal>();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        signals.set(url, init.signal!);
        return new Response('<!doctype html><html><body><p>page</p></body></html>', {
          headers: { 'content-type': 'text/html' },
        });
      }),
    );
    prefetch('http://localhost:3000/unused');
    await navigate({
      url: 'http://localhost:3000/other',
      push: true,
      leave: async () => {},
      enter: () => {},
    });
    expect(signals.get('http://localhost:3000/unused')!.aborted).toBe(true);
    expect(signals.get('http://localhost:3000/other')!.aborted).toBe(false);
  });

  it('swaps the page inside a view transition, with the type of the visit', async () => {
    document.head.innerHTML = '<title>A</title>';
    document.body.innerHTML = '<p>old</p>';
    const seen: { types?: string[]; before: string; after: string }[] = [];
    // A browser with types of view transitions has them on the prototype.
    vi.stubGlobal(
      'ViewTransition',
      class {
        get types(): Set<string> {
          return new Set();
        }
      },
    );
    document.startViewTransition = ((options: { update: () => void; types: string[] }) => {
      const entry = { types: options.types, before: document.body.textContent!, after: '' };
      options.update();
      entry.after = document.body.textContent!;
      seen.push(entry);
      return { updateCallbackDone: Promise.resolve(), finished: Promise.resolve() };
    }) as never;
    await visit('/b', true, true);
    await visit('/a', false, true);
    // Without the option, the page swaps at once.
    await visit('/c', true, false);
    expect(seen).toEqual([
      { types: ['push'], before: 'old', after: '/b' },
      { types: ['traverse'], before: '/b', after: '/a' },
    ]);
    expect(document.body.textContent).toBe('/c');
    delete (document as { startViewTransition?: unknown }).startViewTransition;
  });
});

describe('navigate of brumate/routes', () => {
  it('refuses a URL that is not a web page, such as javascript:', async () => {
    const { navigate: go } = await import('../src/runtime/routes.ts');
    const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
    await expect(go('javascript:alert(1)')).rejects.toThrow('not javascript:');
    await expect(go('data:text/html,<p>hi</p>')).rejects.toThrow('not data:');
    expect(assign).not.toHaveBeenCalled();
    assign.mockRestore();
  });
});

/** Navigates from a page of build `from` to a page of build `to`. */
async function visitBuild(from: string, to: string): Promise<void> {
  document.body.innerHTML = `<p>${from}</p>${pageState(1)}`;
  const markup = `<!doctype html><html><body><p>${to}</p>${pageState(1).replace('b-route="root"', `b-route="root" b-build="${to}"`)}</body></html>`;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(markup, { headers: { 'content-type': 'text/html' } })),
  );
  await navigate({ url: '/next', push: true, build: from, leave: async () => {}, enter: () => {} });
}

describe('builds', () => {
  it('loads a page of another build in full, and swaps in one of the same build', async () => {
    sessionStorage.clear();
    document.body.innerHTML = `<p>old</p>${pageState(1)}`;
    const assign = vi.fn<(url: string) => void>();
    const { href, origin } = window.location;
    vi.stubGlobal('location', { href, origin, assign });
    const built = (build: string): string =>
      `<!doctype html><html><body><p>new</p>${pageState(1).replace('b-route="root"', `b-route="root" b-build="${build}"`)}</body></html>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(built('b2'), { headers: { 'content-type': 'text/html' } })),
    );
    await navigate({
      url: '/next',
      push: true,
      build: 'b1',
      leave: async () => {},
      enter: () => {},
    });
    expect(assign).toHaveBeenCalledWith('http://localhost:3000/next');
    expect(document.body.textContent).toContain('old');

    await navigate({
      url: '/next',
      push: true,
      build: 'b2',
      leave: async () => {},
      enter: () => {},
    });
    expect(assign).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('new');
  });

  it('loads a page of another build in full once for each build', async () => {
    sessionStorage.clear();
    const assign = vi.fn<(url: string) => void>();
    const { href, origin } = window.location;
    vi.stubGlobal('location', { href, origin, assign });
    await visitBuild('b1', 'b2');
    expect(assign).toHaveBeenCalledTimes(1);
    // During a deploy, the old build answers again, and then the new one: each loads in full once.
    await visitBuild('b2', 'b1');
    expect(assign).toHaveBeenCalledTimes(2);
    await visitBuild('b1', 'b2');
    expect(assign).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain('b2');
    // Without session storage, the page cannot tell a loop, and swaps the page in.
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('Denied');
      },
    });
    await visitBuild('b1', 'b3');
    expect(assign).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain('b3');
    history.replaceState({}, '', '/');
  });
});

/** Navigates to a page whose `<html>` has the given attributes, and `b-html` that names them. */
async function visitWith(url: string, attributes: string): Promise<void> {
  const names = [...attributes.matchAll(/([\w-]+)=/g)].map((match) => match[1]).join(' ');
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          `<!doctype html><html ${attributes} b-html="${names}"><body><p>${url}</p></body></html>`,
          {
            headers: { 'content-type': 'text/html' },
          },
        ),
    ),
  );
  await navigate({ url, push: true, leave: async () => {}, enter: () => {} });
}

describe('the attributes of <html>', () => {
  it('keeps those that a script set, and follows those that the pages send', async () => {
    const root = document.documentElement;
    await visitWith('/a', 'lang="en" class="x"');
    root.dataset.theme = 'dark';
    await visitWith('/b', 'lang="fr"');
    expect(root.dataset.theme).toBe('dark');
    expect(root.getAttribute('lang')).toBe('fr');
    expect(root.hasAttribute('class')).toBe(false);
    // A value that a script changed on a sent attribute goes back to the page's value.
    root.setAttribute('lang', 'de');
    await visitWith('/c', 'lang="es"');
    expect(root.getAttribute('lang')).toBe('es');
    expect(root.dataset.theme).toBe('dark');
  });

  it('removes an attribute of the first page on the first navigation', async () => {
    const root = document.documentElement;
    for (const name of root.getAttributeNames()) {
      root.removeAttribute(name);
    }
    // What the server sent for the first page, and what a script added.
    root.setAttribute('class', 'docs');
    root.setAttribute('dir', 'rtl');
    root.setAttribute('b-html', 'class dir');
    root.dataset.theme = 'dark';
    await visitWith('/first', 'lang="en"');
    expect(root.hasAttribute('class')).toBe(false);
    expect(root.hasAttribute('dir')).toBe(false);
    expect(root.dataset.theme).toBe('dark');
    expect(root.getAttribute('lang')).toBe('en');
  });
});
