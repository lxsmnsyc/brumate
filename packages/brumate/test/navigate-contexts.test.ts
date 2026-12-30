// @vitest-environment happy-dom
// Client navigation that keeps layouts, rendered by the real server and resumed by the loader. The
// routes that navigation brings find the contexts of the components around the slots of the layout.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { analyzeProject, compile } from '../src/index.ts';
import { routeFiles } from '../src/routes.ts';
import { handleRoute, matchRoute } from '../src/runtime/server.ts';
import type { RouteNode } from '../src/runtime/server.ts';
import type { RouteFiles } from '../src/routes.ts';

const output = resolve(import.meta.dirname, '.output/navigate-contexts');
const fileUrl = (path: string): string => pathToFileURL(path).href;
const modules = new Map<string, string>();

/** A component that sets a context for what it renders, with a button that changes it. */
function provider(name: string): string {
  return `<script>
  import { $memo, $props, $setContext, $signal, $toStore } from 'brumate/signals';
  import { ${name}Word } from './ctx.ts';

  const { children } = $props();
  let word = $signal('one');
  const value = $memo({ text: word });
  $setContext(${name}Word, $toStore(value));
</script>

<button class="change-${name}" onClick=(() => (word = word === 'one' ? 'two' : 'three'))>c</button>
<div>{children}</div>
`;
}

/** A component that shows the context of a provider. */
function reader(name: string): string {
  return `<script>
  import { $getContext, $store } from 'brumate/signals';
  import { ${name}Word } from './ctx.ts';

  const word = $store($getContext(${name}Word));
</script>

<p class="read-${name}">{word.text}</p>
`;
}

const COMPONENTS: Record<string, string> = {
  'ctx.ts': `import { createContext } from '../../../../src/runtime/context.ts';
type Word = { get(): { text: string } };
export const AWord = createContext<Word>('nav:a');
export const BWord = createContext<Word>('nav:b');
`,
  'A.brm': provider('A'),
  'B.brm': provider('B'),
  'ReadA.brm': reader('A'),
  'ReadB.brm': reader('B'),
};

/** A route that reads contexts, with a link to another route. */
function route(title: string, readers: string[], up = './'): string {
  let imports = '';
  let tags = '';
  for (const name of readers) {
    imports += `  import Read${name} from '${up}Read${name}.brm';\n`;
    tags += `<Read${name} />\n`;
  }
  return `<script>\n${imports}</script>\n\n<h1>${title}</h1>\n${tags}`;
}

/** A layout whose markup is `body`, with the providers that it names. */
function layout(body: string, props = 'children', script = ''): string {
  return `<script>
  import { $effect, $props } from 'brumate/signals';
  import A from '../A.brm';
  import B from '../B.brm';

  const { ${props} } = $props();
${script}
</script>

<html>
  <body>
    ${body}
  </body>
</html>
`;
}

// Stores of a kept provider: a writable one, one of a memo, one of `$produce`, one of `store()`, and
// one that the layout passes as a prop. Routes hold them in variables.
COMPONENTS['stores.ts'] = `import { createContext } from '../../../../src/runtime/context.ts';
export const Api = createContext<any>('nav:api');
export const Word = createContext<any>('nav:word');
export const Mine = createContext<any>('nav:mine');
export const Again = createContext<any>('nav:again');
`;
COMPONENTS['Stores.brm'] = `<script>
  import { $memo, $produce, $props, $setContext, $signal, $store, $toStore } from 'brumate/signals';
  import { store } from 'brumate/store';
  import { Api, Word } from './stores.ts';

  const { children, passed } = $props();
  let word = $signal({ text: 'one' });
  const loud = $memo(word.text + '!');
  let items = $signal(['one']);
  function add(): void {
    $produce(items, (draft) => {
      draft.push('two');
    });
  }
  const count = store(0);
  $setContext(Word, $toStore(word));
  $setContext(Api, { source: $toStore(word), loud: $toStore(loud), list: [$toStore(items)], count, passed });
  const counted = $store(count);
  const given = $store(passed);
</script>

<button class="produce" onClick=add>+</button>
<output class="word">{word.text}</output>
<output class="count">{counted}</output>
<output class="given">{given}</output>
<div>{children}</div>
`;
COMPONENTS['Held.brm'] = `<script>
  import { $getContext, $signal } from 'brumate/signals';
  import { Api } from './stores.ts';

  const api = $getContext(Api);
  let seen = $signal('');
</script>

<button class="child-set" onClick=(() => api.source.set({ text: 'child' }))>s</button>
<button class="child-get" onClick=(() => (seen = api.source.get().text))>g</button>
<output class="child">{seen}</output>
`;
COMPONENTS['Reads.brm'] = `<script>
  import { $getContext, $store } from 'brumate/signals';
  import { Again, Mine } from './stores.ts';

  const mine = $store($getContext(Mine));
  const again = $store($getContext(Again));
</script>

<p class="mine">{mine}</p>
<p class="again">{again.text}</p>
`;
const STORE_ROUTE = `<script>
  import { $client, $getContext, $setContext, $signal, $toStore } from 'brumate/signals';
  import Held from '../Held.brm';
  import Reads from '../Reads.brm';
  import { Again, Api, Mine, Word } from '../stores.ts';

  const source = $getContext(Word);
  const api = $getContext(Api);
  const inside = { held: [api.source] };
  let mine = $signal('mine');
  $setContext(Mine, $toStore(mine));
  $setContext(Again, source);
  let seen = $signal('');
  $client(() => source.subscribe((value) => (window as { runs?: string[] }).runs!.push(value.text)), 'load');

  function read(): void {
    seen = [source.get().text, api.loud.get(), api.list[0].get().join('+'), String(api.count.get()), api.passed.get()].join(' ');
  }
</script>

<h1>use</h1>
<button class="set" onClick=(() => source.set({ text: 'held' }))>s</button>
<button class="inside" onClick=(() => inside.held[0].set({ text: 'inside' }))>i</button>
<button class="bump" onClick=(() => api.count.set(api.count.get() + 1))>b</button>
<button class="pass" onClick=(() => api.passed.set('passed'))>p</button>
<button class="own" onClick=(() => (mine = 'still mine'))>o</button>
<button class="get" onClick=read>g</button>
<output class="seen">{seen}</output>
<Held />
<Reads />
`;

