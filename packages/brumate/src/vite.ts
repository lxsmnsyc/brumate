import { createHash } from 'node:crypto';
import { parseSync } from 'oxc-parser';
import type { Site } from './model.ts';
import type { oxc } from './oxc.ts';
import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import {
  isRunnableDevEnvironment,
  normalizePath,
  searchForWorkspaceRoot,
  isFileLoadingAllowed,
  preprocessCSS,
  transformWithOxc,
  version as viteVersion,
} from 'vite';
import type {
  EnvironmentModuleNode,
  Plugin,
  ResolvedConfig,
  UserConfig,
  ViteDevServer,
} from 'vite';
import type { createRecorder } from './runtime/devtools-calls.ts';
import { entryClasses } from './captures.ts';
import { refreshedNames } from './refreshes.ts';
import { compile } from './compile.ts';
import { parse as parseCSS } from 'postcss';
import { DEFAULT_MERGE } from './codegen/client.ts';
import { bridgeModuleId, hasBridge, mayHaveBridge, nameBridges } from './bridges.ts';
import {
  defaultExclude,
  findBridgeFiles,
  findFiles,
  findScripts,
  findServerFiles,
} from './files.ts';
import { clientEnvModule, parseEnvFile } from './env-file.ts';
import {
  findPackageServerFile,
  hasServerMiddleware,
  hasUseServer,
  isScriptFile,
  serverExports,
  serverModule,
  serverStubs,
} from './server-files.ts';
import type { CompileOptions, CompileResult } from './compile.ts';
import { getLocation, withCode } from './error.ts';
import { functionId, getComponentName, hash } from './plan.ts';
import {
  analyzeProjectDefers,
  analyzeProjectProps,
  importedComponents,
  resolveRelative,
} from './project.ts';
import type { BrowserDefer } from './project.ts';
import {
  allFeatures,
  getFeatures,
  joinFeatures,
  readsFeatures,
  writeFeatures,
} from './features.ts';
import type { Features } from './features.ts';
import { BUILD_FILE, clientBuildDirectory, pruneBuilds, readBuildId } from './builds.ts';
import {
  findBridgePackages,
  findPackages,
  packageFileName,
  findPackage,
  reachableFiles,
  resolveComponentPackage,
} from './packages.ts';
import type { BridgePackage, BrumatePackage } from './packages.ts';
import type { NavigateOptions } from './runtime/boot.ts';
import { anchorLabel, formatReport, report, scopeLabel } from './inspect.ts';
import { instanceScope, slotIndex } from './codegen/scopes.ts';
import { ModuleError, isReactiveModule, resolveFromDisk } from './modules.ts';
import { transformModuleSignals } from './module-signals.ts';
import { forEachNode } from './project.ts';
import { SHARED_QUERY, generateShared } from './shared-module.ts';
import { originalPosition } from './sourcemap.ts';
import { toNodeHeaders } from './runtime/cookies.ts';
import { errorPage, errorPayload } from './dev-error.ts';
import type { renderToStream as RenderToStream } from './runtime/server.ts';
import { workbenchPage } from './workbench-page.ts';
import { classifyComponents, propControls } from './workbench.ts';
import { parse as parseComponent } from './parser.ts';
import { usesBrowserTrace } from './browser-trace.ts';
import { BRUMATE_VERSION } from './version.ts';
import { prerender } from './prerender.ts';
import type { HotUpdate } from './runtime/hot.ts';
import type { SourceMap } from './sourcemap.ts';
import { buildReport, formatBuildReport } from './report.ts';
import type { Budget, ReportChunk } from './report.ts';
import type { ManifestChunk, PrerenderOptions } from './prerender.ts';
import {
  START_MODULE,
  devScripts,
  entryScript,
  routeFiles,
  routeModule,
  routeTypes,
} from './routes.ts';
import type { RouteFiles } from './routes.ts';

export interface BrumateOptions {
  /** The URL prefix of server function calls. Defaults to `/_brumate`. */
  rpc?: string;
  /**
   * Other origins that may call server functions, such as
   * `https://app.example.com`. Calls from other sites answer 403.
   */
  origins?: string[];
  /** Directories that are not searched for `.brm` files. Defaults to `node_modules`, `dist` and hidden directories. */
  exclude?: (directory: string) => boolean;
  /** The directory of route files, relative to the root. Defaults to `src/routes`. */
  routes?: string;
  /**
   * The entry middleware, relative to the root. Its default export runs for
   * every request: pages, endpoints, server function calls, form posts and
   * `#defer` bodies. Defaults to `src/middleware.ts` when the file exists.
   * `false` runs none.
   */
  middleware?: string | false;
  /**
   * The serial entry, relative to the root. It exports `plugins` for values
   * of the app, such as a class, and the options of the serializer that it
   * changes. The server and the browser load it. Defaults to `src/serial.ts`
   * when the file exists. `false` uses none.
   */
  serial?: string | false;
  /**
   * The file of environment variables, relative to the root, which calls
   * `defineEnv` from `brumate/env`. The server checks them when it starts,
   * and the browser gets the file without the server variables. Defaults
   * to `src/env.ts` when the file exists. `false` uses none.
   */
  env?: string | false;
  /**
   * The declaration file that gives `href` of `brumate/routes` the paths of
   * the routes, relative to the root. The plugin writes it when the routes
   * change. Defaults to `src/brumate-routes.d.ts`. `false` writes none.
   */
  routeTypes?: string | false;
  /**
   * Loads pages without a full page load when a link is clicked or a form
   * posts. Defaults to true. `{ transition: true }` swaps pages inside a
   * view transition.
   */
  navigate?: boolean | NavigateOptions;
  /**
   * The features of the core that the client build keeps. By default it leaves out the code of
   * those that no component of the build uses, such as `#template` values that the browser
   * calls. `'all'` keeps every feature, for an app that compiles components in the browser.
   */
  features?: 'used' | 'all';
  /**
   * Client parts of a component smaller than this many bytes in all, after
   * minifying, become one module, so its first event loads one file. 0
   * keeps one module per part. Defaults to 4096.
   */
  merge?: number;
  /**
   * Writes the pages as static HTML files after the server build, for a
   * static host. The client build must run first. `true` renders `/` and
   * the pages that its links lead to.
   */
  prerender?: boolean | PrerenderOptions;
  /**
   * The output directory of the client build, relative to the root. The server build reads its
   * manifest, build ID and hints from it. Defaults to `prerender.client`, then to the output
   * of the client environment when it differs from the server's, then to `dist/client`.
   */
  clientOutDir?: string;
  /**
   * Skew protection: a page that was open before a deploy keeps working.
   * Each build has an ID, which the page carries and sends with its calls.
   * A call to a function that is gone, or a page of another build, makes
   * the browser load the page in full. The client build writes its ID to
   * `.brumate/build.json`, and the server build reads it, so build the
   * client first. `BRUMATE_BUILD` in the environment names the ID for both.
   *
   * `keep` is how many earlier builds keep their files in the client
   * output, so a page that is open still finds the code of its handlers
   * after a deploy. The build then does not empty the output directory, and
   * removes the files of older builds itself. Defaults to 0, which empties
   * it as Vite does.
   */
  skew?: { keep?: number };
  /**
   * Prints what the client build ships: what every page loads before its
   * first event, the core, the most that each route can load, and each
   * component. Sizes are after gzip.
   */
  report?: boolean;
  /** Fails the client build when a size goes over it, in bytes after gzip. */
  budget?: Budget;
  /** Warns about common accessibility mistakes in markup. Defaults to true. */
  a11y?: boolean;
  /**
   * Shows a button that opens the devtools panel, on the dev server only.
   * The panel shows the scopes of the page, a log of events, and the report
   * of each component. Defaults to true.
   */
  devtools?: boolean;
  /**
   * Whether the client build has the spans of `onTrace` of the loader. `'auto'` (the default)
   * turns them on when a script under `src/` imports `brumate/loader` or `brumate/static-loader`
   * and names `onTrace`, and always on the dev server; `true` and `false` apply to the dev server too. Set `true` when the entry that passes
   * `onTrace` is elsewhere, such as in a package, or `false` to leave the code out.
   */
  trace?: boolean | 'auto';
}

/** How many files a build reads or compiles at once, so a large project does not run out of file handles. */
const BATCH = 32;

/** Runs `run` for each item, one batch at a time. */
async function inBatches<T, R>(list: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < list.length; start += BATCH) {
    const batch: Promise<R>[] = [];
    for (const item of list.slice(start, start + BATCH)) {
      batch.push(run(item));
    }
    // oxlint-disable-next-line no-await-in-loop -- Each batch waits for the one before, to bound open files.
    results.push(...(await Promise.all(batch)));
  }
  return results;
}

/** `import 'virtual:brumate/start'` in the client entry starts the loader. */
const START = START_MODULE;
/**
 * On the dev server, a client entry that imports `start` from `brumate/loader` gets this module
 * in its place. It sets up the hot updates and the devtools around `start`.
 */
const DEV_START = 'virtual:brumate/dev-start';
/** Exports `load(id)`, which imports the client module of a component. */
const MANIFEST = 'virtual:brumate/manifest';
/** `virtual:brumate/bundle/<id>` imports the client modules of a root component and those it renders. */
const BUNDLE = 'virtual:brumate/bundle/';
/** `virtual:brumate/bundles` imports every bundle. Nothing loads it. See `manifest`. */
const BUNDLES = 'virtual:brumate/bundles';
/** Exports `functions` and `handle(request)` for server function calls. */
const SERVER = 'virtual:brumate/server';
/**
 * Sets the bundles of the client build as the default of each render in a server build. The
 * server version of each component imports it, so a server that calls `render()` itself names
 * the bundles of its pages too.
 */
const CLIENT_BUNDLES = 'virtual:brumate/client-bundles';

/** A script that names a route context, or exports all of `brumate/context`. */
const ROUTE_CONTEXTS =
  /\b(?:routeContext|navigationContext)\b|export\s*\*\s*from\s*['"]brumate\/context['"]/;

/** Exports `routes` and `handle(request, options)` for the files in the routes directory. */
const ROUTES = 'virtual:brumate/routes';
/** The entry of the server build that prerendering renders with. */
const PRERENDER_ENTRY = 'brumate-routes';

const CLIENT_QUERY = '?brumate-client';
const RENDER_QUERY = '?brumate-render';
const SERVER_QUERY = '?brumate-server';
/**
 * The query of the style module of a component in a build: its scoped CSS, as a CSS file that
 * Vite's CSS pipeline makes into the stylesheet of the chunk that imports it. `lang.css` makes
 * Vite treat it as CSS, as the style blocks of Vue and Svelte do.
 */
const STYLE_QUERY = '?brumate-style&lang.css';
/**
 * A style module ends with a rule that names it. The sheet of a chunk is the rules of its modules
 * after the CSS pipeline (urls, imports, PostCSS, minifier), so the text between two marks is the
 * CSS of one component, as the sheet has it. The build cuts the marks out of the sheets.
 */
const MARK = 'b-mark-';
const MARK_RULE = /\.(b-mark-[\w-]+)\s*\{\s*--b-mark:\s*\1\s*;?\s*\}\s*/g;
/** CSS files and languages that Vite's CSS pipeline handles. */
const CSS_FILE = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:$|\?)/;
/** The parameter of `STYLE_QUERY` that marks a style module. */
const STYLE_PARAM = 'brumate-style';
/** A `url()` in CSS, with its quote and its value. */
const CSS_URL = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
/** Exports `mount` from `brumate/testing`, with the loader of this project's client modules. */
const TESTING = 'virtual:brumate/testing';
/** The ID of the module of Vite's preload helper, which a client build gets from `preloadHelper`. */
const PRELOAD_HELPER = '\0vite/preload-helper.js';

/**
 * Vite's preload helper wraps every `import()` of a client build and preloads the scripts and
 * the stylesheets of the chunk. This one waits for the stylesheets only, so a lazy chunk shows
 * styled, and preloads the imports of the chunk. The scripts of a page come with the `Link`
 * headers of the server (see `hints`).
 */
function preloadHelper(base: string, relative: boolean): string {
  return [
    `export const __vitePreload = (load, deps, from) => {`,
    `  const links = [];`,
    `  for (const dep of deps || []) {`,
    `    const href = ${relative ? 'new URL(dep, from)' : `new URL(${JSON.stringify(base)} + dep, location.href)`}.href;`,
    `    const rel = dep.endsWith('.css') ? 'stylesheet' : 'modulepreload';`,
    `    let found = false;`,
    `    for (const link of document.getElementsByTagName('link')) {`,
    `      found ||= link.rel === rel && link.href === href;`,
    `    }`,
    `    if (!found) {`,
    `      const link = document.createElement('link');`,
    `      link.rel = rel;`,
    `      link.crossOrigin = '';`,
    `      link.href = href;`,
    `      document.head.appendChild(link);`,
    `      // A script loads along with the chunk, so only a stylesheet is waited for.`,
    `      if (rel === 'stylesheet') {`,
    `        links.push(new Promise((resolve, reject) => {`,
    `          link.onload = resolve;`,
    `          link.onerror = reject;`,
    `        }));`,
    `      }`,
    `    }`,
    `  }`,
    `  return Promise.all(links).then(load);`,
    `};`,
  ].join('\n');
}

/** The modules that every page loads early, in the client build. See `hints` of `handleRoute`. */
const HINTS_FILE = '.brumate/hints.json';

/** A bundle of a build, by its root: the component files that it holds. */
interface Bundle {
  /** The components with client code, whose client modules the bundle imports. */
  members: string[];
  /** The components with CSS, whose style modules the bundle imports, in render order. */
  styles: string[];
}

/** What `.brumate/hints.json` holds, from the client build, for the server build. */
interface ClientHints {
  /** The modules that every page loads early. */
  all: string[];
  /** The chunks and stylesheets of the bundle of each root component. */
  bundles: Record<string, string[]>;
  /** The chunk of each bundle, which the state records name. */
  chunks?: Record<string, string>;
  /** The stylesheets of each bundle, which the state records name too. */
  styles?: Record<string, string[]>;
  /** The components of each bundle. */
  members?: Record<string, string[]>;
  /** The stylesheets that hold the CSS of each component with CSS, for the links the server writes. */
  components?: Record<string, string[]>;
  /** The CSS text of each component with CSS, which the server writes inline in the pages that render it. */
  css?: Record<string, string>;
  /**
   * The stylesheets that hold the CSS of components only, by URL, and for each the components
   * with global rules. A page that renders those components has the sheet's rules inline already,
   * so it can load the sheet after the first paint.
   */
  deferred?: Record<string, string[]>;
}
/** The dev server answers the devtools panel about a component at this path. */
const INSPECT = '/__brumate/inspect';
/** Maps a position of a module that the browser ran to its source, for the Errors tab. */
const POSITION = '/__brumate/position';
/** The dev server sends the source of a file for the Errors tab of the devtools at this path. */
const SOURCE = '/__brumate/source';
/** The workbench of the dev server, which shows the components that depend only on their props. */
const WORKBENCH = '/__brumate/workbench';

/** What tells two lists of packages of components apart. */
function packagesKey(list: BrumatePackage[]): string {
  const rows: unknown[][] = [];
  for (const item of list) {
    rows.push([item.prefix, item.root, item.directories]);
  }
  return JSON.stringify(rows);
}

/** The names of a `noExternal` setting as a list. */
function toList(value: unknown): string[] {
  return Array.isArray(value) ? (value as string[]) : [];
}

/** Skips the `node_modules` and hidden directories of a package of components. */
function packageExclude(directory: string): boolean {
  return directory === 'node_modules' || directory.startsWith('.');
}

/** Turns a Node request into a web Request. The request signal aborts when the client leaves. */
function toWebRequest(request: IncomingMessage, response: ServerResponse): Request {
  const connection = request.socket as { encrypted?: boolean };
  const protocol = connection.encrypted ? 'https' : 'http';
  // The URL after Vite removed `base`, which the routes know nothing of.
  const target = request.url ?? '/';
  let url: URL;
  try {
    url = new URL(target, `${protocol}://${request.headers.host ?? 'localhost'}`);
  } catch {
    // A malformed Host header.
    url = new URL(target, `${protocol}://localhost`);
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    // HTTP/2 pseudo headers are not fields.
    if (value === undefined || name.startsWith(':')) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(name, item);
      }
    } else {
      headers.append(name, value);
    }
  }
  const controller = new AbortController();
  response.on('close', () => {
    if (!response.writableFinished) {
      controller.abort();
    }
  });
  const method = request.method ?? 'GET';
  const init: RequestInit & { duplex?: 'half' } = { method, headers, signal: controller.signal };
  if (method !== 'GET' && method !== 'HEAD') {
    // A stream, so a large upload is not held in memory.
    init.body = Readable.toWeb(request) as ReadableStream;
    init.duplex = 'half';
  }
  return new Request(url, init);
}