// Stores of a layout that a route picks from an array, where the order can differ between the two
// pages. `dollar` stores are of `$toStore`, the others of `store()`.
COMPONENTS['items.ts'] = `import { createContext } from '../../../../src/runtime/context.ts';
export const Items = createContext<any>('nav:items');
export const One = createContext<any>('nav:one');
export const Two = createContext<any>('nav:two');
`;
COMPONENTS['Order.brm'] = `<script>
  import { $getContext } from 'brumate/signals';
  import { store } from 'brumate/store';
  import { Items } from './items.ts';

  const items = $getContext(Items);
</script>

<button class="reverse" onClick=(() => items.list.reverse())>r</button>
<button class="front" onClick=(() => items.list.unshift(store({ id: 'c', n: 0 })))>f</button>
<button class="remove" onClick=(() => items.list.shift())>x</button>
`;
COMPONENTS['Items.brm'] = `<script>
  import { $props, $setContext, $store } from 'brumate/signals';
  import { store } from 'brumate/store';
  import Order from './Order.brm';
  import { Items } from './items.ts';

  const { children } = $props();
  const a = store({ id: 'a', n: 0 });
  const b = store({ id: 'b', n: 0 });
  const list = [a, b];
  if ((globalThis as { flipped?: boolean }).flipped) {
    list.reverse();
  }
  $setContext(Items, { list });
  const x = $store(a);
  const y = $store(b);
</script>

<Order />
<output class="a">{x.n}</output>
<output class="b">{y.n}</output>
<div>{children}</div>
`;
COMPONENTS['Dollars.brm'] = `<script>
  import { $props, $setContext, $signal, $toStore } from 'brumate/signals';
  import Order from './Order.brm';
  import { Items } from './items.ts';

  const { children } = $props();
  // The server can hold the items in the other order. $toStore is written in the value, so the
  // order of the stores is fixed and their data changes.
  const flipped = !!(globalThis as { flipped?: boolean }).flipped;
  let first = $signal({ id: flipped ? 'b' : 'a', n: 0 });
  let second = $signal({ id: flipped ? 'a' : 'b', n: 0 });
  $setContext(Items, { list: [$toStore(first), $toStore(second)] });
</script>

<Order />
<output class="a">{first.n}</output>
<output class="b">{second.n}</output>
<div>{children}</div>
`;
const PICK = `<script>
  import { $getContext, $signal } from 'brumate/signals';
  import { Items } from '../items.ts';

  const items = $getContext(Items);
  const item = items.list.find((s: any) => s.get().id === 'a');
  let done = $signal('no');
</script>

<h1>pick</h1>
<button class="set" onClick=(() => { item.set({ id: 'a', n: 9 }); done = 'yes'; })>s</button>
<output class="done">{done}</output>
`;
/** An app whose layout holds the items with the component `name`. */
function picking(name: 'Items' | 'Dollars'): Record<string, string> {
  return {
    '_layout.brm': layout(`<${name}>{children}</${name}>`).replace(
      "import A from '../A.brm';",
      `import ${name} from '../${name}.brm';`,
    ),
    'index.brm': '<h1>home</h1>\n',
    'pick.brm': PICK,
  };
}

// One store in two contexts, and two providers of one context, of which the route reads the inner.
COMPONENTS['Twice.brm'] = `<script>
  import { $props, $setContext, $store } from 'brumate/signals';
  import { store } from 'brumate/store';
  import { One, Two } from './items.ts';

  const { children, name } = $props();
  const held = store(name);
  $setContext(One, { held });
  $setContext(Two, { held });
  const shown = $store(held);
</script>

<output class=name>{shown}</output>
<div>{children}</div>
`;