/** Sends a web Response as it streams. A client that leaves cancels the stream. */
async function sendWebResponse(
  answer: Response,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  // Each cookie stays a header of its own.
  const headers = toNodeHeaders(answer.headers);
  if (answer.statusText) {
    response.writeHead(answer.status, answer.statusText, headers);
  } else {
    response.writeHead(answer.status, headers);
  }
  if (!answer.body || request.method === 'HEAD') {
    await answer.body?.cancel();
    response.end();
    return;
  }
  // The pipeline destroys the response when the stream fails, and the stream when the client leaves.
  await pipeline(Readable.fromWeb(answer.body as never), response);
}

/** Reads a request body as bytes, so files in form data stay intact. */
async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/** What decides whether an edit of a component can update a page without a reload. */
interface Shape {
  /**
   * The parts of the output that a page in the browser depends on: the
   * client entry with its update table, the slots of each scope, and the
   * markup. When they stay the same, the page keeps working with new code.
   */
  layout: string;
  css: string;
  /** The code of the client parts, which the page loads again when it changes. */
  code: string;
  /** The names of the slots of each scope, by its ID in the component. */
  slots: Record<number, string[]>;
  /** The names of the signals, whose values stay when the markup changes. */
  signals: string[];
}

/** Removes the scripts, styles and event handlers of a file, which leaves the markup of its page. */
function getMarkup(result: CompileResult): string {
  const { file } = result;
  const ranges: { start: number; end: number }[] = [
    ...(file.instanceScript ? [file.instanceScript] : []),
    ...(file.moduleScript ? [file.moduleScript] : []),
    ...file.styles,
    ...file.blockStyles,
  ];
  forEachNode(file.children, (node) => {
    if ('body' in node && node.body && 'script' in node.body && node.body.script) {
      ranges.push(node.body.script);
    }
    // The code of an event handler is not in the page, which only names the handler.
    if ('attributes' in node) {
      for (const attribute of node.attributes) {
        if (attribute.kind === 'event') {
          ranges.push(attribute.handler);
        }
      }
    }
  });
  let markup = '';
  let position = 0;
  for (const range of ranges.toSorted((a, b) => a.start - b.start)) {
    markup += file.source.slice(position, range.start);
    position = Math.max(position, range.end);
  }
  return markup + file.source.slice(position);
}

function getShape(result: CompileResult): Shape {
  const labels: string[] = [];
  const slots: Record<number, string[]> = {};
  const signals: string[] = [];
  for (const layout of result.plan.scopes.values()) {
    const names: string[] = [];
    for (const slot of layout.slots) {
      names.push(slot.name);
      if (slot.kind === 'signal') {
        signals.push(slot.name);
      }
    }
    labels.push(`${layout.scope.id}:${names.join(',')}`);
    slots[layout.scope.id] = names;
  }
  return {
    layout: JSON.stringify([result.table, labels, getMarkup(result)]),
    css: result.css,
    // The entry of a small component holds its code too.
    code: JSON.stringify([result.client, result.parts]),
    slots,
    signals,
  };
}

/** What Vitest passes to `configureVitest`, the part that this plugin uses. */
interface VitestContext {
  defineCacheKeyGenerator?: (generate: CacheKeyGenerator) => void;
  experimental_defineCacheKeyGenerator?: (generate: CacheKeyGenerator) => void;
}

/** Makes a part of Vitest's cache key of a module, or returns false to keep it out of the cache. */
type CacheKeyGenerator = (context: { id: string }) => string | false;

/**
 * The cache key of a module for Vitest: the hash of this build of brumate. A component is never
 * cached, because its code depends on other files, such as the `.brm.ts` modules that it calls
 * and the props that other components pass it. A key of its own source would go stale.
 */
function cacheKey({ id }: { id: string }): string | false {
  return id.split('?')[0]!.endsWith('.brm') ? false : buildFingerprint();
}

let fingerprint: string | undefined;

/**
 * A hash of the code of this build of brumate. A new build can compile the
 * same `.brm` file to other code, so the hash is part of Vitest's cache key.
 */
function buildFingerprint(): string {
  if (fingerprint === undefined) {
    const digest = createHash('sha1');
    function visit(directory: string): void {
      for (const entry of readdirSync(directory, { withFileTypes: true }).toSorted((a, b) =>
        a.name < b.name ? -1 : 1,
      )) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          visit(file);
        } else if (/\.[jt]s$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
          digest.update(entry.name).update(readFileSync(file));
        }
      }
    }
    visit(path.dirname(fileURLToPath(import.meta.url)));
    fingerprint = digest.digest('hex').slice(0, 16);
  }
  return fingerprint;
}