// A store of another library that `bridge()` wraps, under a key and in an array.
COMPONENTS['bears.ts'] = `import { createContext } from '../../../../src/runtime/context.ts';
import { bridge, nameBridge } from '../../../../src/runtime/store.ts';
export const Bears = createContext<any>('nav:bears');
export const bears = bridge({
  create: (snapshot?: number) => {
    let value = snapshot ?? 0;
    const listeners = new Set<() => void>();
    return {
      get: () => value,
      set: (next: number) => {
        value = next;
        for (const listener of listeners) {
          listener();
        }
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  },
  get: (source) => source.get(),
  subscribe: (source, listener) => source.subscribe(listener),
  set: (source, value) => source.set(value),
});
nameBridge(bears as never, 'bridge:nav#bears');
`;
COMPONENTS['Cave.brm'] = `<script>
  import { $props, $setContext, $store } from 'brumate/signals';
  import { Bears, bears } from './bears.ts';

  const { children } = $props();
  const kept = bears(1);
  $setContext(Bears, { kept });
  const shown = $store(kept);
</script>

<output class="bears">{shown}</output>
<div>{children}</div>
`;

// A frozen context value that holds a store.
COMPONENTS['Cold.brm'] = `<script>
  import { $props, $setContext, $store } from 'brumate/signals';
  import { store } from 'brumate/store';
  import { One } from './items.ts';

  const { children } = $props();
  const held = store('cold');
  $setContext(One, Object.freeze({ held }));
  const shown = $store(held);
</script>

<output class="shown">{shown}</output>
<div>{children}</div>
`;

/**
 * An app whose layout shows the slot `name` in two providers, `r1` and `r2`, as `body` writes it.
 * Each route writes to the stores of the provider around it.
 */
function twoPlaces(body: string, name: 'children' | 'side'): Record<string, string> {
  const use = (title: string) => `<script>
  import { $getContext } from 'brumate/signals';
  import { One } from '${name === 'side' ? '../../' : '../'}items.ts';

  const first = $getContext(One);
  const one = first.held;
</script>

<h1>${title}</h1>
<button class="one" onClick=(() => one.set('by ${title}'))>1</button>
`;
  const app: Record<string, string> = {
    '_layout.brm': `<script>
  import { $props } from 'brumate/signals';
  import Twice from '../Twice.brm';

  const { ${name === 'side' ? 'children, side' : 'children'} } = $props();
  const rows = ['r1', 'r2'];
</script>

<html>
  <body>
    ${body}
  </body>
</html>
`,
  };
  for (const file of ['index', 'use', 'again']) {
    if (name === 'side') {
      app[`${file}.brm`] = `<h1>${file} page</h1>\n`;
      app[`@side/${file}.brm`] = use(file);
    } else {
      app[`${file}.brm`] = use(file);
    }
  }
  return app;
}

const APPS: Record<string, Record<string, string>> = {
  rows: twoPlaces(
    `#for (row of rows by row) {
      <Twice name=row>{children}</Twice>
    }`,
    'children',
  ),
  both: twoPlaces(
    '<Twice name="r1">{children}</Twice>\n    <Twice name="r2">{children}</Twice>',
    'children',
  ),
  sides: twoPlaces(
    '<Twice name="r1">{side}</Twice>\n    <Twice name="r2">{side}</Twice>\n    {children}',
    'side',
  ),
  basic: {
    '_layout.brm': layout('<A>{children}</A>'),
    'index.brm': route('home', ['A'], '../'),
    'other.brm': '<h1>other</h1>\n',
    'also.brm': route('also', ['A'], '../'),
  },
  // Every route has code, so each has a scope.
  nested: {
    '_layout.brm': layout('<A>{children}</A>'),
    'index.brm': route('home', ['A'], '../'),
    'in/_layout.brm': `<script>
  import { $props } from 'brumate/signals';
  import B from '../../B.brm';

  const { children } = $props();
</script>

<B>{children}</B>
`,
    'in/index.brm': route('in', ['A', 'B'], '../../'),
    'in/next.brm': route('next', ['A', 'B'], '../../'),
  },
  slots: {
    '_layout.brm': layout('<A>{children}</A><B>{side}</B>', 'children, side'),
    'index.brm': route('home', ['A'], '../'),
    'other.brm': route('other', ['A'], '../'),
    '@side/index.brm': route('side home', ['B'], '../../'),
    '@side/other.brm': route('side other', ['B'], '../../'),
  },
  conditional: {
    '_layout.brm': layout(
      `<A>
      #if (shown) {
        {children}
      }
    </A>`,
      'children',
      '  const shown = true;\n  $effect(() => {});',
    ),
    'index.brm': route('home', ['A'], '../'),
    'other.brm': route('other', ['A'], '../'),
  },
  row: {
    '_layout.brm': layout(
      `#for (row of rows by row) {
      <A>{children}</A>
    }`,
      'children',
      "  const rows = ['x'];",
    ),
    'index.brm': route('home', ['A'], '../'),
    'other.brm': route('other', ['A'], '../'),
  },
  passed: {
    '_layout.brm': layout('<Wrap>{children}</Wrap>').replace(
      "import A from '../A.brm';",
      "import Wrap from '../Wrap.brm';",
    ),
    'index.brm': route('home', ['A'], '../'),
    'other.brm': route('other', ['A'], '../'),
  },
  redirect: {
    '_layout.brm': layout('<A>{children}</A>'),
    'index.brm': route('home', ['A'], '../'),
    'go.brm': `<script>
  import { redirect } from 'brumate/server';

  redirect('/to');
</script>

<p></p>
`,
    'to.brm': route('to', ['A'], '../'),
  },
  errors: {
    '_layout.brm': layout('<A>{children}</A>'),
    '_error.brm': route('failed', ['A'], '../'),
    'index.brm': route('home', ['A'], '../'),
    'bad.brm': `<script>
  import { $props } from 'brumate/signals';

  const { params } = $props();
  if (!params.nothing) {
    throw new Error('broken');
  }
</script>

<p></p>
`,
  },
  streamed: {
    '_layout.brm': layout('<A>{children}</A>'),
    'index.brm': route('home', ['A'], '../'),
    'slow/_loading.brm': route('loading', ['A'], '../../'),
    'slow/index.brm': `<script>
  import ReadA from '../../ReadA.brm';

  await new Promise((done) => setTimeout(done, 30));
</script>

<h1>slow</h1>
<ReadA />
`,
    'wait.brm': `<script>
  import { $memo } from 'brumate/signals';
  import ReadA from '../ReadA.brm';

  const later = $memo(new Promise<string>((done) => setTimeout(() => done('wait'), 30)));
</script>

#loading (later) {
  <h1>{later}</h1>
  <ReadA />
} #else {
  <i>...</i>
}
`,
  },
  head: {
    '_layout.brm': `<script>
  import { $client, $props } from 'brumate/signals';
  import A from '../A.brm';

  const { children } = $props();
  $client(() => {
    (window as { runs?: string[] }).runs!.push('layout');
  }, 'load');
</script>

<html>
  <head><title>head</title></head>
  <body><A>{children}</A></body>
</html>
`,
    'index.brm': route('home', ['A'], '../'),
    'load.brm': `<script>
  import { $client } from 'brumate/signals';
  import ReadA from '../ReadA.brm';

  $client(() => {
    (window as { runs?: string[] }).runs!.push('route');
  }, 'load');
</script>

<h1>load</h1>
<ReadA />
`,
    'tracked.brm': `<script>
  import Track from '../Track.brm';
</script>

<h1>tracked</h1>
#head {
  <Track />
}
`,
  },
  stores: {
    '_layout.brm': `<script>
  import { $props } from 'brumate/signals';
  import { store } from 'brumate/store';
  import Stores from '../Stores.brm';

  const { children } = $props();
  const passed = store('given');
</script>

<html>
  <body>
    <Stores {passed}>{children}</Stores>
  </body>
</html>
`,
    'index.brm': '<h1>home</h1>\n',
    'use.brm': STORE_ROUTE,
    'late.brm': `<script>
  import { $memo } from 'brumate/signals';
  import Held from '../Held.brm';

  const later = $memo(new Promise<string>((done) => setTimeout(() => done('late'), 30)));
</script>

#loading (later) {
  <h1>{later}</h1>
  <Held />
} #else {
  <i>...</i>
}
`,
  },
  picked: picking('Items'),
  dollars: picking('Dollars'),
  twice: {
    '_layout.brm': `<script>
  import { $props } from 'brumate/signals';
  import Twice from '../Twice.brm';

  const { children } = $props();
</script>

<html>
  <body>
    <Twice name="outer"><Twice name="inner">{children}</Twice></Twice>
  </body>
</html>
`,
    'index.brm': '<h1>home</h1>\n',
    'use.brm': `<script>
  import { $getContext } from 'brumate/signals';
  import { One, Two } from '../items.ts';

  const first = $getContext(One);
  const one = first.held;
  const second = $getContext(Two);
  const two = second.held;
</script>

<h1>use</h1>
<button class="one" onClick=(() => one.set('by one'))>1</button>
<button class="two" onClick=(() => two.set('by two'))>2</button>
`,
  },
  cave: {
    '_layout.brm': layout('<Cave>{children}</Cave>').replace(
      "import A from '../A.brm';",
      "import Cave from '../Cave.brm';",
    ),
    'index.brm': '<h1>home</h1>\n',
    'use.brm': `<script>
  import { $getContext } from 'brumate/signals';
  import { Bears } from '../bears.ts';

  const cave = $getContext(Bears);
  const bear = cave.kept;
</script>

<h1>use</h1>
<button class="set" onClick=(() => bear.set(7))>s</button>
`,
  },
  cold: {
    '_layout.brm': layout('<Cold>{children}</Cold>').replace(
      "import A from '../A.brm';",
      "import Cold from '../Cold.brm';",
    ),
    'index.brm': '<h1>home</h1>\n',
    'use.brm': `<script>
  import { $getContext, $signal } from 'brumate/signals';
  import { One } from '../items.ts';

  const value = $getContext(One);
  let seen = $signal('');
</script>

<h1>use</h1>
<button class="set" onClick=(() => { seen = value.held.get(); value.held.set('warm'); })>s</button>
<output class="seen">{seen}</output>
`,
  },
  handed: {
    // The provider is above the component around the slot.
    '_layout.brm': layout('<Hand><A>{children}</A></Hand>').replace(
      "import A from '../A.brm';",
      "import A from '../A.brm';\n  import Hand from '../Hand.brm';",
    ),
    'index.brm': '<h1>home</h1>\n',
    'use.brm': `<script>
  import Call from '../Call.brm';
</script>

<h1>use</h1>
<Call />
`,
    'late.brm': `<script>
  import { $memo } from 'brumate/signals';
  import Call from '../Call.brm';

  const later = $memo(new Promise<string>((done) => setTimeout(() => done('late'), 30)));
</script>

#loading (later) {
  <h1>{later}</h1>
  <Call />
} #else {
  <i>...</i>
}
`,
  },
};