/** The Vite plugin for `.brm` files. */
export default function brumate(options: BrumateOptions = {}): Plugin {
  const rpc = options.rpc ?? '/_brumate';
  /** The entry middleware, when the app has one. */
  function middlewareFile(): string | undefined {
    if (options.middleware === false) {
      return undefined;
    }
    const file = normalizePath(path.resolve(root, options.middleware ?? 'src/middleware.ts'));
    if (!existsSync(file)) {
      if (options.middleware !== undefined) {
        throw new Error(`The middleware file ${options.middleware} does not exist`);
      }
      return undefined;
    }
    return file;
  }
  /** The serial entry, when the app has one. */
  function serialFile(): string | undefined {
    if (options.serial === false) {
      return undefined;
    }
    const file = normalizePath(path.resolve(root, options.serial ?? 'src/serial.ts'));
    if (!existsSync(file)) {
      if (options.serial !== undefined) {
        throw new Error(`The serial entry ${options.serial} does not exist`);
      }
      return undefined;
    }
    return file;
  }
  /** The classes that the plugins of the serial entry send, read from its `instanceof` checks. */
  let serialRead: { source: string; classes: string[] } | undefined;
  function serialClasses(): string[] {
    const file = serialFile();
    if (!file) {
      return [];
    }
    const source = readFileSync(file, 'utf8');
    if (serialRead?.source !== source) {
      const { program } = parseSync(file, source, { lang: 'ts' });
      serialRead = { source, classes: entryClasses(program as oxc.Node) };
    }
    return serialRead.classes;
  }
  /** The lines that give the server the serial entry, before anything is written or read. */
  function serialImports(): string[] {
    const file = serialFile();
    return file
      ? [
          `import * as $$serial from ${JSON.stringify(file)};`,
          "import { useSerialEntry } from 'brumate/server';",
          'useSerialEntry($$serial);',
        ]
      : [];
  }
  /** The file of environment variables, when the app has one. */
  function envFile(): string | undefined {
    if (options.env === false) {
      return undefined;
    }
    const file = normalizePath(path.resolve(root, options.env ?? 'src/env.ts'));
    if (!existsSync(file)) {
      if (options.env !== undefined) {
        throw new Error(`The env file ${options.env} does not exist`);
      }
      return undefined;
    }
    return file;
  }
  /** The names of the server variables, read from the env file, by its source. */
  let envKeys: { source: string; server: string[] } | undefined;
  function serverEnvKeys(): string[] | undefined {
    const file = envFile();
    if (!file) {
      return undefined;
    }
    const source = readFileSync(file, 'utf8');
    if (envKeys?.source !== source) {
      envKeys = { source, server: parseEnvFile(source, file).server };
    }
    return envKeys.server;
  }
  const exclude = options.exclude ?? defaultExclude;
  let root = process.cwd();
  let outDir = '';
  /** The ID of the build, for skew protection. Undefined on the dev server. */
  let buildId: string | undefined;
  let base = '/';
  /** Whether a build writes URLs that need the URL of the importing chunk to resolve. */
  let relativeUrls = false;
  /**
   * Whether the project sets a relative base. Vite resolves it to "/" in a server build, so
   * `relativeUrls` is false there, but the server must still match the client build.
   */
  let relativeBase = false;
  let isSsrBuild = false;
  let isServe = false;
  /** The resolved config, for the CSS pipeline of the inline styles. */
  let resolvedConfig: ResolvedConfig | undefined;
  /** The dev server, which resolves the client entry. */
  let devServer: ViteDevServer | undefined;
  /** Component IDs to absolute file paths. */
  const files = new Map<string, string>();
  const compiled = new Map<string, { source: string; result: CompileResult }>();
  /** Files that a component depends on, such as SCSS that it imports or modules that it calls into, with the components. */
  const dependents = new Map<string, Set<string>>();
  /** What the browser has of each component, from its last compile. See `getShape`. */
  const shapes = new Map<string, Shape>();
  /** The props that parents can change, by absolute file path. */
  let liveProps = new Map<string, Set<string>>();
  /** The `#defer` blocks that a component of another file renders in the browser, by file. */
  let browserDefers = new Map<string, BrowserDefer[]>();
  /** The names of the server functions that the app refreshes, or undefined before the first scan. */
  let refreshed: Set<string> | undefined;

  /** The dependencies of the app that ship `.brm` files. See `packages.ts`. */
  let packages: BrumatePackage[] = [];
  /** Installed packages with a `bridge`, which are not packages of components, and their files. */
  let bridgePackages: (BridgePackage & { files: string[] })[] = [];

  // The ID is computed from the path relative to the root, so it is the same on every machine.
  function relative(file: string): string {
    return normalizePath(path.relative(root, file));
  }
  /**
   * The name of a file, which its IDs come from: its path relative to the root,
   * or for a file of a package, the name of the package and its path in it.
   */
  function getFileName(file: string): string {
    let normalized = normalizePath(file);
    let owner = findPackage(packages, normalized);
    // With `resolve.preserveSymlinks`, Vite names a file of a package by its link.
    if (!owner && normalized.includes('/node_modules/') && existsSync(normalized)) {
      normalized = normalizePath(realpathSync(normalized));
      owner = findPackage(packages, normalized);
    }
    return owner ? packageFileName(owner, normalized) : relative(file);
  }
  /** Files of server functions: scripts whose first statement is `'use server'`, by ID. */
  const serverFiles = new Map<string, string>();
  /** The script files with a `bridge`, by the ID of their module. The browser loads them by it. */
  const bridgeFiles = new Map<string, string>();
  /** The scripts of the app, when it uses packages of components. */
  let appScripts: string[] = [];
  /** The ID of a function that a component imports from a 'use server' file, by a relative path. */
  function serverImport(importer: string, specifier: string, name: string): string | undefined {
    // A package of components can export a file of server functions.
    if (!specifier.startsWith('.')) {
      const file = findPackageServerFile(packages, importer, specifier);
      return file ? functionId(serverFileId(file), name, !isServe) : undefined;
    }
    const stem = path.resolve(path.dirname(importer), specifier);
    const candidates = [stem];
    for (const extension of ['.ts', '.tsx', '.js', '.mjs']) {
      candidates.push(stem + extension);
    }
    let found: string | undefined;
    for (const candidate of candidates) {
      if (
        isScriptFile(candidate) &&
        existsSync(candidate) &&
        hasUseServer(readFileSync(candidate, 'utf8'))
      ) {
        found = candidate;
        break;
      }
    }
    return found && functionId(serverFileId(normalizePath(found)), name, !isServe);
  }

  function bridgeId(file: string): string {
    // The name of the file as the components have it, with no path of this machine. An installed
    // package that is not a package of components is named by its name and the path in it.
    let normalized = normalizePath(file);
    if (
      bridgePackages.length > 0 &&
      normalized.includes('/node_modules/') &&
      existsSync(normalized)
    ) {
      normalized = normalizePath(realpathSync(normalized));
    }
    for (const item of bridgePackages) {
      if (normalized.startsWith(`${item.root}/`)) {
        return bridgeModuleId(`${item.name}/${normalized.slice(item.root.length + 1)}`);
      }
    }
    return bridgeModuleId(getFileName(file));
  }
  function serverFileId(file: string): string {
    return `${path.basename(file).replace(/\.[^.]+$/, '')}_${hash(getFileName(file))}`;
  }
  function componentId(file: string): string {
    const filename = getFileName(file);
    return `${getComponentName(filename)}_${hash(filename)}`;
  }

  async function scan(): Promise<void> {
    const directories: string[] = [];
    for (const item of packages) {
      for (const directory of item.directories) {
        if (existsSync(directory)) {
          directories.push(directory);
        }
      }
    }
    // A package inside the root, such as one of a workspace, is found once, as a package.
    function ownFile(file: string): boolean {
      return !findPackage(packages, file);
    }
    const searches = [findFiles(root, exclude), findServerFiles(root, exclude)];
    // Bridges of the app, and of packages that are outside the root.
    const bridged = Promise.all([
      findBridgeFiles(root, exclude),
      ...directories.map((directory) => findBridgeFiles(directory, packageExclude)),
    ]);
    for (const directory of directories) {
      searches.push(
        findFiles(directory, packageExclude),
        findServerFiles(directory, packageExclude),
      );
    }
    const [own, ownServer, ...found] = await Promise.all(searches);
    // The scripts of the app, which can import files of packages.
    // The list is assigned once, after the search, so a lookup during the search sees the last one.
    const scripts: string[] = [];
    if (packages.length > 0) {
      for (const file of await findScripts(root, exclude)) {
        if (ownFile(file)) {
          scripts.push(file);
        }
      }
    }
    appScripts = scripts;
    files.clear();
    serverFiles.clear();
    bridgeFiles.clear();
    for (const list of await bridged) {
      for (const file of list) {
        bridgeFiles.set(bridgeId(file), file);
      }
    }
    for (const item of bridgePackages) {
      for (const file of item.files) {
        bridgeFiles.set(bridgeId(file), file);
      }
    }
    for (const file of own!) {
      if (ownFile(file)) {
        files.set(componentId(file), file);
      }
    }
    for (const file of ownServer!) {
      if (ownFile(file)) {
        serverFiles.set(serverFileId(file), file);
      }
    }
    for (const [index, list] of found.entries()) {
      for (const file of list) {
        if (index % 2 === 0) {
          files.set(componentId(file), file);
        } else {
          serverFiles.set(serverFileId(file), file);
        }
      }
    }
    try {
      await analyze();
    } finally {
      // A list of the workbench made while the scan ran has the files from before it.
      workbenchList = undefined;
    }
  }

  /**
   * The files of packages that the app reaches through its imports. A server
   * function of a package becomes an endpoint of the app only when the app
   * reaches its file, so installing a package does not expose all of them.
   */
  function reachable(): Set<string> {
    const roots: string[] = [];
    for (const file of files.values()) {
      if (!findPackage(packages, file)) {
        roots.push(file);
      }
    }
    return reachableFiles(packages, [...roots, ...appScripts], (file) => {
      try {
        return readFileSync(file, 'utf8');
      } catch {
        return undefined;
      }
    });
  }
  /** The files of packages in the last server registry. */
  let registered = new Set<string>();

  /** Resolves a `.brm` file that a component imports: next to it, or from a package of components. */
  function resolveComponent(specifier: string, importer: string): string | undefined {
    return (
      resolveRelative(specifier, importer) ??
      (specifier.endsWith('.brm')
        ? resolveComponentPackage(packages, specifier, importer)
        : undefined)
    );
  }

  // Props are analyzed across the project, so a change to one file can change the output of others.
  async function analyze(): Promise<void> {
    const list = [...files.values()];
    const contents = await inBatches(list, (file) => readFile(file, 'utf8'));
    const sources = new Map<string, string>();
    for (const [index, file] of list.entries()) {
      sources.set(file, contents[index]!);
    }
    const props = analyzeProjectProps(sources, resolveComponent);
    liveProps = new Map();
    for (const [file, names] of props) {
      liveProps.set(file, new Set(names.keys()));
    }
    browserDefers = analyzeProjectDefers(sources, resolveComponent, props);
    // The server functions that the app refreshes, from its components and its scripts.
    const scripts = await findScripts(root, exclude);
    const scriptSources = await inBatches(
      [...new Set([...scripts, ...serverFiles.values()])],
      (file) => readFile(file, 'utf8').catch(() => ''),
    );
    refreshed = refreshedNames([...contents, ...scriptSources]);
    compiled.clear();
  }

  /** The features of the core that the components of the build use, once for each build. */
  let builtFeatures: Promise<Features> | undefined;
  /** The files that `builtFeatures` counted, and the features it found. */
  let counted = new Set<string>();
  let traceBrowser: Promise<boolean> | undefined;
  /** Whether the client code has the spans of the browser, from the option and the scan of `src/`. */
  async function resolveTrace(context: { warn: (message: string) => void }): Promise<boolean> {
    if (options.trace !== undefined && options.trace !== 'auto') {
      return options.trace;
    }
    if (isServe) {
      return true;
    }
    const found = await usesBrowserTrace(path.join(root, 'src'), middlewareFile());
    if (!found.on && found.hints.length > 0) {
      context.warn(
        `${found.hints.join(', ')} names onTrace, but no script that imports brumate/loader does, so the build leaves the spans of the browser out. Set \`trace: true\` in the brumate plugin options if the loader starts elsewhere.`,
      );
    }
    return found.on;
  }
  let knownFeatures: Features | undefined;
  /** The components that the client build loaded. */
  const loadedComponents = new Set<string>();
  function buildFeatures(): Promise<Features> {
    return (builtFeatures ??= (async () => {
      const seen = new Set<string>();
      const all: Features[] = [];
      // The files of the scan, and the components they import from outside it, such as a file
      // of a sibling folder or of a package with no `brumate` field.
      async function visit(file: string): Promise<void> {
        if (seen.has(file)) {
          return;
        }
        seen.add(file);
        const { result } = await compileFile(file);
        all.push(getFeatures(result));
        const imported: string[] = [];
        for (const specifier of importedComponents(result.file)) {
          const target = resolveComponent(specifier, file);
          if (target !== undefined && existsSync(target)) {
            imported.push(target);
          }
        }
        await inBatches(imported, visit);
      }
      await inBatches([...files.values()], visit);
      const features = joinFeatures(all);
      // Client navigation inserts the pages that it loads, and a route with `_loading.brm`
      // streams its body after the page.
      let loading = false;
      for (const file of seen) {
        if (path.basename(file) === '_loading.brm') {
          loading = true;
          break;
        }
      }
      features.streams ||= loading;
      features.lateMarkup ||= options.navigate !== false || loading;
      // The page state holds a bridged store, which is a store.
      features.bridges ||= bridgeFiles.size > 0;
      features.stores ||= features.bridges;
      // Client navigation writes the route and its own state into the page.
      features.routes ||= options.navigate !== false;
      // A script can pass a route context on under another name, which the compiled output of
      // a component never shows, so any script of the app or of a package it reaches counts.
      if (!features.routes) {
        const own = path
          .resolve(import.meta.dirname, '..')
          .split(path.sep)
          .join('/');
        // The runtime of brumate names the contexts itself.
        const scripts: string[] = [];
        for (const file of new Set([...(await findScripts(root, exclude)), ...reachable()])) {
          if (!file.startsWith(`${own}/dist/`) && !file.startsWith(`${own}/src/`)) {
            scripts.push(file);
          }
        }
        const texts = await inBatches(scripts, (file) => readFile(file, 'utf8').catch(() => ''));
        for (const text of texts) {
          if (ROUTE_CONTEXTS.test(text)) {
            features.routes = true;
            break;
          }
        }
      }
      counted = seen;
      knownFeatures = features;
      return features;
    })());
  }

  /** The options of the compile of a file. */
  function compileOptions(file: string): CompileOptions {
    return {
      filename: getFileName(file),
      liveProps: liveProps.get(file),
      browserDefers: browserDefers.get(file),
      refreshed,
      path: file,
      merge: options.merge ?? DEFAULT_MERGE,
      a11y: options.a11y,
      // A build does not show the names of server functions in their IDs.
      hideNames: !isServe,
      // A build serves the CSS as a style module, which the bundles import (`STYLE_QUERY`).
      styleFiles: styleFiles(),
      sendableClasses: serialClasses(),
      serverImport: (specifier, name) => serverImport(file, specifier, name),
      // A module of reactive logic can come from a package of components.
      resolveModule: (specifier, importer) => {
        const local = resolveFromDisk(specifier, importer);
        const found =
          local === undefined ? resolveComponentPackage(packages, specifier, importer) : undefined;
        return found ? { path: found, source: readFileSync(found, 'utf8') } : local;
      },
    };
  }

  /** The files that the CSS of each component imports, from the CSS pipeline. */
  const cssImports = new Map<string, Set<string>>();
  /** Adds a file to the watcher of the dev server, once the server exists. */
  let watchFile: ((file: string) => void) | undefined;
  const unwatched = new Set<string>();

  /** A file that a component's CSS imports changes the component, as a style import does. */
  function watchDependency(dependency: string, importer: string): void {
    if (!dependents.has(dependency)) {
      dependents.set(dependency, new Set());
    }
    dependents.get(dependency)!.add(importer);
    if (!isServe) {
      return;
    }
    if (watchFile) {
      watchFile(dependency);
    } else {
      unwatched.add(dependency);
    }
  }

  /**
   * The dev server serves files by path, so a relative `url()` in the CSS of a component, which
   * the page would resolve against its own URL, names the file in the root or in `/@fs/`.
   */
  function devUrls(css: string, file: string): string {
    const prefix = resolvedConfig?.base.startsWith('/') ? resolvedConfig.base : '/';
    return css.replace(CSS_URL, (match, quote: string, value: string) => {
      if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(value) || value.includes('${')) {
        return match;
      }
      const [location = ''] = value.split(/[?#]/, 1);
      const absolute = normalizePath(path.resolve(path.dirname(file), location));
      if (!existsSync(absolute)) {
        return match;
      }
      const inside = absolute.startsWith(`${normalizePath(root)}/`);
      const url = inside
        ? `${prefix}${path.posix.relative(normalizePath(root), absolute)}`
        : `/@fs${absolute}`;
      return `url(${quote}${url}${value.slice(location.length)}${quote})`;
    });
  }

  // The entry, the parts and the render module of a file come from one compile.
  async function compileFile(file: string): Promise<{ source: string; result: CompileResult }> {
    const source = await readFile(file, 'utf8');
    let cached = compiled.get(file);
    if (cached?.source !== source) {
      let result = compile(source, compileOptions(file));
      // The CSS stays inline in the dev server and with a relative base, so it takes Vite's CSS
      // pipeline here. A build with style modules gets it from Vite's CSS plugin.
      if (result.css && !styleFiles() && resolvedConfig) {
        const input = isServe ? devUrls(result.css, file) : result.css;
        const piped = await preprocessCSS(input, `${file}?brumate-inline&lang.css`, resolvedConfig);
        // A change to a file that the CSS imports compiles the component again.
        const imports = new Set<string>();
        for (const dependency of piped.deps ?? []) {
          const normalized = normalizePath(dependency);
          if (normalized !== normalizePath(file)) {
            imports.add(normalized);
            watchDependency(normalized, file);
          }
        }
        cssImports.set(file, imports);
        if (piped.code !== result.css) {
          result = compile(source, { ...compileOptions(file), css: piped.code });
        }
      }
      cached = { source, result };
      compiled.set(file, cached);
      shapes.set(file, getShape(cached.result));
    }
    return cached;
  }

  /** The compiles whose imports were checked for the env file. */
  const envChecked = new WeakSet<CompileResult>();
  /**
   * Compiles a component again with the server variables of the env file,
   * when one of its imports resolves to it, by any specifier, such as an
   * alias. The compile fails when code that runs in the browser reads one.
   */
  async function checkEnvReads(
    file: string,
    { source, result }: { source: string; result: CompileResult },
    resolve: (specifier: string, importer: string) => Promise<{ id: string } | null>,
  ): Promise<void> {
    const env = envFile();
    if (!env || envChecked.has(result)) {
      return;
    }
    const specifiers = new Set<string>();
    for (const declaration of result.plan.graph.model.declarations) {
      if (declaration.imported) {
        specifiers.add(declaration.imported.source);
      }
    }
    const pending: Promise<string | undefined>[] = [];
    for (const specifier of specifiers) {
      pending.push(
        (async () => {
          const found = await resolve(specifier, file);
          return found?.id.split('?')[0] === env ? specifier : undefined;
        })(),
      );
    }
    const imports = new Set<string>();
    for (const specifier of await Promise.all(pending)) {
      if (specifier !== undefined) {
        imports.add(specifier);
      }
    }
    if (imports.size > 0) {
      const server = serverEnvKeys() ?? [];
      compile(source, {
        ...compileOptions(file),
        envImport: (specifier) => (imports.has(specifier) ? server : undefined),
      });
    }
    envChecked.add(result);
  }

  /** The components that a component imports, by file. */
  async function componentImports(file: string): Promise<string[]> {
    const { result } = await compileFile(file);
    const found: string[] = [];
    for (const declaration of result.plan.graph.model.declarations) {
      const source = declaration.imported?.source;
      const target = source?.endsWith('.brm') ? resolveComponent(source, file) : undefined;
      if (target !== undefined) {
        found.push(target);
      }
    }
    return found;
  }

  /**
   * The bundles of a build: for each component that no other component imports, such as a
   * route or a page, the components with client code that it can render (`members`), and the
   * components with CSS that it can render (`styles`), whose style modules it imports. The page
   * loads the bundles of its roots at once, as one chunk each, so its code comes in one request,
   * and links to their stylesheets. Components that only import each other get a bundle too.
   */
  async function bundles(
    kept: Set<string>,
    styled = new Set<string>(),
  ): Promise<Map<string, Bundle>> {
    const imports = new Map<string, string[]>();
    await inBatches([...files.values()], async (file) => {
      try {
        imports.set(file, await componentImports(file));
      } catch {
        imports.set(file, []);
      }
    });
    const imported = new Set<string>();
    for (const targets of imports.values()) {
      for (const target of targets) {
        imported.add(target);
      }
    }
    const result = new Map<string, Bundle>();
    // The components that a bundle holds so far.
    const reached = new Set<string>();
    function addRoot(id: string, file: string): void {
      const seen = new Set<string>();
      function walk(current: string): void {
        if (seen.has(current)) {
          return;
        }
        seen.add(current);
        reached.add(current);
        for (const next of imports.get(current) ?? []) {
          walk(next);
        }
      }
      walk(file);
      // The walk adds a component before those it renders, so a stylesheet comes before
      // those of its children, as the first instances of a page do.
      const members: string[] = [];
      const styles: string[] = [];
      for (const member of seen) {
        if (kept.has(member)) {
          members.push(member);
        }
        if (styled.has(member)) {
          styles.push(member);
        }
      }
      if (members.length > 0 || styles.length > 0) {
        result.set(id, { members, styles });
      }
    }
    for (const [id, file] of files) {
      if (!imported.has(file)) {
        addRoot(id, file);
      }
    }
    // Components that import each other, with no other component that imports them, have no
    // root of their own, so the first of them is the root of their bundle.
    for (const [id, file] of files) {
      if (!reached.has(file) && (kept.has(file) || styled.has(file))) {
        addRoot(id, file);
      }
    }
    return result;
  }

  /** The bundles of this build, which `buildStart` forgets. */
  let builtBundles: Promise<Map<string, Bundle>> | undefined;

  /**
   * The bundles of a build, from the components with client code and, when the CSS is in style
   * modules, those with CSS. Computed once per build: the manifest and every bundle module read it.
   */
  function buildBundles(): Promise<Map<string, Bundle>> {
    builtBundles ??= findBundles();
    return builtBundles;
  }

  async function findBundles(): Promise<Map<string, Bundle>> {
    const list = [...files.values()];
    const results = await inBatches(list, async (file) => (await compileFile(file)).result);
    const kept = new Set<string>();
    const styled = new Set<string>();
    for (const [index, file] of list.entries()) {
      if (results[index]!.clientCode) {
        kept.add(file);
      }
      if (styleFiles() && results[index]!.css) {
        styled.add(file);
      }
    }
    return bundles(kept, styled);
  }

  /** Whether the CSS of components is in style modules (`STYLE_QUERY`) instead of their modules. */
  function styleFiles(): boolean {
    // A relative base keeps the inline stylesheets: the server could not link to an asset from a
    // page at any depth.
    return !isServe && !relativeUrls && !relativeBase;
  }

  /** The ID of each component file. */
  function findComponentId(file: string): string | undefined {
    for (const [id, other] of files) {
      if (other === file) {
        return id;
      }
    }
    return undefined;
  }

  /** A bundle module: the client modules of a root component and of those it renders. */
  async function bundleModule(root: string): Promise<string> {
    const bundle = (await buildBundles()).get(root);
    const members = bundle?.members ?? [];
    // The style modules come first, in the order of the bundle, so the stylesheet of the chunk
    // has the CSS of each component before that of the components it renders.
    const styles: string[] = [];
    for (const file of bundle?.styles ?? []) {
      styles.push(`import ${JSON.stringify(`${file}${STYLE_QUERY}`)};`);
    }
    // Each module is a plain object of its exports. A namespace object, from `import * as`,
    // would make the bundler write a getter for each export.
    const imports: string[] = [];
    const objects: string[] = [];
    for (const [index, file] of members.entries()) {
      const { result } = await compileFile(file);
      const codes = [result.client];
      for (const [name, code] of Object.entries(result.parts)) {
        if (name !== 'shared') {
          codes.push(code);
        }
      }
      const names = exportNames(codes);
      const aliased: string[] = [];
      const fields: string[] = [];
      for (const name of names) {
        aliased.push(`${name} as $$c${index}_${name}`);
        fields.push(`${name}: $$c${index}_${name}`);
      }
      imports.push(
        `import { ${aliased.join(', ')} } from ${JSON.stringify(`${file}${CLIENT_QUERY}`)};`,
      );
      objects.push(`  ${JSON.stringify(findComponentId(file))}: { ${fields.join(', ')} },`);
    }
    return [...styles, ...imports, 'export const modules = {', ...objects, '};'].join('\n');
  }

  /** The marks of the style modules, by mark, to the ID of their component. */
  const marks = new Map<string, string>();
  /** The CSS of each component and the sheets that load late, from the last client bundle. */
  let cut: { css: Record<string, string>; deferred: Record<string, string[]> } = {
    css: {},
    deferred: {},
  };

  /** True when a component's CSS has a rule that is not scoped to the component. */
  async function hasGlobalRules(file: string): Promise<boolean> {
    const found: { value: boolean } = { value: false };
    parseCSS((await compileFile(file)).result.css).walkRules((rule) => {
      const parent = rule.parent;
      if (parent?.type === 'atrule' && /keyframes$/i.test((parent as { name: string }).name)) {
        return;
      }
      if (!rule.selector.includes('[b-c-')) {
        found.value = true;
      }
    });
    // The rules of an `@import` are inlined after the scoping, so they apply to every page.
    parseCSS((await compileFile(file)).result.css).walkAtRules('import', () => {
      found.value = true;
    });
    return found.value;
  }

  /**
   * Cuts the marks out of the sheets of the chunks, and returns the CSS text of each component, as
   * its sheet has it, and the sheets that hold the CSS of components only.
   */
  async function cutMarks(
    chunks: Map<string, { moduleIds: string[]; viteMetadata?: { importedCss: Set<string> } }>,
    bundle: Record<string, { type: string; source?: unknown }>,
  ): Promise<{ css: Record<string, string>; deferred: Record<string, string[]> }> {
    const css: Record<string, string> = {};
    const deferred: Record<string, string[]> = {};
    for (const chunk of chunks.values()) {
      const sheets = chunk.viteMetadata?.importedCss;
      if (!sheets || sheets.size === 0) {
        continue;
      }
      const styled: string[] = [];
      let other = false;
      for (const moduleId of chunk.moduleIds) {
        if (moduleId.endsWith(STYLE_QUERY)) {
          styled.push(moduleId.slice(0, -STYLE_QUERY.length));
        } else if (CSS_FILE.test(moduleId)) {
          other = true;
        }
      }
      if (styled.length === 0) {
        continue;
      }
      for (const name of sheets) {
        const asset = bundle[name];
        if (asset?.type !== 'asset') {
          continue;
        }
        const text = String(asset.source);
        const found: [string, string][] = [];
        const order: string[] = [];
        let rest = '';
        let position = 0;
        for (const match of text.matchAll(MARK_RULE)) {
          const id = marks.get(match[1]!);
          if (id !== undefined) {
            found.push([id, text.slice(position, match.index)]);
            order.push(id);
          }
          rest += text.slice(position, match.index);
          position = match.index + match[0].length;
        }
        rest += text.slice(position);
        // The sheet leaves without marks. Rollup writes it, and the plugins after this one see it.
        asset.source = rest;
        // A sheet that lost a mark, or has them out of the order of the modules, gives its
        // components no inline CSS, and stays a blocking link.
        const expected = styled.map((file) => componentId(file));
        if (order.length !== expected.length || order.some((id, index) => id !== expected[index])) {
          continue;
        }
        const globals: string[] = [];
        for (const [id, rules] of found) {
          css[id] = rules;
          const file = files.get(id);
          if (file !== undefined && (await hasGlobalRules(file))) {
            globals.push(id);
          }
        }
        if (!other && sheets.size === 1) {
          deferred[`${base}${name}`] = globals;
        }
      }
    }
    return { css, deferred };
  }

  /** The hints of the client build of this process, for a server build that follows it. */
  let builtHints: ClientHints | undefined;
  /** Whether the plugin turned the manifest of the client build on, which the project did not ask for. */
  let ownManifest = false;
  /** The config of the build that wrote `builtHints`, so a later build of another config does not use it. */
  let builtIn: ResolvedConfig | undefined;
  /** The server environments that started, and those that finished, since the client built. */
  const startedServers = new Set<string>();
  const closedServers = new Set<string>();
  /** Whether the project has Nitro, which serves the files of the client before the entry. */
  let usesNitro = false;
  /** Where a build of several environments writes the pages that need the server, for Nitro to bundle. */
  let shellsId = `${process.pid}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  /** A directory for each build, so builds from one package root at the same time do not share one. */
  function shellDirectory(appRoot: string): string {
    return path.resolve(appRoot, 'node_modules/.brumate/shells', shellsId);
  }
  /** Removes the shells of this build, and the directories that older builds left behind. */
  function clearShells(appRoot: string): void {
    const parent = path.resolve(appRoot, 'node_modules/.brumate/shells');
    rmSync(shellDirectory(appRoot), { recursive: true, force: true });
    if (!existsSync(parent)) {
      return;
    }
    const day = 24 * 60 * 60 * 1000;
    for (const name of readdirSync(parent)) {
      const old = path.join(parent, name);
      if (Date.now() - statSync(old).mtimeMs > day) {
        rmSync(old, { recursive: true, force: true });
      }
    }
  }
  /** The environments that skipped prerendering, which the build said once. */
  const skippedPrerender = new Set<string>();
  /**
   * Whether the pages of a build of several environments can render in Node: Nitro, or a server
   * environment with no worker condition. The build imports its bundle to render them.
   */
  function rendersInNode(environment: {
    config: { webCompatible?: boolean; resolve: { conditions?: string[] } };
  }): boolean {
    if (usesNitro) {
      return true;
    }
    const conditions = environment.config.resolve.conditions ?? [];
    for (const name of ['workerd', 'worker', 'edge-light', 'deno']) {
      if (conditions.includes(name)) {
        return false;
      }
    }
    return environment.config.webCompatible !== true;
  }
  /** The server environments of this build that got the route handler as an entry, to prerender with. */
  const prerenderEntries = new Set<string>();

  /** The IDs of the components in each bundle of the client build, by root, for `hints.json`. */
  const bundleMembers = new Map<string, string[]>();
  /** The roots whose bundles hold style modules and no client code, by component ID. */
  const styleRoots = new Set<string>();

  /** `bridges`: the loaders of the modules with a `bridge`, by module ID. */
  function bridgeLoaders(): string {
    const lines: string[] = ['const bridges = {'];
    for (const [id, file] of bridgeFiles) {
      lines.push(`  ${JSON.stringify(id)}: () => import(${JSON.stringify(file)}),`);
    }
    lines.push('};');
    return lines.join('\n');
  }

  async function manifest(): Promise<string> {
    const list = [...files];
    // A build leaves out the components that have no client code. The core treats a
    // component that `load` does not know as one with nothing to update. The dev server
    // keeps every component, because an edit can give one client code.
    const needed = await inBatches(
      list,
      async ([, file]) => isServe || (await compileFile(file)).result.clientCode,
    );
    const kept: [string, string][] = [];
    for (const [index, entry] of list.entries()) {
      if (needed[index]) {
        kept.push(entry);
      }
    }
    if (!isServe) {
      // A build loads code by bundles of roots, so each component's code is in the chunk of
      // the page instead of a chunk of its own.
      const groups = await buildBundles();
      bundleMembers.clear();
      styleRoots.clear();
      for (const [root, { members }] of groups) {
        // A bundle of style modules only has no code to load: the page links to its stylesheet.
        if (members.length === 0) {
          styleRoots.add(root);
          continue;
        }
        const ids: string[] = [];
        for (const member of members) {
          const id = findComponentId(member);
          if (id !== undefined) {
            ids.push(id);
          }
        }
        bundleMembers.set(root, ids);
      }
      // The server names the bundles of each page in its state records, as `b-load`, so the
      // entry has no table of them.
      if (bridgeFiles.size > 0) {
        // A bridge's module loads by its own ID, as a bundle does by a component's.
        return [
          "import { load as loadBundle } from 'brumate/bundles';",
          bridgeLoaders(),
          'export function load(id) {',
          '  return bridges[id] ? bridges[id]() : loadBundle(id);',
          '}',
          `load.all = () => import(${JSON.stringify(BUNDLES)});`,
        ].join('\n');
      }
      return [
        "import { load } from 'brumate/bundles';",
        // The `import()` of each bundle is in a chunk that nothing loads, so the build makes a
        // chunk of each bundle, which loads after this one and shares its modules, such as the
        // preload helper. An entry of its own would get them in another chunk. The write keeps
        // it in the build when the entry imports `load` only.
        `load.all = () => import(${JSON.stringify(BUNDLES)});`,
        'export { load };',
      ].join('\n');
    }
    const entries: string[] = [];
    for (const [id, file] of kept) {
      entries.push(
        `  ${JSON.stringify(id)}: () => import(${JSON.stringify(`${file}${CLIENT_QUERY}`)}),`,
      );
    }
    return [
      ...(bridgeFiles.size > 0 ? [bridgeLoaders()] : []),
      'const modules = {',
      ...entries,
      '};',
      'export function load(id) {',
      // A bridge of `<script module>` is named by its component, which holds its code.
      ...(bridgeFiles.size > 0 ? ['  if (bridges[id]) {', '    return bridges[id]();', '  }'] : []),
      "  if (id.startsWith('bridge:')) {",
      '    id = id.slice(7);',
      '  }',
      ...(isServe
        ? [
            '  const module = modules[id];',
            '  if (!module) {',
            '    throw new Error(`Unknown component "${id}"`);',
            '  }',
            '  return module();',
          ]
        : ['  return modules[id]?.();']),
      '}',
    ].join('\n');
  }

  /**
   * The module of every server function of the app, by ID. With `server`, in
   * a DOM test, it imports the server code of each file, which that
   * environment would give as browser code.
   */
  function serverRegistry(server = false): string {
    const query = server ? SERVER_QUERY : '';
    registered = packages.length > 0 ? reachable() : new Set();
    function keep(file: string): boolean {
      return registered.has(file) || !findPackage(packages, file);
    }
    const components: string[] = [];
    for (const file of files.values()) {
      if (keep(file)) {
        components.push(file);
      }
    }
    // In development, a file that does not compile leaves out its functions, and the pages that
    // import it show its error, so the other pages still work.
    function importAll(prefix: string, list: string[]): string[] {
      if (!isServe) {
        const lines: string[] = [];
        for (const [index, file] of list.entries()) {
          lines.push(`import * as ${prefix}${index} from ${JSON.stringify(file + query)};`);
        }
        return lines;
      }
      if (list.length === 0) {
        return [];
      }
      const loads: string[] = [];
      const names: string[] = [];
      for (const [index, file] of list.entries()) {
        loads.push(`import(${JSON.stringify(file + query)})`);
        names.push(`${prefix}${index}`);
      }
      return [
        `const [${names.join(', ')}] = (await Promise.allSettled([${loads.join(', ')}])).map((result) => (result.status === 'fulfilled' ? result.value : {}));`,
      ];
    }
    const imports = importAll('m', components);
    const spreads: string[] = [];
    for (const index of components.keys()) {
      spreads.push(`  ...m${index}.rpc,`);
    }
    // Each exported function of a file of server functions, under the ID that its stub calls.
    const functionFiles: [string, string][] = [];
    for (const entry of serverFiles) {
      if (keep(entry[1])) {
        functionFiles.push(entry);
      }
    }
    const functionPaths: string[] = [];
    for (const [, file] of functionFiles) {
      functionPaths.push(file);
    }
    const fileImports = importAll('f', functionPaths);
    // The middleware of a file runs before each of its functions.
    const guards: string[] = [];
    const fileSpreads: string[] = [];
    for (const [index, [id, file]] of functionFiles.entries()) {
      // The IDs are written here, so a build can hash the names of the functions.
      const source = readFileSync(file, 'utf8');
      const names = serverExports(source, file);
      const guarded = hasServerMiddleware(source, file);
      const lines: string[] = [];
      for (const name of names) {
        const key = JSON.stringify(functionId(id, name, !isServe));
        if (guarded) {
          guards.push(`  ${key}: f${index}.middleware,`);
        }
        lines.push(`  ${key}: f${index}[${JSON.stringify(name)}],`);
      }
      fileSpreads.push(lines.join('\n'));
    }
    const env = envFile();
    const entry = middlewareFile();
    return [
      // The variables are checked when the server starts, before anything else loads.
      ...(env ? [`import ${JSON.stringify(env)};`] : []),
      ...serialImports(),
      "import { handleRequest } from 'brumate/server';",
      ...(entry
        ? [
            `import * as entry from ${JSON.stringify(entry)};`,
            // A copy, so a file without a default export or `onError` does not make a bundler warn.
            'const { default: middleware, onError, onTrace } = { ...entry };',
          ]
        : []),
      ...imports,
      ...fileImports,
      'export const functions = {',
      ...spreads,
      ...fileSpreads,
      '};',
      'export const fileMiddleware = {',
      ...guards,
      '};',
      'export function handle(request, options) {',
      `  return handleRequest(functions, request, ${JSON.stringify(rpc)}, { origins: ${JSON.stringify(options.origins ?? [])}, ${entry ? 'middleware, onError, onTrace, ' : ''}fileMiddleware${buildId === undefined ? '' : `, build: ${JSON.stringify(buildId)}`}, ...options });`,
      '}',
    ].join('\n');
  }

  function routesDirectory(): string {
    return normalizePath(path.resolve(root, options.routes ?? 'src/routes'));
  }

  /** The route files, from the `.brm` files found and the `.ts` files of the directory. */
  function currentRoutes(): RouteFiles {
    const directory = routesDirectory();
    const paths: string[] = [];
    for (const file of files.values()) {
      if (file.startsWith(`${directory}/`)) {
        paths.push(file.slice(directory.length + 1));
      }
    }
    // Endpoints and middleware are `.ts` files.
    if (existsSync(directory)) {
      for (const entry of readdirSync(directory, { recursive: true, encoding: 'utf8' })) {
        const file = normalizePath(entry);
        if (file.endsWith('.ts') && !file.endsWith('.d.ts')) {
          paths.push(file);
        }
      }
    }
    return routeFiles(paths);
  }

  /**
   * The modules that every page loads early, which the client build wrote,
   * or none before a client build or in development.
   */
  function clientHints(): ClientHints {
    if (builtHints && !isServe) {
      return builtHints;
    }
    if (isServe) {
      return { all: [], bundles: {} };
    }
    const file = path.join(clientDirectory(), HINTS_FILE);
    if (!existsSync(file)) {
      return { all: [], bundles: {} };
    }
    const read = JSON.parse(readFileSync(file, 'utf8')) as string[] | ClientHints;
    return Array.isArray(read) ? { all: read, bundles: {} } : read;
  }

  /** Whether a build said that the client build wrote no hints. A build says it once. */
  let warnedHints = false;

  /** Warns, once for each build, that a server build found no hints of a client build. */
  function warnWithoutHints(warn: (message: string) => void): void {
    if (warnedHints || clientHints().chunks) {
      return;
    }
    warnedHints = true;
    warn(
      `No ${HINTS_FILE} in ${path.relative(root, clientDirectory())}, so the pages of this server load no client code. Build the client first`,
    );
  }

  /** The directory of the client build: the output of the client environment, such as Nitro's. */
  function clientDirectory(): string {
    const pages = options.prerender;
    if (options.clientOutDir) {
      return path.resolve(root, options.clientOutDir);
    }
    if (typeof pages === 'object' && pages.client) {
      return clientBuildDirectory(root, pages);
    }
    const client = resolvedConfig?.environments?.client?.build.outDir;
    // A server build that shares the output of the client has no environment of its own to tell.
    if (client && path.resolve(root, client) !== outDir) {
      return path.resolve(root, client);
    }
    return clientBuildDirectory(root, pages);
  }

  /** The manifest file of the client build. */
  function manifestFile(): string {
    const named =
      resolvedConfig?.environments?.client?.build.manifest ?? resolvedConfig?.build.manifest;
    return path.join(clientDirectory(), typeof named === 'string' ? named : '.vite/manifest.json');
  }

  /**
   * Whether a module loads for a server: the load says so, or the environment is a server one.
   * Nitro's server environment loads with `ssr` unset.
   */
  function isServerModule(
    loadOptions: { ssr?: boolean } | undefined,
    environment: { config: { consumer: string } } | undefined,
  ): boolean {
    return Boolean(loadOptions?.ssr) || environment?.config.consumer === 'server';
  }

  /** The file of the entry in the manifest of the client build, as the output names it. */
  let builtEntry: { file: string } | { error: string } | undefined;

  /** Reads the entry of the client build from its manifest, or says why there is none. */
  function readEntry(): { file: string } | { error: string } {
    const client = clientDirectory();
    const where = path.relative(root, client) || '.';
    const file = manifestFile();
    if (!existsSync(file)) {
      return {
        error: `No client manifest at ${path.relative(root, file)}, so the pages have no client entry to load. Build the client first, or set \`clientOutDir\` to the output directory of the client build`,
      };
    }
    let chunks: Record<string, ManifestChunk>;
    try {
      chunks = JSON.parse(readFileSync(file, 'utf8')) as Record<string, ManifestChunk>;
    } catch {
      return { error: `The client manifest in ${where} is not valid JSON. Build the client again` };
    }
    // The chunk of the entry that dev loads. The manifest lists its keys in alphabetical order.
    const input = clientEntryInput();
    if (input !== undefined) {
      const wanted = normalizePath(path.relative(root, path.resolve(root, input)));
      for (const [key, chunk] of Object.entries(chunks)) {
        if (chunk.isEntry && (key === wanted || chunk.src === wanted)) {
          return { file: chunk.file };
        }
      }
    }
    for (const chunk of Object.values(chunks)) {
      if (chunk.isEntry) {
        return { file: chunk.file };
      }
    }
    return {
      error: `The client manifest in ${where} has no entry. Build the client first, or set \`clientOutDir\` to the output directory of the client build`,
    };
  }

  /**
   * The client entry of the app: the first input of the client environment that is not an HTML
   * page of Vite. Dev loads it, and the build names its chunk. Vite reads `input` of the
   * environment before the input of the build.
   */
  function clientEntryInput(): string | undefined {
    const client = resolvedConfig?.environments?.client;
    const input = client?.input ?? client?.build.rolldownOptions?.input;
    let inputs: string[] = [];
    if (typeof input === 'string') {
      inputs = [input];
    } else if (Array.isArray(input)) {
      inputs = input;
    } else if (input) {
      inputs = Object.values(input);
    }
    for (const item of inputs) {
      if (!item.endsWith('.html')) {
        return item;
      }
    }
    return undefined;
  }

  /**
   * The URL path that the dev server serves the client entry at, or undefined when the app has
   * none. The input goes through the resolvers of the client, so a virtual module or a package
   * works too.
   */
  async function clientEntryUrl(server: ViteDevServer): Promise<string | undefined> {
    const input = clientEntryInput();
    if (input === undefined) {
      return undefined;
    }
    const resolved = await server.environments.client.pluginContainer.resolveId(input, undefined, {
      isEntry: true,
    });
    if (!resolved || resolved.external) {
      return undefined;
    }
    // A virtual module is served by its id, with the NUL character spelled out.
    if (resolved.id.startsWith('\0')) {
      return `/@id/__x00__${resolved.id.slice(1)}`;
    }
    const file = normalizePath(resolved.id);
    const relative = normalizePath(path.relative(root, file));
    // A file outside the root is served by its path on disk.
    if (relative.startsWith('../') || path.isAbsolute(relative)) {
      return `/@fs/${file.replace(/^\//, '')}`;
    }
    return `/${relative}`;
  }

  /**
   * The scripts that `handle` sends when its caller passes none. The dev server gets the client
   * of Vite and the client entry, or the start module when the app has no entry. A server build
   * gets the entry of the client build, which must exist.
   */
  function defaultScripts(
    fail: (message: string) => never,
    warn: (message: string) => void,
    devEntry?: string,
  ) {
    if (isServe) {
      return devScripts(base, devEntry);
    }
    builtEntry ??= readEntry();
    if ('error' in builtEntry) {
      return fail(builtEntry.error);
    }
    // The entry comes from the client output, so the build ID of the server must be its own.
    const client = clientDirectory();
    const found = readBuildId(client);
    if (found !== undefined && buildId !== undefined && buildId !== found) {
      warn(
        `The build ID ${buildId} is not the ${found} of ${path.relative(root, client)}, so the client entry of the pages is of another build. Build the client first, or set BRUMATE_BUILD, for skew protection`,
      );
    }
    return entryScript(base, builtEntry.file);
  }

  /** The route tree module. A DOM test gets the server version of each component in it. */
  function routeTree(
    server = false,
    fail: (message: string) => never = (message) => {
      throw new Error(message);
    },
    warn: (message: string) => void = () => {},
    devEntry?: string,
  ): string {
    const env = envFile();
    const hints = clientHints();
    const entry = middlewareFile();
    const code = routeModule(
      currentRoutes(),
      (file) =>
        `${routesDirectory()}/${file}${server && file.endsWith('.brm') ? SERVER_QUERY : ''}`,
      rpc,
      options.origins,
      isServe,
      entry,
      buildId,
      hints.all,
      hints.bundles,
      // A DOM test mounts the components itself, so its pages need no scripts.
      server ? '' : defaultScripts(fail, warn, devEntry),
      // A Nitro build serves files before the entry, so the shells of its pages are server assets.
      !server && !isServe && Boolean(options.prerender) && usesNitro,
    );
    // The variables are checked when the server starts, before any route loads.
    const serial = serialImports().join('\n');
    const parts: string[] = [];
    // A build renders with the bundles of the client build, which the components set too.
    const bundles = isServe ? '' : `import ${JSON.stringify(CLIENT_BUNDLES)};`;
    for (const part of [env ? `import ${JSON.stringify(env)};` : '', serial, bundles, code]) {
      if (part) {
        parts.push(part);
      }
    }
    return parts.join('\n');
  }

  /** Writes the paths of the routes as types for `href`, when they changed. */
  function writeRouteTypes(): void {
    if (options.routeTypes === false || !existsSync(routesDirectory())) {
      return;
    }
    const file = path.resolve(root, options.routeTypes ?? 'src/brumate-routes.d.ts');
    const text = routeTypes(currentRoutes());
    if (!existsSync(file) || readFileSync(file, 'utf8') !== text) {
      writeFileSync(file, text);
    }
  }

  /** What the devtools panel shows about a component: its name, its scopes and its report. */
  async function inspectComponent(id: string): Promise<object | undefined> {
    const file = files.get(id);
    if (!file) {
      return undefined;
    }
    const { source, result } = await compileFile(file);
    const { plan } = result;
    const scopes: Record<number, { label: string; slots: string[]; readers: string[][] }> = {};
    // The code of the browser that reads each slot, such as a handler or an update, which is
    // why its value is in the page state, for the Page state tab.
    function siteLabel(site: Site): string {
      const at = result.locate(site.range.start);
      const where = at.file === undefined ? getLocation(source, at.offset) : undefined;
      return where ? `${site.label} ${where.line}:${where.column}` : site.label;
    }
    // The line and column of an offset of the compiled source. Code that a module function
    // gave the component is placed in the file of the module, which `file` names.
    const moduleSources = new Map<string, string | undefined>();
    function placeOf(offset: number): { line: number; column: number; file?: string } | undefined {
      const at = result.locate(offset);
      if (at.file === undefined) {
        return getLocation(source, at.offset);
      }
      if (!moduleSources.has(at.file)) {
        try {
          moduleSources.set(at.file, readFileSync(at.file, 'utf8'));
        } catch {
          moduleSources.set(at.file, undefined);
        }
      }
      const text = moduleSources.get(at.file);
      return text === undefined ? undefined : { ...getLocation(text, at.offset), file: at.file };
    }
    // Updates of markup and memos run in the browser as nodes of the graph that can change.
    const liveSites = new Set<Site>();
    for (const node of plan.graph.live) {
      if ('site' in node) {
        liveSites.add(node.site);
      }
    }
    for (const layout of plan.scopes.values()) {
      const slotNames: string[] = [];
      const readers: string[][] = [];
      for (const slot of layout.slots) {
        slotNames.push(slot.name);
        const labels = new Set<string>();
        for (const ref of slot.reads) {
          if (plan.graph.reached.has(ref.site) || liveSites.has(ref.site)) {
            labels.add(siteLabel(ref.site));
          }
        }
        readers.push([...labels]);
      }
      scopes[layout.scope.id] = {
        label: scopeLabel(result.file.source, layout.scope),
        slots: slotNames,
        readers,
      };
    }
    // The nodes that can change in the browser, with the slot of each value, so the panel
    // can mark a node when its slot is written.
    const nodes: (typeof plan.graph.nodes)[number][] = [];
    const indexes = new Map<(typeof nodes)[number], number>();
    for (const node of plan.graph.nodes) {
      if (plan.graph.live.has(node)) {
        indexes.set(node, nodes.length);
        nodes.push(node);
      }
    }
    const graphNodes: object[] = [];
    for (const node of nodes) {
      if (node.kind === 'source' || node.kind === 'memo') {
        // The place of the name, not of the initializer.
        const at = placeOf(node.declaration.range.start);
        graphNodes.push({
          kind: node.kind === 'memo' ? 'memo' : node.declaration.kind,
          label: node.declaration.name,
          scope: instanceScope(plan, node.declaration.scope).id,
          slot: slotIndex(plan, node.declaration),
          ...(at ? { at } : {}),
        });
        continue;
      }
      const at = placeOf(node.site.range.start);
      graphNodes.push({
        kind: node.kind,
        label: node.site.label,
        scope: instanceScope(plan, node.site.scope).id,
        ...(at ? { at } : {}),
      });
    }
    const graphEdges: number[][] = [];
    for (const edge of plan.graph.edges) {
      if (indexes.has(edge.from) && indexes.has(edge.to)) {
        graphEdges.push([indexes.get(edge.from)!, indexes.get(edge.to)!]);
      }
    }
    const graph = { nodes: graphNodes, edges: graphEdges };
    // Each anchor of each scope: what it is, its place in the file and the values its updates
    // read, for the Elements tab, which finds them by the `b-b` of an element.
    const anchors: Record<
      number,
      Record<number, { label: string; at?: string; reads: string[] }>
    > = {};
    for (const [target, index] of plan.anchors) {
      const scope = plan.anchorScopes.get(target);
      if (!scope) {
        continue;
      }
      const at = result.locate('range' in target ? target.range.start : target.start);
      const where = at.file === undefined ? getLocation(source, at.offset) : undefined;
      const reads = new Set<string>();
      for (const edge of plan.graph.edges) {
        const node = edge.to;
        if (node.kind === 'source' || node.kind === 'memo') {
          continue;
        }
        const site = node.site;
        const range = !('range' in target) && target.kind === 'insert' ? target : undefined;
        if (
          site === target ||
          site.owner === target ||
          site.block === target ||
          (range && site.range.start >= range.start && site.range.end <= range.end)
        ) {
          if (edge.from.kind === 'source' || edge.from.kind === 'memo') {
            reads.add(edge.from.declaration.name);
          }
        }
      }
      // An insert that is the whole content of its element shares the element's anchor.
      const known = anchors[scope.id]?.[index];
      if (known) {
        known.reads = [...new Set([...known.reads, ...reads])];
        continue;
      }
      (anchors[scope.id] ??= {})[index] = {
        label: anchorLabel(target),
        ...(where ? { at: `${where.line}:${where.column}` } : {}),
        reads: [...reads],
      };
    }
    const text = formatReport(report(source, result, liveProps.get(file)));
    return {
      name: plan.name,
      file: getFileName(file),
      // The absolute path, for the editor, and the URL that the browser loads the code from.
      path: file,
      url: file.startsWith(`${normalizePath(root)}/`)
        ? file.slice(normalizePath(root).length)
        : `/@fs${file}`,
      scopes,
      anchors,
      graph,
      text,
    };
  }

  /** The components of the app for the workbench, with what each one needs and its controls. */
  /**
   * The stories of a component: the named exports of the `.stories.ts` file next to it, each a
   * set of props. Values that JSON cannot hold, such as functions, are left out.
   */
  async function workbenchStories(
    server: ViteDevServer,
    file: string,
  ): Promise<{ stories: { name: string; props: unknown }[]; storiesError?: string }> {
    const storiesFile = file.replace(/\.brm$/, '.stories.ts');
    if (!existsSync(storiesFile)) {
      return { stories: [] };
    }
    try {
      const module = (await server.ssrLoadModule(storiesFile)) as Record<string, unknown>;
      const stories: { name: string; props: unknown }[] = [];
      for (const [name, props] of Object.entries(module)) {
        if (name !== 'default' && props && typeof props === 'object') {
          stories.push({ name, props: JSON.parse(JSON.stringify(props)) as unknown });
        }
      }
      return { stories };
    } catch (error) {
      return { stories: [], storiesError: error instanceof Error ? error.message : String(error) };
    }
  }

  /** The group of a component of a package: its name, and the folder under the directory of its files. */
  function packageGroup(owner: BrumatePackage, file: string): string {
    let directory = owner.root;
    for (const item of owner.directories) {
      if (file.startsWith(`${item}/`)) {
        directory = item;
        break;
      }
    }
    const folder = path.posix.dirname(file.slice(directory.length + 1));
    return folder === '.' ? owner.name : `${owner.name}/${folder}`;
  }

  async function workbenchComponents(
    server: ViteDevServer,
  ): Promise<{ file: string; selfContained: boolean; [key: string]: unknown }[]> {
    const routes = `${routesDirectory()}/`;
    const list = [...new Set(files.values())];
    const contents = await inBatches(list, (file) => readFile(file, 'utf8'));
    const sources = new Map<string, string>();
    for (const [index, file] of list.entries()) {
      sources.set(file, contents[index]!);
    }
    const classes = classifyComponents(sources, {
      resolve: resolveComponent,
      serverImport: (file, specifier, name) => serverImport(file, specifier, name) !== undefined,
    });
    function relative(file: string): string {
      return normalizePath(path.relative(root, file));
    }
    const shown: string[] = [];
    for (const file of list) {
      if (!file.startsWith(routes) && classes.has(file)) {
        shown.push(file);
      }
    }
    const stories = await inBatches(shown, (file) => workbenchStories(server, file));
    const components: { file: string; selfContained: boolean; [key: string]: unknown }[] = [];
    for (const [index, file] of shown.entries()) {
      const found = classes.get(file)!;
      let controls: unknown[] | undefined = [];
      try {
        controls = propControls(parseComponent(sources.get(file)!, { filename: file }));
      } catch {
        // The compile of the file reports the error. The page says that it has no controls.
        controls = undefined;
      }
      // A component of a package is grouped under the name of the package, and the others by
      // their folder.
      const owner = findPackage(packages, file);
      const needs: (typeof found.needs)[number][] = [];
      for (const need of found.needs) {
        needs.push({ ...need, via: need.via && relative(need.via) });
      }
      components.push({
        file: relative(file),
        group: owner ? packageGroup(owner, file) : path.posix.dirname(relative(file)),
        // The name that the page shows: the import of a component of a package, or its path.
        label: owner ? `${packageGroup(owner, file)}/${path.basename(file)}` : relative(file),
        name: path.basename(file, '.brm'),
        selfContained: found.selfContained,
        needs,
        controls: controls ?? [],
        unreadProps: controls === undefined,
        ...stories[index],
      });
    }
    return components.toSorted((a, b) => a.file.localeCompare(b.file));
  }

  // The last list of the workbench. A frame renders on each change of a prop, so it reads this
  // list, and a change of a file clears it.
  let workbenchList: ReturnType<typeof workbenchComponents> | undefined;

  /** Makes the list of the workbench and keeps it, unless it fails, so a later read tries again. */
  function listWorkbench(server: ViteDevServer): ReturnType<typeof workbenchComponents> {
    const list = workbenchComponents(server);
    workbenchList = list;
    list.catch(() => {
      if (workbenchList === list) {
        workbenchList = undefined;
      }
    });
    return list;
  }

  /**
   * Answers the workbench: its page, the list of components, and the frame that renders one
   * component on the server with props, and resumes it in the browser as a page does.
   */
  async function serveWorkbench(
    server: ViteDevServer,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname === WORKBENCH || url.pathname === `${WORKBENCH}/`) {
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end(workbenchPage(WORKBENCH));
      return;
    }
    if (url.pathname === `${WORKBENCH}/components`) {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(await listWorkbench(server)));
      return;
    }
    if (url.pathname !== `${WORKBENCH}/frame`) {
      response.statusCode = 404;
      response.end();
      return;
    }
    // Only a component that the workbench lists as self-contained, by its path from the root.
    // Any other renders without the request, the route or the server that it needs, and fails.
    const asked = url.searchParams.get('file') ?? '';
    let listed = false;
    for (const component of await (workbenchList ?? listWorkbench(server))) {
      if (component.file === asked && component.selfContained) {
        listed = true;
        break;
      }
    }
    let file: string | undefined;
    if (listed) {
      for (const candidate of files.values()) {
        if (normalizePath(path.relative(root, candidate)) === asked) {
          file = candidate;
          break;
        }
      }
    }
    if (!file) {
      response.statusCode = 404;
      response.end(`No self-contained component "${asked}"`);
      return;
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    try {
      const props = JSON.parse(url.searchParams.get('props') || '{}') as Record<string, unknown>;
      const component = (await server.ssrLoadModule(file)).default;
      const { renderToStream } = await server.ssrLoadModule('brumate/server');
      const stream = (renderToStream as typeof RenderToStream)(component, props, {
        start: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${path.basename(file, '.brm')}</title></head><body>`,
        end: '</body></html>',
        // The client of Vite and the entry of the app, as its pages load them.
        scripts: devScripts(base, await clientEntryUrl(server)),
      });
      const reader = stream.getReader();
      for (;;) {
        // oxlint-disable-next-line no-await-in-loop -- The page streams in order.
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        response.write(value);
      }
      response.end();
    } catch (error) {
      // Once the page has started, its status is sent, and a second document would land inside
      // the first. The error goes to the terminal, and the page ends where it stopped.
      if (response.headersSent) {
        server.config.logger.error(
          error instanceof Error ? (error.stack ?? error.message) : String(error),
        );
        response.end();
        return;
      }
      response.statusCode = 500;
      response.end(errorPage(error, server));
    }
  }

  // What the dock shows of a call: its logs, the calls it made and its error, sent back in a
  // header. It is made on the first call, so the dev server loads it only then.
  let recording: ReturnType<typeof createRecorder> | undefined;
  async function recorder(): Promise<ReturnType<typeof createRecorder>> {
    if (!recording) {
      const [{ AsyncLocalStorage }, { format }, { createRecorder }] = await Promise.all([
        import('node:async_hooks'),
        import('node:util'),
        import('./runtime/devtools-calls.ts'),
      ]);
      recording = createRecorder(new AsyncLocalStorage(), format);
    }
    return recording;
  }

  /** Renders a page of the routes in the SSR environment, so a plain `vite dev` serves them. */
  async function servePage(
    server: ViteDevServer,
    request: IncomingMessage,
    response: ServerResponse,
    next: (error?: unknown) => void,
  ): Promise<void> {
    const ssr = server.environments.ssr;
    if (!ssr || !isRunnableDevEnvironment(ssr)) {
      next();
      return;
    }
    try {
      const { handle } = (await ssr.runner.import(ROUTES)) as {
        handle(
          request: Request,
          options?: { address?: string },
        ): Promise<Response | undefined> | Response | undefined;
      };
      const answer = await handle(toWebRequest(request, response), {
        address: request.socket.remoteAddress,
      });
      if (!answer) {
        next();
        return;
      }
      await sendWebResponse(answer, request, response);
    } catch (error) {
      // Once the page has started, its status is sent, and a second document would land inside
      // the first. The error goes to the terminal and the response is destroyed.
      if (response.headersSent) {
        // A client that leaves mid-stream is not an error of the page.
        if ((error as { code?: string } | undefined)?.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
          server.config.logger.error(
            error instanceof Error ? (error.stack ?? error.message) : String(error),
          );
        }
        response.destroy();
        return;
      }
      if (error instanceof Error) {
        server.ssrFixStacktrace(error);
      }
      response.statusCode = 500;
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end(errorPage(error, server));
    }
  }

  let warnedAppType = false;

  /** The middleware that serves the pages, unless the server is not Vite's to answer with. */
  function pagesMiddleware(server: ViteDevServer): (() => void) | undefined {
    // An own server, or Nitro, owns the requests.
    if (server.config.server.middlewareMode || server.environments.nitro) {
      return undefined;
    }
    const appType = server.config.appType;
    if (appType !== 'custom') {
      if (!warnedAppType) {
        warnedAppType = true;
        server.config.logger.warn(
          `brumate pages need \`appType: 'custom'\`, and the config sets '${appType}', so \`vite dev\` does not serve them`,
        );
      }
      return undefined;
    }
    return () => {
      server.middlewares.use((request, response, next) => {
        void servePage(server, request, response, next);
      });
    };
  }

  async function handleDevRPC(
    server: ViteDevServer,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const id = decodeURIComponent((request.url ?? '').slice(rpc.length + 1).split('?')[0]!);
    const owner = id.split('#')[0]!;
    const file = files.get(owner) ?? serverFiles.get(owner);
    // A file of a package that the app does not reach has no endpoints, as in production.
    const reached = file && findPackage(packages, file) ? reachable() : undefined;
    if (!file || (reached && !reached.has(file))) {
      response.statusCode = 404;
      response.end(`Unknown server function "${id}"`);
      return;
    }
    // The app reached the file after the registry loaded, such as with a new import.
    if (reached && !registered.has(file)) {
      const module = server.moduleGraph.getModuleById(`\0${SERVER}`);
      if (module) {
        server.moduleGraph.invalidateModule(module);
      }
    }
    try {
      // Every server function of the app, as in production, so `event.refresh` can name a
      // function of another file, such as a component's call that refreshes a 'use server' file.
      const { handle } = await server.ssrLoadModule(SERVER);
      // The same path as production, so server functions can read the request.
      const headers: [string, string][] = [];
      for (const [name, value] of Object.entries(request.headers)) {
        if (value !== undefined) {
          headers.push([name, String(value)]);
        }
      }
      const webRequest = new Request(new URL(request.url ?? '/', 'http://localhost'), {
        method: 'POST',
        headers,
        body: new Uint8Array(await readBody(request)),
      });
      const began = performance.now();
      const answer: Response = await (
        await recorder()
      )(() =>
        handle(webRequest, {
          address: request.socket.remoteAddress,
        }),
      );
      // How long the server function took on the server, for the Timeline of the devtools.
      answer.headers.append(
        'server-timing',
        `brumate;dur=${(performance.now() - began).toFixed(1)};desc="server function"`,
      );
      response.statusCode = answer.status;
      // Each cookie stays apart, as `forEach` would set only the last one.
      for (const [name, value] of Object.entries(toNodeHeaders(answer.headers))) {
        response.setHeader(name, value);
      }
      response.end(await answer.text());
    } catch (error) {
      server.config.logger.error(String((error as Error).stack ?? error));
      response.statusCode = 500;
      response.end(String(error));
    }
  }

  /** Updates the page in the browser after a change to a component, or reloads it. */
  async function updateClient(
    file: string,
    server: ViteDevServer,
    timestamp: number,
  ): Promise<[] | undefined> {
    const normalized = normalizePath(file);
    const targets = file.endsWith('.brm') ? [normalized] : [...(dependents.get(normalized) ?? [])];
    if (targets.length === 0) {
      return undefined;
    }
    // A file that a component imports compiles into it, so the cached compile is stale.
    if (!file.endsWith('.brm')) {
      for (const target of targets) {
        compiled.delete(target);
      }
    }
    // A resumed page cannot run a component again. When an edit keeps the markup, the slots
    // and the update table of each changed component, the page keeps its state: new styles
    // replace the old ones, and the next event loads the new code. When the markup changes,
    // the page renders again, and the signals of the component keep their values. A file
    // that does not compile reloads the page, which shows the error.
    function invalidate(): void {
      for (const module of server.moduleGraph.idToModuleMap.values()) {
        const id = module.id ?? '';
        if (
          id.includes('.brm') ||
          id === `\0${MANIFEST}` ||
          id === `\0${SERVER}` ||
          id === `\0${ROUTES}`
        ) {
          server.moduleGraph.invalidateModule(module);
        }
      }
    }
    function reload(): [] {
      invalidate();
      server.ws.send({ type: 'full-reload' });
      return [];
    }
    await analyze();
    const updates: HotUpdate[] = [];
    for (const target of targets) {
      const before = shapes.get(target);
      let after: Shape;
      try {
        // oxlint-disable-next-line no-await-in-loop -- The first component that cannot update in place reloads the page.
        after = getShape((await compileFile(target)).result);
      } catch {
        // The error shows when the page reloads and the module compiles.
        return reload();
      }
      if (!before) {
        return reload();
      }
      const remount = before.layout !== after.layout;
      const id = componentId(target);
      const modules = [
        ...(server.moduleGraph.getModulesByFile(target) ?? []),
        // The shared code of a module of reactive logic that changed.
        ...(target === normalized ? [] : (server.moduleGraph.getModulesByFile(normalized) ?? [])),
      ];
      for (const module of modules) {
        server.moduleGraph.invalidateModule(module, new Set(), timestamp, true);
      }
      let entry: (typeof modules)[number] | undefined;
      for (const module of server.moduleGraph.getModulesByFile(target) ?? []) {
        if (module.id?.endsWith(CLIENT_QUERY)) {
          entry = module;
          break;
        }
      }
      const kept: string[] = [];
      for (const name of after.signals) {
        if (before.signals.includes(name)) {
          kept.push(name);
        }
      }
      updates.push({
        id,
        css: before.css === after.css ? undefined : after.css,
        url: before.code === after.code && !remount ? undefined : entry?.url,
        remount: remount
          ? {
              before: before.slots,
              after: after.slots,
              signals: kept,
            }
          : undefined,
      });
    }
    let remounts = false;
    for (const update of updates) {
      if (update.remount) {
        remounts = true;
        break;
      }
    }
    if (remounts) {
      // The server renders the page again with the new markup.
      invalidate();
    }
    server.ws.send({ type: 'custom', event: 'brumate:update', data: { updates, timestamp } });
    return [];
  }

  /**
   * The config that packages of components need. Vite must not pre-bundle them,
   * or their `.brm` and `'use server'` files would not reach this plugin, and the
   * server build compiles them instead of importing them from `node_modules`.
   */
  function packageConfig(config: UserConfig): UserConfig {
    if (packages.length === 0) {
      return {};
    }
    const nameSet = new Set<string>();
    for (const item of packages) {
      nameSet.add(item.name);
    }
    const names = [...nameSet];
    const result: UserConfig = {
      optimizeDeps: { exclude: names },
      ssr: { noExternal: names },
      // The components of a package and the app share one copy of the runtime.
      resolve: { dedupe: ['brumate'] },
    };
    // The dev server serves files of the workspace. A linked package outside it is allowed too.
    const workspace = normalizePath(searchForWorkspaceRoot(path.resolve(config.root ?? '.')));
    const outside: string[] = [];
    for (const item of packages) {
      if (item.root !== workspace && !item.root.startsWith(`${workspace}/`)) {
        outside.push(item.root);
      }
    }
    if (outside.length > 0) {
      // A list of allowed directories turns off Vite's own, so it names the workspace too.
      result.server = { fs: { allow: [workspace, ...outside] } };
    }
    return result;
  }

  /** The module ID of `brumate/client`, and the chunks of the loader and the core in a client build. */
  let coreModule: string | undefined;
  let loaderChunk: string | undefined;
  let coreChunk: string | undefined;
  /** The chunks that the loader and the core import, which the server hints at, and the chunks of the bundles. */
  let startChunks = new Set<string>();
  let bundleChunks = new Set<string>();

  const plugin: Plugin & { configureVitest(context: VitestContext): void } = {
    name: 'brumate',
    enforce: 'pre',

    async config(config, env) {
      relativeBase = config.base === './' || config.base === '';
      const appRoot = path.resolve(config.root ?? process.cwd());
      packages = findPackages(appRoot);
      // Installed packages that depend on brumate and export a bridge: their files must reach
      // this plugin, so the naming runs. Packages without a bridge change nothing.
      bridgePackages = [];
      for (const item of findBridgePackages(appRoot)) {
        const files = await findBridgeFiles(item.root, packageExclude);
        if (files.length > 0) {
          bridgePackages.push({ ...item, files });
        }
      }
      const shared = packageConfig(config);
      // Vite's fallback to `index.html` would rewrite the URL of a page before the middleware.
      if (env.command === 'serve' && !env.isPreview && config.appType === undefined) {
        shared.appType = 'custom';
      }
      if (bridgePackages.length > 0) {
        // The import names of the packages, not the bridge names, which can carry a version.
        const names = [...new Set(bridgePackages.map((item) => item.package))];
        const excluded = new Set([...(shared.optimizeDeps?.exclude ?? []), ...names]);
        // Vite does not prebundle the dependencies of a package it does not prebundle, so a
        // CommonJS one would fail in the browser. These entries prebundle them through it.
        const nested: string[] = [];
        for (const item of bridgePackages) {
          for (const dependency of item.dependencies) {
            if (!excluded.has(dependency)) {
              nested.push(`${item.package} > ${dependency}`);
            }
          }
        }
        shared.optimizeDeps = {
          include: [...(shared.optimizeDeps?.include ?? []), ...new Set(nested)],
          exclude: [...(shared.optimizeDeps?.exclude ?? []), ...names],
        };
        shared.ssr = { ...shared.ssr, noExternal: [...toList(shared.ssr?.noExternal), ...names] };
        shared.resolve = { ...shared.resolve, dedupe: ['brumate'] };
      }
      // The devtools show the errors of Vite, so its overlay does not cover them.
      const hmr = config.server?.hmr;
      if (
        env.command === 'serve' &&
        options.devtools !== false &&
        hmr !== false &&
        (typeof hmr !== 'object' || hmr.overlay === undefined)
      ) {
        shared.server = { hmr: { overlay: false } };
      }
      if (!env.isSsrBuild) {
        const preload = config.build?.modulePreload;
        // The files of earlier builds stay, and the build removes the ones that are too old itself.
        const keep = options.skew?.keep ? { build: { emptyOutDir: false } } : {};
        // The server build reads the manifest, for the entry that pages load by default. Only
        // the client environment writes it, so a build of several environments adds no other.
        const manifest =
          config.build?.manifest === undefined &&
          config.environments?.client?.build?.manifest === undefined
            ? { environments: { client: { build: { manifest: true } } } }
            : {};
        ownManifest = 'environments' in manifest;
        // Nitro bundles the pages that need the server as its server assets. Without Nitro, the
        // key is unused.
        shellsId = `${process.pid}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        const nitroConfig =
          options.prerender && env.command === 'build'
            ? {
                nitro: {
                  serverAssets: [{ baseName: 'brumate', dir: shellDirectory(appRoot) }],
                },
              }
            : {};
        if (preload === false) {
          return { ...shared, ...manifest, ...keep, ...nitroConfig };
        }
        return {
          ...shared,
          ...manifest,
          ...nitroConfig,
          build: {
            ...keep.build,
            modulePreload: {
              ...(typeof preload === 'object' ? preload : {}),
              // The replacement of Vite's preload helper (`PRELOAD_HELPER`) waits for stylesheets
              // only. The server sends the hints for the scripts of the page and of the bundles,
              // so the build lists the imports of the other lazy chunks only, which the helper
              // preloads without waiting, so a chunk and its imports load together.
              resolveDependencies(filename, deps) {
                if (bundleChunks.has(filename)) {
                  return [];
                }
                const rest: string[] = [];
                for (const dep of deps) {
                  if (dep !== filename && !startChunks.has(dep)) {
                    rest.push(dep);
                  }
                }
                return rest;
              },
            },
          },
        };
      }
      // The server build gets the route handler as an entry of its own, to render the pages with.
      if (!options.prerender) {
        return shared;
      }
      // `--ssr <file>` names the entry, and wins over the input of the config, which can be the client's.
      const ssr = config.build?.ssr;
      const input = typeof ssr === 'string' ? ssr : config.build?.rolldownOptions?.input;
      let entries: Record<string, string>;
      if (typeof input === 'string') {
        entries = { [path.basename(input).replace(/\.[^.]+$/, '')]: input };
      } else if (Array.isArray(input)) {
        entries = {};
        for (const item of input) {
          entries[path.basename(item).replace(/\.[^.]+$/, '')] = item;
        }
      } else {
        entries = { ...(input as Record<string, string> | undefined) };
      }
      return {
        ...shared,
        build: { ssr: true, rolldownOptions: { input: { ...entries, [PRERENDER_ENTRY]: ROUTES } } },
      };
    },

    // Vitest keeps transformed modules between runs. Its cache key does not
    // cover the compiler, so a new build of brumate would reuse old output.
    configureVitest(context: VitestContext) {
      const define =
        context.defineCacheKeyGenerator ?? context.experimental_defineCacheKeyGenerator;
      define?.(cacheKey);
    },

    configResolved(config) {
      resolvedConfig = config;
      root = config.root;
      isServe = config.command === 'serve';
      outDir = path.resolve(config.root, config.build.outDir);
      base = config.base;
      relativeUrls =
        config.base === './' || config.base === '' || !!config.experimental.renderBuiltUrl;
      isSsrBuild = Boolean(config.build.ssr);
      usesNitro = config.plugins.some((item) => item.name.startsWith('nitro:'));
    },

    async generateBundle(_output, bundle) {
      if (isSsrBuild) {
        return;
      }
      // The core has no code for the features that the counted components do not use, so a
      // component that the count did not reach must not need more of them.
      for (const file of knownFeatures ? loadedComponents : []) {
        if (counted.has(file)) {
          continue;
        }
        const used = getFeatures((await compileFile(file)).result);
        const missing: (keyof Features)[] = [];
        for (const name of Object.keys(used) as (keyof Features)[]) {
          if (used[name] && !knownFeatures![name]) {
            missing.push(name);
          }
        }
        if (missing.length > 0) {
          this.error(
            `${getFileName(file)} uses ${missing.join(', ')}, which the client build left out of the core, since no component that the build found uses them. Import it from a .brm component of the app, or set \`features: 'all'\`.`,
          );
        }
      }
      // Vite lists the chunks to preload after this hook, with `resolveDependencies` above.
      loaderChunk = undefined;
      coreChunk = undefined;
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') {
          continue;
        }
        if (item.moduleIds.includes(`\0${MANIFEST}`)) {
          loaderChunk = item.fileName;
        }
        if (coreModule && item.moduleIds.includes(coreModule)) {
          coreChunk = item.fileName;
        }
      }
      // The sheets leave without their marks, and the CSS of each component is what they have.
      const sheetChunks = new Map<string, (typeof bundle)[string] & { type: 'chunk' }>();
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk') {
          sheetChunks.set(item.fileName, item);
        }
      }
      cut = await cutMarks(sheetChunks, bundle);
      startChunks = new Set();
      bundleChunks = new Set();
      function addStart(name: string | undefined): void {
        const found = name === undefined ? undefined : bundle[name];
        if (found?.type === 'chunk' && !startChunks.has(name!)) {
          startChunks.add(name!);
          for (const imported of found.imports) {
            addStart(imported);
          }
        }
      }
      addStart(loaderChunk);
      addStart(coreChunk);
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk' && item.facadeModuleId?.startsWith(`\0${BUNDLE}`)) {
          bundleChunks.add(item.fileName);
        }
      }
      if (!options.report && !options.budget) {
        return;
      }
      const chunks: ReportChunk[] = [];
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk') {
          const modules: Record<string, number> = {};
          for (const [id, module] of Object.entries(item.modules)) {
            modules[id] = module.renderedLength;
          }
          chunks.push({
            fileName: item.fileName,
            code: item.code,
            isEntry: item.isEntry,
            imports: item.imports,
            moduleIds: item.moduleIds,
            modules,
          });
        }
      }
      const list = [...files.values()];
      const contents = await inBatches(list, (file) => readFile(file, 'utf8'));
      const sources = new Map<string, string>();
      for (const [index, file] of list.entries()) {
        sources.set(file, contents[index]!);
      }
      const measured = buildReport({
        chunks,
        sources,
        routes: existsSync(routesDirectory())
          ? { tree: currentRoutes(), resolve: (file) => `${routesDirectory()}/${file}` }
          : undefined,
        budget: options.budget,
        relative: getFileName,
      });
      if (options.report) {
        this.info(`\n${formatBuildReport(measured, getFileName)}`);
      }
      if (measured.overBudget.length > 0) {
        this.error(measured.overBudget.join('\n'));
      }
    },

    async writeBundle(output, bundle) {
      const environment = this.environment;
      if (
        options.prerender &&
        !isSsrBuild &&
        environment?.config.consumer === 'server' &&
        prerenderEntries.delete(environment.name)
      ) {
        // The pages go to the client directory, which a host such as Nitro serves as files.
        let chunk: (typeof bundle)[string] | undefined;
        for (const item of Object.values(bundle)) {
          if (item.type === 'chunk' && item.isEntry && item.name === PRERENDER_ENTRY) {
            chunk = item;
            break;
          }
        }
        if (chunk && output.dir) {
          const settings = {
            ...(options.prerender === true ? {} : options.prerender),
            client: clientDirectory(),
          };
          const written = await prerender(
            path.join(output.dir, chunk.fileName),
            root,
            base,
            settings,
            usesNitro ? shellDirectory(root) : undefined,
          );
          this.info(`Prerendered ${written.length} pages`);
        }
        return;
      }
      if (!isSsrBuild) {
        // A server environment of a build of several environments has no client files to describe.
        if (environment?.config.consumer === 'server') {
          return;
        }
        // The files go to the output of this environment, which the server reads as the client directory.
        const clientOut = output.dir ?? outDir;
        // The modules that every page loads early, for the `Link` headers of the server build.
        const chunks = new Map<string, Extract<(typeof bundle)[string], { type: 'chunk' }>>();
        for (const item of Object.values(bundle)) {
          if (item.type === 'chunk') {
            chunks.set(item.fileName, item);
          }
        }
        const hints = new Set<string>();
        function add(name: string | undefined): void {
          const chunk = name === undefined ? undefined : chunks.get(name);
          if (chunk && !hints.has(chunk.fileName)) {
            hints.add(chunk.fileName);
            for (const imported of chunk.imports) {
              add(imported);
            }
          }
        }
        add(loaderChunk);
        add(coreChunk);
        // The chunks of the bundle of each root, which its pages load early too, and its
        // stylesheets, which its pages link to.
        const bundleHints: Record<string, string[]> = {};
        // The chunk of each bundle and its components, which the state records name.
        const chunkUrls: Record<string, string> = {};
        const styleUrls: Record<string, string[]> = {};
        const members: Record<string, string[]> = {};
        // The loader imports what a state record names relative to the chunk of
        // `brumate/bundles`, so a relative base works on a page at any depth.
        let loadChunk = loaderChunk;
        for (const chunk of chunks.values()) {
          for (const id of chunk.moduleIds) {
            if (/[\\/]runtime[\\/]bundles\.[jt]s$/.test(id)) {
              loadChunk = chunk.fileName;
            }
          }
        }
        function loadUrl(name: string): string {
          if (!relativeUrls || loadChunk === undefined) {
            return `${base}${name}`;
          }
          const relative = path.posix.relative(path.posix.dirname(loadChunk), name);
          return relative.startsWith('.') ? relative : `./${relative}`;
        }
        for (const chunk of chunks.values()) {
          const facade = chunk.facadeModuleId ?? '';
          if (!facade.startsWith(`\0${BUNDLE}`)) {
            continue;
          }
          const files = new Set<string>();
          function walk(name: string): void {
            const found = chunks.get(name);
            if (found && !files.has(name) && !hints.has(name)) {
              files.add(name);
              for (const imported of found.imports) {
                walk(imported);
              }
            }
          }
          walk(chunk.fileName);
          const urls: string[] = [];
          const styles = new Set<string>();
          for (const name of files) {
            urls.push(`${base}${name}`);
            for (const css of chunks.get(name)?.viteMetadata?.importedCss ?? []) {
              styles.add(css);
            }
          }
          const id = facade.slice(BUNDLE.length + 1);
          const styleNames = [...styles];
          // A bundle of style modules only gives its pages a stylesheet and no code: its JS chunk,
          // which nothing loads, is there only so that Vite writes its CSS.
          bundleHints[id] = styleRoots.has(id) ? [] : urls;
          for (const name of styleNames) {
            bundleHints[id].push(`${base}${name}`);
          }
          if (styleRoots.has(id)) {
            continue;
          }
          chunkUrls[id] = loadUrl(chunk.fileName);
          styleUrls[id] = [];
          for (const name of styleNames) {
            styleUrls[id].push(loadUrl(name));
          }
          members[id] = bundleMembers.get(id) ?? [];
        }
        // The stylesheet of each chunk holds the CSS of the style modules in it, so a component
        // gets the stylesheets of the chunks that hold its style module.
        const components: Record<string, string[]> = {};
        for (const chunk of chunks.values()) {
          const sheets = chunk.viteMetadata?.importedCss;
          if (!sheets || sheets.size === 0) {
            continue;
          }
          for (const moduleId of chunk.moduleIds) {
            if (moduleId.endsWith(STYLE_QUERY)) {
              const file = moduleId.slice(0, -STYLE_QUERY.length);
              const urls: string[] = [];
              for (const name of sheets) {
                urls.push(`${base}${name}`);
              }
              components[componentId(file)] = urls;
            }
          }
        }
        const { css, deferred } = cut;
        // A bundle without a chunk would leave its pages without client code. Only the output
        // with the manifest has them: a framework such as Nitro writes other outputs too.
        let hasManifest = false;
        for (const chunk of chunks.values()) {
          hasManifest ||= chunk.moduleIds.includes(`\0${MANIFEST}`);
        }
        for (const root of hasManifest ? bundleMembers.keys() : []) {
          if (chunkUrls[root] === undefined) {
            this.error(`The client build has no chunk for the bundle of ${root}`);
          }
        }
        await mkdir(path.join(clientOut, '.brumate'), { recursive: true });
        const all: string[] = [];
        for (const name of hints) {
          all.push(`${base}${name}`);
        }
        const clientOutput: ClientHints = {
          all,
          bundles: bundleHints,
          chunks: chunkUrls,
          styles: styleUrls,
          members,
          components,
          css,
          deferred,
        };
        // A build of several environments in one process, such as with Nitro, builds the
        // server after the client, with the hints of that client.
        if (hasManifest) {
          builtHints = clientOutput;
          builtIn = resolvedConfig;
          // A new client build starts a round: its servers read its entry and its manifest.
          builtEntry = undefined;
          startedServers.clear();
          closedServers.clear();
        }
        await writeFile(path.join(clientOut, HINTS_FILE), JSON.stringify(clientOutput));
        if (buildId !== undefined) {
          const written: string[] = [];
          for (const item of Object.values(bundle)) {
            written.push(item.fileName);
          }
          const removed = pruneBuilds(clientOut, buildId, written, options.skew?.keep ?? 0);
          if (removed.length > 0) {
            this.info(`Removed the files of ${removed.length} older builds`);
          }
        }
        return;
      }
      if (!options.prerender || !isSsrBuild) {
        return;
      }
      let chunk: (typeof bundle)[string] | undefined;
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk' && item.isEntry && item.name === PRERENDER_ENTRY) {
          chunk = item;
          break;
        }
      }
      if (!chunk) {
        return;
      }
      const settings = {
        ...(options.prerender === true ? {} : options.prerender),
        client: clientDirectory(),
      };
      const written = await prerender(path.join(outDir, chunk.fileName), root, base, settings);
      this.info(`Prerendered ${written.length} pages`);
    },

    // A build of several environments in one process, such as with Nitro, writes the client
    // into the public directory. The manifest was only for the server environments, so it goes
    // after the last of them, which each read it once their routes loaded.
    async closeBundle() {
      const name = this.environment?.name;
      if (this.environment?.config.consumer !== 'server' || !ownManifest || !name) {
        return;
      }
      if (builtIn !== resolvedConfig) {
        return;
      }
      closedServers.add(name);
      // Only the servers that started this round count: one that never builds must not hold it.
      for (const other of startedServers) {
        if (!closedServers.has(other)) {
          return;
        }
      }
      await rm(manifestFile(), { force: true });
    },

    async buildStart() {
      warnedHints = false;
      if (builtIn !== resolvedConfig) {
        builtEntry = undefined;
      } else if (!isServe && this.environment?.config.consumer === 'server') {
        // The first server of a round reads the entry, so the manifest can go before the last
        // one starts. Every server of the round names the same entry.
        startedServers.add(this.environment.name);
        builtEntry ??= readEntry();
      }
      // The shells of an earlier build must not ship with this one.
      if (
        !isServe &&
        !isSsrBuild &&
        options.prerender &&
        usesNitro &&
        this.environment?.config.consumer !== 'server'
      ) {
        clearShells(root);
      }
      if (!isServe) {
        if (isSsrBuild) {
          // The server build names the build of the client, which must come first.
          const client = clientDirectory();
          buildId = process.env.BRUMATE_BUILD || readBuildId(client);
          if (buildId === undefined) {
            this.warn(
              `No ${BUILD_FILE} in ${path.relative(root, client)}, so the server does not know its build ID. Build the client first, or set BRUMATE_BUILD, for skew protection`,
            );
          }
          // Without the bundles of the client, the pages name no client code, and stay static.
          warnWithoutHints((message) => this.warn(message));
        } else if (this.environment?.config.consumer !== 'server' || buildId === undefined) {
          // The servers of a build of several environments keep the ID of the client before them.
          buildId =
            process.env.BRUMATE_BUILD || `${Date.now().toString(36)}${hash(String(Math.random()))}`;
        }
      }
      coreModule = isServe
        ? undefined
        : (await this.resolve('brumate/client', path.join(root, 'index.html')))?.id;
      await scan();
      // A rebuild in watch mode counts the features of the components again.
      builtFeatures = undefined;
      builtBundles = undefined;
      knownFeatures = undefined;
      traceBrowser = undefined;
      loadedComponents.clear();
      writeRouteTypes();
    },

    async resolveId(id, importer, resolveOptions) {
      // A client entry that calls `start` itself gets the hot updates and the devtools, on the dev server only.
      if (
        isServe &&
        id === 'brumate/loader' &&
        !resolveOptions?.ssr &&
        importer !== `\0${START}` &&
        importer !== `\0${DEV_START}`
      ) {
        return `\0${DEV_START}`;
      }
      if (
        id === START ||
        id === DEV_START ||
        id === MANIFEST ||
        id === SERVER ||
        id === ROUTES ||
        id === TESTING ||
        id === BUNDLES ||
        id === CLIENT_BUNDLES ||
        id.startsWith(BUNDLE)
      ) {
        return `\0${id}`;
      }
      // In code that the browser loads, only components import the env file, because the
      // compiler checks that their browser code reads no server variable. It cannot check scripts.
      const env = resolveOptions?.ssr ? undefined : envFile();
      const from = importer?.split('?')[0];
      if (
        env &&
        importer &&
        from &&
        from !== env &&
        isScriptFile(from) &&
        !importer.startsWith('\0') &&
        !importer.includes(SERVER_QUERY) &&
        !importer.includes('/node_modules/')
      ) {
        const resolved = await this.resolve(id, importer, { ...resolveOptions, skipSelf: true });
        if (resolved?.id.split('?')[0] === env) {
          this.error(
            `${relative(from)} imports ${relative(env)}, and the browser loads it. Only components can import the env file in code that the browser loads, because the compiler checks what they read. Read the variable in a component or a server function, and pass the value on.`,
          );
        }
        return resolved ?? undefined;
      }
      // In a DOM test, the server version of a component, a file of server functions, or the
      // registry imports the server code of a file of server functions, not its stubs. Other
      // modules stay as they are, so the test and the server code share one copy of each.
      if (
        resolveOptions?.ssr ||
        !importer ||
        (!importer.includes(SERVER_QUERY) &&
          importer !== `\0${SERVER}` &&
          importer !== `\0${ROUTES}`) ||
        id.includes(SERVER_QUERY)
      ) {
        return undefined;
      }
      const resolved = await this.resolve(id, importer, { ...resolveOptions, skipSelf: true });
      if (
        !resolved ||
        resolved.external ||
        resolved.id.includes('?') ||
        (resolved.id.includes('/node_modules/') && !findPackage(packages, resolved.id))
      ) {
        return resolved;
      }
      const file = resolved.id;
      return isScriptFile(file) && existsSync(file) && hasUseServer(readFileSync(file, 'utf8'))
        ? { ...resolved, id: `${file}${SERVER_QUERY}` }
        : resolved;
    },

    async load(id, loadOptions) {
      if (id === PRELOAD_HELPER && !isServe) {
        return preloadHelper(base, relativeUrls);
      }
      // The browser code of the functions of a module of reactive logic, shared by every call.
      if (id.endsWith(SHARED_QUERY)) {
        const module = id.slice(0, -SHARED_QUERY.length);
        this.addWatchFile(module);
        const { code, map } = generateShared({
          path: module,
          source: await readFile(module, 'utf8'),
        });
        return { code, map: { ...map, sources: [module] } };
      }
      if (id === `\0${START}`) {
        return [
          // Without client navigation, the bundle leaves its code out.
          options.navigate === false
            ? "import { startWithoutNavigation as start } from 'brumate/static-loader';"
            : "import { start } from 'brumate/loader';",
          `import { load } from ${JSON.stringify(MANIFEST)};`,
          // On the dev server, an edit of a component can update the page without a reload.
          ...(isServe ? ["import { hotLoad } from 'brumate/hot';"] : []),
          `start({ load${isServe ? ': hotLoad(import.meta.hot, load)' : ''}${serialFile() ? `, serial: () => import(${JSON.stringify(serialFile())})` : ''}, rpc: ${JSON.stringify(rpc)}, navigate: ${JSON.stringify(options.navigate ?? true)}${buildId === undefined ? '' : `, build: ${JSON.stringify(buildId)}`} });`,
          // The devtools listen to the core before it starts. Only the dev server has them.
          ...(isServe && options.devtools !== false
            ? [
                // They show the errors of Vite, such as a compile error after an edit, in place of its overlay.
                `import('brumate/devtools').then((m) => m.installDevtools(${JSON.stringify(INSPECT)}, ${JSON.stringify(rpc)}, ${JSON.stringify({ version: BRUMATE_VERSION, vite: viteVersion })}, import.meta.hot));`,
              ]
            : []),
        ].join('\n');
      }
      if (id === `\0${DEV_START}`) {
        return [
          "import { start as startLoader } from 'brumate/loader';",
          "import { hotLoad } from 'brumate/hot';",
          "export { startWithoutNavigation } from 'brumate/loader';",
          'export function start(options) {',
          '  const stop = startLoader({ ...options, load: hotLoad(import.meta.hot, options.load) });',
          ...(options.devtools !== false
            ? [
                `  import('brumate/devtools').then((m) => m.installDevtools(${JSON.stringify(INSPECT)}, ${JSON.stringify(rpc)}, ${JSON.stringify({ version: BRUMATE_VERSION, vite: viteVersion })}, import.meta.hot));`,
              ]
            : []),
          '  return stop;',
          '}',
        ].join('\n');
      }
      if (id === `\0${MANIFEST}`) {
        return await manifest();
      }
      if (id === `\0${BUNDLES}`) {
        const lines: string[] = [];
        for (const root of [...bundleMembers.keys(), ...styleRoots]) {
          lines.push(
            `  ${JSON.stringify(root)}: () => import(${JSON.stringify(`${BUNDLE}${root}`)}),`,
          );
        }
        return ['export default {', ...lines, '};'].join('\n');
      }
      if (id.startsWith(`\0${BUNDLE}`)) {
        return await bundleModule(id.slice(BUNDLE.length + 1));
      }
      if (id === `\0${CLIENT_BUNDLES}`) {
        const hints = clientHints();
        // A server build of an environment has no `build.ssr`, so only here is its render known.
        warnWithoutHints((message) => this.warn(message));
        const bundles =
          hints.chunks && hints.members
            ? {
                chunks: hints.chunks,
                styles: hints.styles,
                members: hints.members,
                components: hints.components,
                css: hints.css,
                deferred: hints.deferred,
              }
            : undefined;
        return [
          "import { setClientBundles } from 'brumate/server';",
          `setClientBundles(${JSON.stringify(bundles)});`,
        ].join('\n');
      }
      if (id === `\0${SERVER}`) {
        // A DOM test gets the server code of each file too, so its calls can run in the test.
        return serverRegistry(!isServerModule(loadOptions, this.environment));
      }
      if (id === `\0${ROUTES}`) {
        // A build of several environments, such as Nitro's, has no `--ssr` entry to add the route
        // handler to. The server environment that loads the routes emits it as an entry too.
        const environment = this.environment;
        if (
          options.prerender &&
          !isServe &&
          !isSsrBuild &&
          environment?.config.consumer === 'server' &&
          !prerenderEntries.has(environment.name)
        ) {
          if (!rendersInNode(environment)) {
            if (!skippedPrerender.has(environment.name)) {
              skippedPrerender.add(environment.name);
              this.warn(
                `Prerendering is skipped for the ${environment.name} environment: it does not run in Node, and the build renders the pages in Node. Prerender with a server build that runs in Node`,
              );
            }
          } else if (usesNitro && environment.name === 'nitro') {
            // Nitro lists its public files and server assets while this environment bundles, so
            // the pages that the build writes afterward would not ship.
            this.error(
              'The routes load in the nitro environment, so the prerendered pages would be written after Nitro lists its files. Put the entry of the server in src/entry-server.ts, so the routes build in their own environment before Nitro bundles',
            );
          } else {
            prerenderEntries.add(environment.name);
            this.emitFile({ type: 'chunk', id: ROUTES, name: PRERENDER_ENTRY });
          }
        }
        return routeTree(
          !isServerModule(loadOptions, this.environment),
          (message) => this.error(message),
          (message) => this.warn(message),
          isServe && devServer ? await clientEntryUrl(devServer) : undefined,
        );
      }
      if (id === `\0${TESTING}`) {
        const entry = middlewareFile();
        return [
          "import { answerCalls as answer, createMount, createVisit } from 'brumate/testing';",
          `import { load } from ${JSON.stringify(MANIFEST)};`,
          ...(entry
            ? [
                `import * as entry from ${JSON.stringify(entry)};`,
                // A copy, so a file without a default export or `onError` does not make a bundler warn.
                'const { default: middleware, onError, onTrace } = { ...entry };',
              ]
            : []),
          `export const mount = createMount({ load, rpc: ${JSON.stringify(rpc)} });`,
          // The routes and the server code load on the first visit, so a test of components skips them.
          'export const visit = createVisit({',
          '  load,',
          `  rpc: ${JSON.stringify(rpc)},`,
          `  routes: async () => (await import(${JSON.stringify(ROUTES)})).handle,`,
          `  calls: async () => (await import(${JSON.stringify(SERVER)})).handle,`,
          '});',
          // The server code of the app loads on the first call, so a test that makes none skips it.
          'export function answerCalls(options) {',
          `  const server = import(${JSON.stringify(SERVER)});`,
          `  return answer(async () => (await server).functions, { rpc: ${JSON.stringify(rpc)}, ${entry ? 'middleware, onError, onTrace, ' : ''}fileMiddleware: async () => (await server).fileMiddleware, ...options });`,
          '}',
        ].join('\n');
      }
      const [file, query] = id.split('?');
      if (!file?.endsWith('.brm')) {
        return undefined;
      }
      // Vite can add its own parameters, such as `import`.
      const params = new URLSearchParams(query);
      const isStyle = params.has(STYLE_PARAM);
      const isRender = params.has(RENDER_QUERY.slice(1));
      // A test in a browser environment imports the server version of a component with this query.
      const isServer = params.has(SERVER_QUERY.slice(1));
      const isClient = !isServer && (params.has(CLIENT_QUERY.slice(1)) || !loadOptions?.ssr);
      let output: Awaited<ReturnType<typeof compileFile>>;
      try {
        output = await compileFile(file);
        await checkEnvReads(file, output, (specifier, importer) =>
          this.resolve(specifier, importer),
        );
      } catch (error) {
        // The overlay shows the file, the line and the lines around it.
        const { message, frame, loc } = errorPayload(error, root);
        // The file of a package is not under the root, which `errorPayload` resolves its name against.
        this.error({ message, frame, loc: loc && { ...loc, file }, id: file });
      }
      const { source, result } = output;
      if (!isServe && !isSsrBuild && isClient && !isStyle) {
        loadedComponents.add(file);
      }
      // A stylesheet that the component imports, or a module of reactive logic that it calls into,
      // changes the output of the component.
      for (const dependency of [...result.plan.styles.dependencies, ...result.modules]) {
        const normalized = normalizePath(dependency);
        this.addWatchFile(normalized);
        if (!dependents.has(normalized)) {
          dependents.set(normalized, new Set());
        }
        dependents.get(normalized)!.add(file);
      }
      // The style module is the scoped CSS, which Vite's CSS plugin transforms after this.
      if (isStyle) {
        const mark = `${MARK}${hash(file)}`;
        marks.set(mark, componentId(file));
        return { code: `${result.css}\n.${mark}{--b-mark:${mark}}\n`, map: null };
      }
      for (const warning of isClient && !params.has('part') ? result.warnings : []) {
        const { line, column } = getLocation(source, warning.range.start);
        this.warn(`${withCode(warning.message)} (${getFileName(file)}:${line}:${column})`);
      }
      const part = params.get('part');
      let code: string;
      let map: SourceMap | undefined;
      if (isRender) {
        code = result.render;
        map = result.maps.render;
      } else if (part) {
        code = result.parts[part] ?? '';
        map = result.maps.parts[part];
      } else if (isServer) {
        // The components that it renders are server versions too. Only import lines change, which have no mappings.
        code = result.server.replace(/(from\s+(['"])[^'"]+\.brm)\2/g, `$1${SERVER_QUERY}$2`);
        map = result.maps.server;
      } else {
        code = isClient ? result.client : result.server;
        map = isClient ? result.maps.client : result.maps.server;
        // A render in a server build names the bundles of the client build, even when the server
        // calls `render()` itself. The import goes last, so the mappings of the lines stay.
        if (!isClient && !isServe) {
          code += `\nimport ${JSON.stringify(CLIENT_BUNDLES)};`;
        }
      }
      const sources: (string | null)[] = [];
      if (map) {
        for (const [index, name] of map.sources.entries()) {
          sources.push(index === 0 ? file : name);
        }
      }
      // The map points at the file by its path, so the browser shows it under its own name. Code
      // that came from modules of reactive logic points at them, by their paths too.
      // `transform` below removes the types, and Vite chains the two maps.
      return {
        code,
        map: map && {
          ...map,
          sources,
        },
      };
    },

    async transform(code, id, transformOptions) {
      // The spans of the browser: on for the dev server, and for a build whose entry has `onTrace`.
      if (!transformOptions?.ssr && code.includes('__BRUMATE_TRACE__')) {
        traceBrowser ??= resolveTrace(this);
        code = code.replace(
          /(?<!declare const )\b__BRUMATE_TRACE__\b/g,
          String(await traceBrowser),
        );
        // The features of the core are in another file, which the next step reads.
        if (!readsFeatures(code)) {
          return { code, map: null };
        }
      }
      // The client build leaves out the code of the features of the core that no component
      // uses. The dev server and the server build keep every feature, and so does a build with
      // `features: 'all'`, such as one that compiles components in the browser.
      if (!isServe && !isSsrBuild && !transformOptions?.ssr && readsFeatures(code)) {
        const features = options.features === 'all' ? allFeatures() : await buildFeatures();
        return { code: writeFeatures(code, features), map: null };
      }
      const [file] = id.split('?');
      // The browser gets the env file without the server variables, and with the values of the
      // public ones, read now.
      if (file && !transformOptions?.ssr && file === envFile()) {
        try {
          return { code: clientEnvModule(code, file, process.env), map: null };
        } catch (error) {
          this.error((error as Error).message);
        }
      }
      // A file of server functions: the browser gets stubs that call the server instead.
      if (file && isScriptFile(file) && hasUseServer(code)) {
        try {
          const fileId = serverFileId(normalizePath(file));
          // The server runs the file, with calls while a page renders sharing their results.
          if (transformOptions?.ssr) {
            return { code: serverModule(code, file, fileId), map: null };
          }
          // A DOM test imports the server code with the query, which Vite strips no types for.
          if (id.includes(SERVER_QUERY)) {
            let lang: 'ts' | 'tsx' | 'jsx' = 'jsx';
            if (/\.[cm]?ts$/.test(file)) {
              lang = 'ts';
            } else if (file.endsWith('.tsx')) {
              lang = 'tsx';
            }
            const result = await transformWithOxc(serverModule(code, file, fileId), file, {
              lang,
              sourcemap: true,
            });
            return { code: result.code, map: result.map };
          }
          return { code: serverStubs(code, file, fileId, !isServe), map: null };
        } catch (error) {
          this.error((error as Error).message);
        }
      }
      // A script with `bridge()` gets the name of each bridge, which the page state sends.
      if (file && isScriptFile(file) && mayHaveBridge(code)) {
        try {
          const named = nameBridges(code, file, bridgeId(file));
          if (named) {
            return { code: named, map: null };
          }
        } catch (error) {
          this.error((error as Error).message);
        }
      }
      // A module of reactive logic with a signal or a memo at its top level becomes stores. The
      // types stay, and Vite strips them after this plugin.
      if (file && isReactiveModule(file) && !id.endsWith(SHARED_QUERY)) {
        try {
          const compiled = transformModuleSignals({ path: file, source: code });
          if (compiled !== undefined) {
            return { code: compiled, map: null };
          }
        } catch (error) {
          if (error instanceof ModuleError) {
            this.error({ message: error.message, id: file, pos: error.offset });
          }
          throw error;
        }
      }
      // The shared module of a module of reactive logic is TypeScript too, under a query
      // that Vite does not strip types for.
      const shared = isReactiveModule(file ?? '') && id.endsWith(SHARED_QUERY);
      if (
        (!file?.endsWith('.brm') && !shared) ||
        new URLSearchParams(id.split('?')[1]).has(STYLE_PARAM)
      ) {
        return undefined;
      }
      const result = await transformWithOxc(code, `${file}.ts`, { lang: 'ts', sourcemap: true });
      return { code: result.code, map: result.map };
    },

    configureServer(server) {
      devServer = server;
      // Vite watches the root. An edit of a linked package, such as one of a workspace, updates the page too.
      const linked: string[] = [];
      for (const item of packages) {
        if (item.linked) {
          linked.push(...item.directories);
        }
      }
      if (linked.length > 0) {
        server.watcher.add(linked);
      }
      // A change to the dependencies of the app, or to a package's `brumate` field, can change
      // the packages, and with them the config of Vite, so the server restarts.
      const manifests: string[] = [normalizePath(path.join(root, 'package.json'))];
      for (const item of packages) {
        manifests.push(normalizePath(`${item.root}/package.json`));
      }
      server.watcher.add(manifests);
      watchFile = (file) => server.watcher.add(file);
      if (unwatched.size > 0) {
        server.watcher.add([...unwatched]);
        unwatched.clear();
      }
      server.watcher.on('change', (file) => {
        if (
          manifests.includes(normalizePath(file)) &&
          packagesKey(findPackages(root)) !== packagesKey(packages)
        ) {
          void server.restart();
        }
      });
      server.watcher.on('all', (event, file) => {
        workbenchList = undefined;
        // The names of the server variables are part of what each component compiles with.
        if (normalizePath(file) === envFile()) {
          compiled.clear();
        }
        // A stylesheet that a component imports compiles into that component.
        for (const importer of dependents.get(normalizePath(file)) ?? []) {
          compiled.delete(importer);
          for (const module of server.moduleGraph.getModulesByFile(importer) ?? []) {
            server.moduleGraph.invalidateModule(module);
          }
        }
        // A new or removed endpoint or middleware changes the routes.
        if (
          file.endsWith('.ts') &&
          normalizePath(file).startsWith(`${routesDirectory()}/`) &&
          (event === 'add' || event === 'unlink')
        ) {
          for (const module of server.moduleGraph.idToModuleMap.values()) {
            if (module.id === `\0${ROUTES}`) {
              server.moduleGraph.invalidateModule(module);
            }
          }
          writeRouteTypes();
        }
        // A file that becomes, or stops being, a file of server functions changes the registry.
        if (isScriptFile(file)) {
          const normalized = normalizePath(file);
          if (packages.length > 0 && !findPackage(packages, normalized)) {
            const rest: string[] = [];
            for (const item of appScripts) {
              if (item !== normalized) {
                rest.push(item);
              }
            }
            appScripts = rest;
            if (event !== 'unlink') {
              appScripts.push(normalized);
            }
          }
          // A file that gains, or loses, its `bridge` changes the loaders of the manifest.
          const bridged = bridgeId(normalized);
          const hadBridge = bridgeFiles.has(bridged);
          const nowBridge =
            event !== 'unlink' && existsSync(file) && hasBridge(readFileSync(file, 'utf8'), file);
          if (nowBridge) {
            bridgeFiles.set(bridged, normalized);
          } else {
            bridgeFiles.delete(bridged);
          }
          if (hadBridge !== nowBridge) {
            for (const module of server.moduleGraph.idToModuleMap.values()) {
              if (module.id === `\0${MANIFEST}`) {
                server.moduleGraph.invalidateModule(module);
              }
            }
          }
          const id = serverFileId(normalized);
          const before = serverFiles.has(id);
          const after =
            event !== 'unlink' && existsSync(file) && hasUseServer(readFileSync(file, 'utf8'));
          if (after) {
            serverFiles.set(id, normalized);
          } else {
            serverFiles.delete(id);
          }
          if (before !== after) {
            for (const module of server.moduleGraph.idToModuleMap.values()) {
              if (module.id === `\0${SERVER}` || module.id === `\0${ROUTES}`) {
                server.moduleGraph.invalidateModule(module);
              }
            }
          }
        }
        // A changed component is handled by `handleHotUpdate`, which updates the page in place when it can.
        if (!file.endsWith('.brm') || event === 'change') {
          return;
        }
        void scan()
          .then(writeRouteTypes)
          .then(() => {
            for (const module of server.moduleGraph.idToModuleMap.values()) {
              const id = module.id ?? '';
              if (
                id.includes('.brm') ||
                id === `\0${MANIFEST}` ||
                id === `\0${SERVER}` ||
                id === `\0${ROUTES}`
              ) {
                server.moduleGraph.invalidateModule(module);
              }
            }
          });
      });
      server.middlewares.use((request, response, next) => {
        // When the server code runs in Vite, the plugin answers calls with it. A framework that
        // runs it elsewhere, such as Nitro in a worker, answers them in its own server entry.
        const ssr = server.environments.ssr;
        if (
          request.method === 'POST' &&
          request.url?.startsWith(`${rpc}/`) &&
          ssr &&
          isRunnableDevEnvironment(ssr)
        ) {
          void handleDevRPC(server, request, response);
          return;
        }
        // The source of a file that an error names, for the code of the Errors tab. Only files
        // that Vite would serve, by its `server.fs` options.
        if (request.method === 'GET' && request.url?.startsWith(`${SOURCE}?`)) {
          const asked = new URL(request.url, 'http://localhost').searchParams.get('file') ?? '';
          const file = normalizePath(
            path.isAbsolute(asked) && existsSync(asked)
              ? asked
              : path.join(server.config.root, asked),
          );
          if (!existsSync(file) || !isFileLoadingAllowed(server.config, file)) {
            response.statusCode = 404;
            response.end();
            return;
          }
          response.setHeader('content-type', 'text/plain; charset=utf-8');
          response.end(readFileSync(file, 'utf8'));
          return;
        }
        if (request.method === 'GET' && request.url?.startsWith(`${POSITION}?`)) {
          const params = new URL(request.url, 'http://localhost').searchParams;
          void server.environments.client.moduleGraph
            .getModuleByUrl(params.get('url') ?? '')
            .then((module) => {
              const map = module?.transformResult?.map as
                | { sources: (string | null)[]; mappings: string }
                | null
                | undefined;
              const place =
                map && module?.file
                  ? originalPosition(map, Number(params.get('line')), Number(params.get('column')))
                  : undefined;
              // A source that starts with `/` is a path from the root of the app, as Vite writes it.
              const file =
                place &&
                normalizePath(
                  place.source.startsWith('/') && !existsSync(place.source)
                    ? path.join(server.config.root, place.source)
                    : path.resolve(path.dirname(module!.file!), place.source),
                );
              response.setHeader('content-type', 'application/json');
              response.end(JSON.stringify(place ? { ...place, file } : null));
            })
            .catch(next);
          return;
        }
        if (request.method === 'GET' && request.url?.startsWith(WORKBENCH)) {
          void serveWorkbench(server, request, response).catch(next);
          return;
        }
        if (request.method === 'GET' && request.url?.startsWith(`${INSPECT}/`)) {
          void inspectComponent(decodeURIComponent(request.url.slice(INSPECT.length + 1)))
            .then((info) => {
              response.statusCode = info ? 200 : 404;
              response.setHeader('content-type', 'application/json');
              response.end(JSON.stringify(info ?? { error: 'Unknown component' }));
            })
            .catch(next);
          return;
        }
        next();
      });
      // After the middlewares of Vite and the ones above, so only a request that no file or
      // call answers reaches a page.
      return pagesMiddleware(server);
    },

    // A server environment that runs apart from Vite, such as Nitro's worker, keeps the code
    // of components it loaded. A change to a component or to a file that one reads, such as
    // a stylesheet, reloads its server code, so the next render uses the new code.
    async hotUpdate({ file, server, timestamp }) {
      const environment = this.environment;
      if (environment.config.consumer === 'client') {
        return updateClient(file, server, timestamp);
      }
      const normalized = normalizePath(file);
      if (
        !file.endsWith('.brm') &&
        !dependents.has(normalized) &&
        normalized !== middlewareFile() &&
        normalized !== envFile()
      ) {
        // A module that the server code imports, such as data or Markdown that a page renders,
        // changes the HTML of the page, and the browser has no code that could update it. Vite
        // invalidates the module for the next render, and the page reloads to get it.
        if (environment.moduleGraph.getModulesByFile(normalized)?.size) {
          server.environments.client.hot.send({ type: 'full-reload' });
        }
        return undefined;
      }
      const invalidated = new Set<EnvironmentModuleNode>();
      for (const module of environment.moduleGraph.idToModuleMap.values()) {
        const id = module.id ?? '';
        if (id.includes('.brm') || id.startsWith('\0virtual:brumate')) {
          environment.moduleGraph.invalidateModule(module, invalidated, timestamp, true);
        }
      }
      environment.hot.send({ type: 'full-reload' });
      return [];
    },
  };
  return plugin;
}
export { errorPage } from './dev-error.ts';
export type {
  ManifestChunk,
  PrerenderManifest,
  PrerenderOptions,
  PrerenderedPage,
} from './prerender.ts';
export type { Budget, BuildReport } from './report.ts';

/** The names that compiled client code exports, such as `h4`, `u5` and `g`. */
function exportNames(codes: string[]): string[] {
  const names = new Set<string>();
  for (const code of codes) {
    for (const match of code.matchAll(
      /^export (?:async )?(?:function\*? |const |let |var )([\w$]+)|^export \{([^}]*)\}/gm,
    )) {
      if (match[1]) {
        names.add(match[1]);
      }
      for (const item of match[2]?.split(',') ?? []) {
        const name = item
          .trim()
          .split(/\s+as\s+/)
          .pop();
        if (name) {
          names.add(name);
        }
      }
    }
  }
  return [...names];
}