COMPONENTS['Wrap.brm'] = `<script>
  import { $props } from 'brumate/signals';
  import A from './A.brm';

  const { children } = $props();
</script>

<A><section>{children}</section></A>
`;

// A context that holds a function of its provider, which a route passes on to a button.
COMPONENTS['hand.ts'] = `import { createContext } from '../../../../src/runtime/context.ts';
export const Add = createContext<{ add: () => void }>('nav:add');
`;
COMPONENTS['Hand.brm'] = `<script>
  import { $props, $setContext, $signal } from 'brumate/signals';
  import { Add } from './hand.ts';

  const { children } = $props();
  let count = $signal(0);
  $setContext(Add, { add: () => (count += 1) });
</script>

<output>{count}</output>
<div>{children}</div>
`;
COMPONENTS['Press.brm'] = `<script>
  import { $props } from 'brumate/signals';

  const { press } = $props<{ press: () => void }>();
</script>

<button class="press" onClick=press>p</button>
`;
COMPONENTS['Track.brm'] = `<script>
  import { $client } from 'brumate/signals';

  $client(() => {
    (window as { runs?: string[] }).runs!.push('head');
  }, 'load');
</script>

<meta name="track">
`;

COMPONENTS['Spread.brm'] = `<script>
  import { $props } from 'brumate/signals';

  const { ...rest } = $props<{ onClick: () => void }>();
</script>

<button class="spread" {...rest}>s</button>
`;
COMPONENTS['Call.brm'] = `<script>
  import { $getContext } from 'brumate/signals';
  import { Add } from './hand.ts';
  import Press from './Press.brm';
  import Spread from './Spread.brm';

  const api = $getContext(Add);
</script>

<button class="call" onClick=(() => api.add())>c</button>
<Press press=(api.add) />
<Spread onClick=(api.add) />
`;

const trees = new Map<string, RouteNode>();

/** Points the imports of the compiled client modules at the files that the test writes. */
function toRender(code: string): string {
  return code
    .replace(/\.brm\?brumate-render"/g, '.brm.render.ts"')
    .replace(/\.brm\?brumate-client&part=(\w+)"/g, '.brm.client.$1.ts"')
    .replace(/\.brm\?brumate-client"/g, '.brm.client.ts"');
}

/** Compiles one app: its route files, and the components that they share. */
async function build(name: string, routes: Record<string, string>): Promise<void> {
  const root = join(output, name);
  const sources = new Map<string, string>();
  const files = { ...COMPONENTS };
  for (const [path, source] of Object.entries(routes)) {
    files[`routes/${path}`] = source;
  }
  for (const [path, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    if (path.endsWith('.brm')) {
      sources.set(path, source);
    } else {
      writeFileSync(join(root, path), source);
    }
  }
  const liveProps = analyzeProject(sources);
  for (const [path, source] of sources) {
    const at = join(root, path);
    // The app is in the name, so the component IDs of two apps differ.
    const filename = `${name}/${path}`;
    const compiled = compile(source, { filename, liveProps: liveProps.get(path) });
    for (const [part, code] of Object.entries(compiled.parts)) {
      writeFileSync(`${at}.client.${part}.ts`, toRender(code));
    }
    writeFileSync(`${at}.ts`, compiled.server.replace(/\.brm'/g, ".brm.ts'"));
    writeFileSync(`${at}.client.ts`, toRender(compiled.client));
    writeFileSync(`${at}.render.ts`, toRender(compiled.render));
    modules.set(compiled.plan.id, fileUrl(`${at}.client.ts`));
  }
  // Imported now: a later import, after `vi.resetModules`, would get a second server runtime.
  const loaded = new Map<string, object>();
  for (const path of Object.keys(routes)) {
    loaded.set(path, await import(fileUrl(join(root, 'routes', `${path}.ts`))));
  }
  function load(path: string | undefined) {
    return path ? () => Promise.resolve(loaded.get(path) as never) : undefined;
  }
  function loaders(node: RouteFiles): RouteNode {
    function map(children: Record<string, RouteFiles> | undefined) {
      if (!children) {
        return undefined;
      }
      const nodes: Record<string, RouteNode> = {};
      for (const [key, value] of Object.entries(children)) {
        nodes[key] = loaders(value);
      }
      return nodes;
    }
    return {
      layout: load(node.layout),
      page: load(node.page),
      fallback: load(node.fallback),
      error: load(node.error),
      loading: load(node.loading),
      static: map(node.static),
      slots: map(node.slots),
    };
  }
  trees.set(name, loaders(routeFiles(Object.keys(routes))));
}

beforeAll(async () => {
  rmSync(output, { recursive: true, force: true });
  for (const [name, routes] of Object.entries(APPS)) {
    await build(name, routes);
  }
}, 60_000);

afterAll(() => {
  rmSync(output, { recursive: true, force: true });
});

let stop: (() => void) | undefined;
let errors: unknown[] = [];

afterEach(() => {
  stop?.();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  history.replaceState({}, '', '/');
});

/** Runs an inline script, as a browser does. */
function run(script: Element): void {
  Object.defineProperty(document, 'currentScript', { configurable: true, value: script });
  try {
    // oxlint-disable-next-line no-eval -- The script is a state record from the server.
    (0, eval)(script.textContent!);
  } finally {
    delete (document as { currentScript?: unknown }).currentScript;
  }
}

/**
 * Runs the scripts that navigation adds, as a browser does, since the test DOM runs none: state
 * records, and the scripts that swap in `#loading` bodies.
 */
function runAdded(): void {
  function runInline(node: unknown): void {
    if (node instanceof HTMLScriptElement && !node.src && !node.hasAttribute('type')) {
      run(node);
    }
  }
  const { append } = HTMLElement.prototype;
  vi.spyOn(HTMLElement.prototype, 'append').mockImplementation(function (
    this: HTMLElement,
    ...nodes
  ) {
    append.apply(this, nodes);
    for (const node of nodes) {
      runInline(node);
    }
  });
  const { replaceWith } = HTMLScriptElement.prototype;
  vi.spyOn(HTMLScriptElement.prototype, 'replaceWith').mockImplementation(function (
    this: HTMLScriptElement,
    ...nodes
  ) {
    replaceWith.apply(this, nodes);
    for (const node of nodes) {
      runInline(node);
    }
  });
}

/** Loads a page of an app as the browser does, and serves what navigation asks for. */
async function open(app: string, path = '/') {
  const tree = trees.get(app)!;
  const answer = async (url: string | URL, init?: RequestInit): Promise<Response> => {
    const at = new URL(url, location.href);
    const response = (await handleRoute(tree, new Request(at, init)))!;
    if (!response) {
      console.log('NONE', at.href, matchRoute(tree, at.pathname), tree);
    }
    const next = response.headers.get('location');
    if (next) {
      const followed = await answer(next, init);
      Object.defineProperty(followed, 'redirected', { value: true });
      return followed;
    }
    Object.defineProperty(response, 'url', { value: at.href });
    return response;
  };
  history.replaceState({}, '', path);
  const page = new DOMParser().parseFromString(await (await answer(path)).text(), 'text/html');
  document.head.innerHTML = page.head.innerHTML;
  document.body.innerHTML = page.body.innerHTML;
  (window as { runs?: string[] }).runs = [];
  errors = [];
  vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args));
  vi.spyOn(console, 'warn').mockImplementation((...args) => errors.push(args));
  document.querySelectorAll('script[b-state]').forEach(run);
  vi.stubGlobal('fetch', vi.fn(answer));
  vi.stubGlobal('scrollTo', () => {});
  runAdded();
  vi.resetModules();
  const { start } = await import('../src/runtime/loader.ts');
  stop = start({ load: (id) => import(modules.get(id)!) });
  const { navigate } = await import('../src/runtime/routes.ts');
  return { navigate };
}

/** The texts of the elements that a selector finds. */
function texts(selector: string): string[] {
  return [...document.querySelectorAll(selector)].map((element) => element.textContent!);
}

function waitFor(assertion: () => void): Promise<void> {
  return vi.waitFor(assertion, { timeout: 2000 });
}

/** Waits for the heading of a route. */
function at(title: string): Promise<void> {
  return waitFor(() => expect(texts('h1')).toContain(title));
}

/** Changes the word of a provider, and waits for its readers to show it. */
async function change(name: 'A' | 'B', word: string): Promise<void> {
  document.querySelector<HTMLButtonElement>(`.change-${name}`)!.click();
  await reads(name, word);
}

/** Waits for the value that the readers show. */
function reads(name: 'A' | 'B', word: string): Promise<void> {
  return waitFor(() => expect(texts(`.read-${name}`)).toEqual([word]));
}

describe('contexts of a kept layout', { timeout: 30_000 }, () => {
  it('reach a route that a link, navigate(), and back and forward bring', async () => {
    const { navigate } = await open('basic');
    await change('A', 'two');
    await navigate('/other');
    await at('other');
    await navigate('/');
    await at('home');
    await reads('A', 'two');
    await change('A', 'three');

    // A link, then back and forward.
    const link = document.createElement('a');
    link.href = '/also';
    document.body.prepend(link);
    link.click();
    await at('also');
    await reads('A', 'three');
    history.replaceState(history.state, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate', { state: { brumate: true } }));
    await at('home');
    await reads('A', 'three');
    history.replaceState(history.state, '', '/also');
    window.dispatchEvent(new PopStateEvent('popstate', { state: { brumate: true } }));
    await at('also');
    await reads('A', 'three');
    expect(errors).toEqual([]);
  });

  for (const app of ['rows', 'both', 'sides']) {
    it(`replace the whole page when a slot shows twice: ${app}`, async () => {
      const { navigate } = await open(app);
      // Each route writes to the store of the provider around it, and to no other.
      async function write(title: string): Promise<void> {
        const [first, second] = document.querySelectorAll<HTMLButtonElement>('.one');
        second!.click();
        await waitFor(() => expect(texts('.r2')).toEqual([`by ${title}`]));
        expect(texts('.r1')).toEqual(['r1']);
        first!.click();
        await waitFor(() => expect(texts('.r1')).toEqual([`by ${title}`]));
      }
      let body = document.body;
      await navigate('/use');
      await at('use');
      expect(document.body).not.toBe(body);
      await write('use');

      body = document.body;
      history.replaceState(history.state, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate', { state: { brumate: true } }));
      await at('index');
      expect(document.body).not.toBe(body);
      await write('index');

      body = document.body;
      await navigate('/again');
      await at('again');
      expect(document.body).not.toBe(body);
      await write('again');
      expect(errors).toEqual([]);
    });
  }

  it('reach routes of nested layouts, each with a provider', async () => {
    const { navigate } = await open('nested');
    // Both layouts show `{children}`, which is one place in each, so they stay.
    const body = document.body;
    await change('A', 'two');
    await navigate('/in');
    await at('in');
    await reads('A', 'two');
    await change('B', 'two');
    await navigate('/in/next');
    await at('next');
    await reads('A', 'two');
    await reads('B', 'two');
    await change('A', 'three');
    await change('B', 'three');
    await navigate('/');
    await at('home');
    await reads('A', 'three');
    await navigate('/in/next');
    await at('next');
    await reads('B', 'one');
    expect(document.body).toBe(body);
    expect(errors).toEqual([]);
  });

  it('reach named slots that different components hold', async () => {
    const { navigate } = await open('slots');
    await change('A', 'two');
    await change('B', 'two');
    for (const title of ['other', 'home', 'other']) {
      await navigate(title === 'home' ? '/' : '/other');
      await at(title);
      await reads('A', 'two');
      await reads('B', 'two');
    }
    await change('A', 'three');
    await change('B', 'three');
    expect(errors).toEqual([]);
  });

  for (const [app, how] of [
    ['conditional', 'a slot in an #if'],
    ['row', 'a slot in a #for row'],
    ['passed', 'a slot that a component passes on'],
  ] as const) {
    it(`reach ${how}`, async () => {
      const { navigate } = await open(app);
      await change('A', 'two');
      await navigate('/other');
      await at('other');
      await reads('A', 'two');
      await navigate('/');
      await at('home');
      await reads('A', 'two');
      await change('A', 'three');
      expect(errors).toEqual([]);
    });
  }

  it('reach a route after a redirect', async () => {
    const { navigate } = await open('redirect');
    await change('A', 'two');
    await navigate('/go');
    await at('to');
    await reads('A', 'two');
    await change('A', 'three');
    expect(errors).toEqual([]);
  });

  it('reach an error page', async () => {
    const { navigate } = await open('errors');
    await change('A', 'two');
    await navigate('/bad');
    await at('failed');
    await reads('A', 'two');
    // The server logs the error of the route, once.
    expect(errors).toHaveLength(1);
    await change('A', 'three');
    await navigate('/');
    await at('home');
    await reads('A', 'three');
  });

  it('reach routes that stream', async () => {
    const { navigate } = await open('streamed');
    await change('A', 'two');
    for (const [path, title] of [
      ['/slow', 'slow'],
      ['/', 'home'],
      ['/wait', 'wait'],
    ] as const) {
      await navigate(path);
      await at(title);
      await reads('A', 'two');
    }
    await change('A', 'three');
    expect(errors).toEqual([]);
  });

  it('reach the last route of a navigation that starts while another runs', async () => {
    const { navigate } = await open('streamed');
    await change('A', 'two');
    void navigate('/slow');
    await navigate('/wait');
    await at('wait');
    await reads('A', 'two');
    void navigate('/slow');
    await navigate('/');
    await at('home');
    await reads('A', 'two');
    await change('A', 'three');
    expect(errors).toEqual([]);
  });

  it('reach a page that was prefetched', async () => {
    const { navigate } = await open('basic');
    await change('A', 'two');
    const { prefetch } = await import('../src/runtime/navigate.ts');
    prefetch(new URL('/also', location.href).href);
    await navigate('/also');
    await at('also');
    await reads('A', 'two');
    await change('A', 'three');
    expect(errors).toEqual([]);
  });

  it('run a $client callback of a new route once, and not that of the layout again', async () => {
    const { navigate } = await open('head');
    const runs = (window as unknown as { runs: string[] }).runs;
    await waitFor(() => expect(runs).toEqual(['layout']));
    await navigate('/load');
    await at('load');
    await waitFor(() => expect(runs).toEqual(['layout', 'route']));
    await navigate('/');
    await at('home');
    await navigate('/load');
    await at('load');
    await waitFor(() => expect(runs).toEqual(['layout', 'route', 'route']));
    await navigate('/tracked');
    await at('tracked');
    await waitFor(() => expect(runs).toEqual(['layout', 'route', 'route', 'head']));
    await navigate('/load');
    await at('load');
    await waitFor(() => expect(runs).toEqual(['layout', 'route', 'route', 'head', 'route']));
    await change('A', 'two');
    expect(errors).toEqual([]);
  });

  for (const [how, from] of [
    ['a full load', '/use'],
    ['a navigation', '/'],
  ] as const) {
    it(`give routes the live stores of a kept provider, as ${how} does`, async () => {
      const { navigate } = await open('stores', from);
      if (from === '/') {
        await navigate('/use');
      }
      await at('use');
      function click(name: string): void {
        document.querySelector<HTMLButtonElement>(`.${name}`)!.click();
      }
      function shows(selector: string, text: string): Promise<void> {
        return waitFor(() => expect(texts(selector)).toEqual([text]));
      }
      const runs = (window as unknown as { runs: string[] }).runs;

      click('set');
      await shows('.word', 'held');
      await shows('.again', 'held');
      click('get');
      await shows('.seen', 'held held! one 0 given');
      await waitFor(() => expect(runs).toEqual(['held']));
      click('inside');
      await shows('.word', 'inside');
      click('child-set');
      await shows('.word', 'child');
      click('child-get');
      await shows('.child', 'child');
      click('bump');
      await shows('.count', '1');
      click('pass');
      await shows('.given', 'passed');
      click('produce');
      click('get');
      await shows('.seen', 'child child! one+two 1 passed');
      // The store of the route's own provider stays its own.
      click('own');
      await shows('.mine', 'still mine');
      await shows('.word', 'child');
      expect(errors).toEqual([]);
    });
  }

  for (const dollar of [false, true]) {
    const kind = dollar ? '$toStore' : 'store()';
    for (const change of ['reverse', 'front', 'remove', 'server order', 'nothing'] as const) {
      it(`never write another store of an array of ${kind} stores: ${change}`, async () => {
        const { navigate } = await open(dollar ? 'dollars' : 'picked');
        if (change === 'server order') {
          vi.stubGlobal('flipped', true);
        } else if (change !== 'nothing') {
          document.querySelector<HTMLButtonElement>(`.${change}`)!.click();
          await new Promise((done) => setTimeout(done, 50));
        }
        await navigate('/pick');
        await at('pick');
        document.querySelector<HTMLButtonElement>('.set')!.click();
        await waitFor(() => expect(texts('.done')).toEqual(['yes']));
        await new Promise((done) => setTimeout(done, 20));
        // A store of `$toStore` is found by its site, which names one signal of the layout. In the
        // order of the server, the route picks the second signal by the data of the server.
        // One of `store()` in an array stays a copy.
        const second = dollar && change === 'server order';
        expect([texts('.a'), texts('.b')]).toEqual([
          [dollar && !second ? '9' : '0'],
          [second ? '9' : '0'],
        ]);
        const warnings = errors.map((error) => String(error).includes('holds a copy of a store'));
        expect(warnings).toEqual(dollar ? [] : [true]);
      });
    }
  }

  it('give a route the stores of two contexts, from the inner of two providers', async () => {
    const { navigate } = await open('twice');
    await navigate('/use');
    await at('use');
    document.querySelector<HTMLButtonElement>('.one')!.click();
    await waitFor(() => expect(texts('.inner')).toEqual(['by one']));
    document.querySelector<HTMLButtonElement>('.two')!.click();
    await waitFor(() => expect(texts('.inner')).toEqual(['by two']));
    expect(texts('.outer')).toEqual(['outer']);
    expect(errors).toEqual([]);
  });

  it('give a route a store of bridge() under a key', async () => {
    modules.set('bridge:nav', fileUrl(join(output, 'cave', 'bears.ts')));
    const { navigate } = await open('cave');
    await navigate('/use');
    await at('use');
    document.querySelector<HTMLButtonElement>('.set')!.click();
    await waitFor(() => expect(texts('.bears')).toEqual(['7']));
    expect(errors).toEqual([]);
  });

  for (const [how, from] of [
    ['a full load', '/use'],
    ['a navigation', '/'],
  ] as const) {
    it(`take a frozen context value that holds stores, on ${how}`, async () => {
      const { navigate } = await open('cold', from);
      if (from === '/') {
        await navigate('/use');
      }
      await at('use');
      document.querySelector<HTMLButtonElement>('.set')!.click();
      await waitFor(() => expect(texts('.seen')).toEqual(['cold']));
      await waitFor(() => expect(texts('.shown')).toEqual(['warm']));
      expect(errors).toEqual([]);
    });
  }

  it('give a streamed body the live stores of a kept provider', async () => {
    const { navigate } = await open('stores');
    await navigate('/late');
    await at('late');
    document.querySelector<HTMLButtonElement>('.child-set')!.click();
    await waitFor(() => expect(texts('.word')).toEqual(['child']));
    document.querySelector<HTMLButtonElement>('.child-get')!.click();
    await waitFor(() => expect(texts('.child')).toEqual(['child']));
    expect(errors).toEqual([]);
  });

  it('give functions that a route passes on, which call the kept provider', async () => {
    const { navigate } = await open('handed');
    await navigate('/use');
    await at('use');
    document.querySelector<HTMLButtonElement>('.call')!.click();
    await waitFor(() => expect(texts('output')).toEqual(['1']));
    document.querySelector<HTMLButtonElement>('.press')!.click();
    await waitFor(() => expect(texts('output')).toEqual(['2']));
    document.querySelector<HTMLButtonElement>('.spread')!.click();
    await waitFor(() => expect(texts('output')).toEqual(['3']));
    // A body that streams in after the page.
    await navigate('/late');
    await at('late');
    document.querySelector<HTMLButtonElement>('.spread')!.click();
    await waitFor(() => expect(texts('output')).toEqual(['4']));
    document.querySelector<HTMLButtonElement>('.press')!.click();
    await waitFor(() => expect(texts('output')).toEqual(['5']));
    expect(errors).toEqual([]);
  });
});
