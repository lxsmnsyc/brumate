---
type: reference
---

# Plugin options and modules

The options of the Vite plugin, the modules that it provides, the `brumate` command, and the compiler API.

```ts
// vite.config.ts
import brumate from 'brumate/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [brumate({ navigate: { transition: true } })],
});
```

## Options

| Option         | Type                                                      | Default                                                          | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------- | --------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rpc`          | `string`                                                  | `'/_brumate'`                                                    | The URL prefix of server function calls.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `origins`      | `string[]`                                                | `[]`                                                             | Other origins that may call server functions and post forms, such as `'https://app.example.com'`. Calls from other sites answer 403.                                                                                                                                                                                                                                                                                                                                                                        |
| `routes`       | `string`                                                  | `'src/routes'`                                                   | The directory of route files, relative to the root.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `middleware`   | `string \| false`                                         | `'src/middleware.ts'`                                            | The entry middleware, relative to the root. Its default export runs for every request. The default runs only when the file exists. `false` runs none.                                                                                                                                                                                                                                                                                                                                                       |
| `serial`       | `string \| false`                                         | `'src/serial.ts'`                                                | The serial entry, relative to the root, with `plugins` for classes of the app and options of the serializer. See [The serial entry](./reference-serialization.md#the-serial-entry). The default loads only when the file exists.                                                                                                                                                                                                                                                                            |
| `env`          | `string \| false`                                         | `'src/env.ts'`                                                   | The file of environment variables, which calls `defineEnv` from `brumate/env`. The default is used only when the file exists. `false` uses none. See [Environment variables](./environment.md).                                                                                                                                                                                                                                                                                                             |
| `skew`         | `{ keep?: number }`                                       | `{ keep: 0 }`                                                    | Keeps the files of this many earlier builds in the client output, for pages that were open before a deploy. See [Skew protection](./deploying.md#skew-protection).                                                                                                                                                                                                                                                                                                                                          |
| `routeTypes`   | `string \| false`                                         | `'src/brumate-routes.d.ts'`                                      | The declaration file that gives `href` the paths of the routes. The plugin writes it when routes are added or removed. `false` writes none.                                                                                                                                                                                                                                                                                                                                                                 |
| `navigate`     | `boolean \| { transition?: boolean, focus?: boolean }`    | `true`                                                           | Loads pages without a full page load. `{ transition: true }` swaps pages inside a view transition. `{ focus: false }` keeps the focus where it is after a navigation.                                                                                                                                                                                                                                                                                                                                       |
| `prerender`    | `boolean \| PrerenderOptions`                             | `false`                                                          | Writes pages as static HTML files after the server build, or after the server environment under Nitro. `true` renders `/` and the pages its links lead to. See [Prerendering](./deploying.md#prerendering).                                                                                                                                                                                                                                                                                                 |
| `clientOutDir` | `string`                                                  | the client output                                                | The output directory of the client build, relative to the root. The server build reads the manifest (`.vite/manifest.json`, or the `build.manifest` name), the build ID and the hints from it, and prerendering writes pages there. Without it: `prerender.client`, then the output of the client environment when it differs from the server output, such as `.output/public` under Nitro, then `'dist/client'`.                                                                                           |
| `features`     | `'used' \| 'all'`                                         | `'used'`                                                         | The features of the core that the client build keeps. `'used'` leaves out the code of those that no component uses. `'all'` keeps every feature, for an app that compiles components in the browser. See [Client modules](./client-modules.md).                                                                                                                                                                                                                                                             |
| `merge`        | `number`                                                  | `4096`                                                           | A component whose client parts are smaller than this many bytes in all, after minifying, ships them in its entry. `0` keeps one module per part.                                                                                                                                                                                                                                                                                                                                                            |
| `exclude`      | `(directory: string) => boolean`                          | skips `node_modules`, `dist` and directories that start with `.` | Directories that are not searched for `.brm` files.                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `a11y`         | `boolean`                                                 | `true`                                                           | Warns about common accessibility mistakes in markup.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `devtools`     | `boolean`                                                 | `true`                                                           | Adds the devtools button to pages on the dev server, for an entry that imports `virtual:brumate/start` and for one that calls `start` from `brumate/loader`, and shows errors in the devtools in place of Vite's overlay. Builds never have it. A call of `installDevtools` or `hotLoad` in the entry is no longer needed, and is harmless if left. Any browser import of `brumate/loader` on the dev server gets the setup, unless an alias turns `brumate/loader` into a path.                            |
| `trace`        | `boolean \| 'auto'`                                       | `'auto'`                                                         | Whether the client build has the spans of the `onTrace` option of `start` in `brumate/loader`. `'auto'` turns them on when a script under `src/` imports `brumate/loader` or `brumate/static-loader` and names `onTrace`, and always on the dev server; `true` and `false` apply to the dev server too. Set `true` when the entry that passes `onTrace` is elsewhere, such as in a package, or `false` to leave the code out. A build warns when `onTrace` is named in a script that the scan cannot place. |
| `report`       | `boolean`                                                 | `false`                                                          | Prints what the client build ships. See [Inspect and devtools](./inspect.md#build-report).                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `budget`       | `{ loader?: number; route?: number; component?: number }` | none                                                             | Fails the client build when a size goes over it, in bytes after gzip.                                                                                                                                                                                                                                                                                                                                                                                                                                       |

### `PrerenderOptions`

| Option   | Type                                                  | Default           | Meaning                                                                                                               |
| -------- | ----------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| `paths`  | `string[]`                                            | `['/']`           | The paths to render first.                                                                                            |
| `crawl`  | `boolean`                                             | `true`            | Follows links in each rendered page to other pages of the site, and renders them too.                                 |
| `client` | `string`                                              | the client output | The output directory of the client build, relative to the root. Prefer `clientOutDir`. Under Nitro, it is not needed. |
| `head`   | `(manifest: Record<string, ManifestChunk>) => string` | none              | Markup for the head of every page, from the manifest of the client build.                                             |

The client build must run first. The `_error.brm` of the root renders as `404.html`. Under Nitro, a page with a `#defer` block goes to Nitro's server assets as a shell, and the other pages to the client output. See [Prerendering](./deploying.md#prerendering).

## The dev server

Under `vite dev`, the plugin serves the pages. Its middleware runs after Vite's own and after the server function endpoint. It calls `handle` of `virtual:brumate/routes` for each request, of any method, and streams the answer. A request that `handle` leaves, with `undefined`, goes on to Vite. A page that throws answers 500 with [`errorPage`](#errorpageerror-server).

- `appType` defaults to `'custom'` under `vite dev` when the config leaves it unset. `vite preview` is not changed. Vite then has no fallback to a root `index.html`.
- With `server.middlewareMode`, the plugin serves no pages. The server of your own calls `handle`. See [A server of your own](./deploying.md#a-server-of-your-own).
- With Nitro's dev environment, the plugin serves no pages. Nitro calls the entry.
- With an `appType` of `'spa'` or `'mpa'`, the plugin serves no pages and warns once: "brumate pages need `appType: 'custom'`".

`handle` adds the script tags of each page. Under the dev server, they are the Vite client and the client entry, the `input` of the client build, or `virtual:brumate/start` when the app has no entry. In a build, the tag is the client entry from the manifest. See [The script tags](./deploying.md#the-script-tags).

## `errorPage(error, server)`

`brumate/vite` exports `errorPage`, for a dev server of your own that renders with `ssrLoadModule`. `vite dev` uses it itself. It returns a page that shows the error in the **Errors** tab of the devtools. Without the devtools, it shows Vite's error overlay:

```ts
} catch (error) {
  response.statusCode = 500;
  response.setHeader('content-type', 'text/html');
  response.end(errorPage(error, vite));
}
```

- A compile error shows the file, and the lines around its line, highlighted, with the line and the word at the column marked. A click on the file opens it in the editor.
- Other errors show their stack. A click on a place of the stack shows its code.
- The page loads again when a file changes, so a fix shows the page.
- It logs the error in the terminal too.

## Modules

| Import                     | Exports                                                                                                                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `virtual:brumate/start`    | Nothing. Importing it starts the loader with the manifest and the options of the plugin. Import it in the client entry.                                                                     |
| `virtual:brumate/manifest` | `load(id)`, which imports the client module of a component by component ID.                                                                                                                 |
| `virtual:brumate/routes`   | `routes`, the route tree, and `handle(request, options?)`, which answers a request with its page or endpoint, and form posts without scripts. It returns `undefined` when no route matches. |
| `virtual:brumate/server`   | `functions`, every server function by ID, and `handle(request)`, which answers server function calls only.                                                                                  |
| `virtual:brumate/testing`  | `mount` and `answerCalls`, for component tests. See [Testing](./testing.md).                                                                                                                |
| `./App.brm?brumate-server` | The server version of a component, in an environment that would load the client version, such as a test. It imports the server code of `'use server'` files.                                |

A server calls the `handle` of `virtual:brumate/server` for server function calls, and the `handle` of `virtual:brumate/routes` for pages. The second takes the [`DocumentOptions`](./reference-server.md#documentoptions), such as `nonce` and `scripts`. Without `scripts`, it writes the script tags itself, with the nonce. See [Deploying](./deploying.md).

Add `brumate/types` to the `types` of `tsconfig.json` to type these modules and `.brm` imports.

## Packages of components

The plugin also compiles the `.brm`, `.brm.ts` and `'use server'` files of dependencies whose `package.json` has a `brumate` field. Their components join the manifest. Their server functions join `virtual:brumate/server` when the app imports their files. The plugin keeps these packages out of Vite's dep optimizer and compiles them into the server build. See [Publishing components](./packages.md).

## The `brumate` command

```bash
brumate inspect [--json] [files or directories]
brumate check [--json] [--no-types] [files or directories]
brumate skill [folder]
```

- `brumate inspect` shows what each component ships to the browser, and why. See [Inspect and devtools](./inspect.md).
- `brumate check` compiles every `.brm` file and type-checks the project. It prints each problem with its code and a link, and exits with 1 on an error. See [TypeScript](./typescript.md#brumate-check).
- `brumate skill` copies the skill for `.brm` files into `folder/brumate`, for coding agents. It also copies each skill in the `skills` folder of the installed `@brumate/*` packages, such as `folder/brumate-ui`. The folder defaults to `.claude/skills`.

## Compiler API

The `brumate` package exports the compiler, for tools.

| Export                            | What it does                                                                                                                                                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compile(source, options?)`       | Compiles a `.brm` file. Returns `server`, `client`, `parts`, `render`, `css`, `warnings`, `maps` (a source map for each module) and `modules` (the `.brm.ts` modules it calls into). Throws `CompileError` with every error.        |
| `inspect(source, options?)`       | Compiles a file and returns `{ report, text }`, the report of `brumate inspect`.                                                                                                                                                    |
| `analyzeProject(files)`           | Finds, for each file of a map of sources, the props that its parents can change.                                                                                                                                                    |
| `analyzeProjectProps(files)`      | The same, with the parents that change each prop.                                                                                                                                                                                   |
| `analyzeProjectDefers(files)`     | Finds, for each file, the `#defer` blocks that a component of another file can render in the browser, as `BrowserDefer` ranges (`start`, `end`, `component`). The compile of one file reports them as [BRM217](./errors.md#brm217). |
| `toTypeScript(source, filename?)` | The TypeScript that the type checker reads for a file, with source mappings.                                                                                                                                                        |
| `parse(source, options?)`         | The syntax tree of a file. Throws `BrumateError` on a syntax error.                                                                                                                                                                 |

`compile` takes these options:

| Option          | Type                                                     | Meaning                                                                                                                           |
| --------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `filename`      | `string`                                                 | The file name, for messages, the component name and the component ID.                                                             |
| `liveProps`     | `Set<string>`                                            | The props that parents can change, from `analyzeProject`. Without it, every prop can change.                                      |
| `path`          | `string`                                                 | The absolute path of the file, so SCSS and Less can import files next to it.                                                      |
| `merge`         | `number`                                                 | Merges small client parts, as the plugin option does. Defaults to `0`.                                                            |
| `a11y`          | `boolean`                                                | Warns about accessibility mistakes. Defaults to `true`.                                                                           |
| `hideNames`     | `boolean`                                                | Hashes the names of server functions in their IDs. The plugin sets it in builds. Defaults to `false`.                             |
| `resolveModule` | `(specifier, importer) => { path, source } \| undefined` | Reads a [module of reactive logic](./reactive-modules.md) that the file imports. Defaults to reading it from disk next to `path`. |

`inspect` takes the options of `compile`, and `parents`, the parents that change each prop, from `analyzeProjectProps`.

These exports go with them:

| Export                                                               | What it is                                                                                                                                                               |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CompileOptions`, `CompileResult`                                    | The options of `compile` and what it returns. `maps` holds a `SourceMap` (a version 3 map) for each module.                                                              |
| `ReactiveModule`, `ResolveModule`                                    | A module of reactive logic, `{ path, source }`, and the type of the `resolveModule` option.                                                                              |
| `ParseOptions`                                                       | The options of `parse`: `filename`, for messages.                                                                                                                        |
| `InspectOptions`, `InspectReport`, `InspectEntry`                    | The options of `inspect`, and the report that it returns, as the lists of `roots`, `changes` and `state`.                                                                |
| `formatReport(report)`                                               | The text of a report, as `brumate inspect` prints it.                                                                                                                    |
| `CheckOutput`, `CheckMapping`                                        | What `toTypeScript` returns: the `code`, the `mappings` between offsets of the `.brm` file and of the code, and the syntax `error`, if any.                              |
| `Location`, `getLocation(source, offset)`                            | A 1-based `line` and `column`, and the function that finds the one of an offset. `BrumateError` has it as `location`.                                                    |
| `findError(message)`, `errorLink(code)`, `ErrorEntry`                | The entry of the [compile errors](./errors.md) that a message matches, the link to the section of a code, and the type of an entry.                                      |
| `ProjectProps`, `Resolve`, `resolveRelative(specifier, importer)`    | The result of `analyzeProjectProps`, the type of the function that finds the file of an import (the second argument of the `analyzeProject` functions), and its default. |
| `generateShared(module)`, `transformModuleSignals(module, resolve?)` | The shared module of a [module of reactive logic](./reactive-modules.md), as `{ code, map }`, and the code of a module with its signals and memos compiled.              |

The other exports of `brumate` are internal. They serve the compiler, the language tools and the tests: the analysis and its graph (`analyze`, `buildGraph`, `summarize`, `isWithin`, `ComponentUsage`, `Edge`, `GraphNode`, `GraphOptions`), the printers (`printAST`, `printGraph`, `printModel`), the plan and the code generators (`createPlan`, `getComponentName`, `generateClient`, `generateRender`, `generateServer`, `Plan`, `ScopePlan`, `AnchorTarget`), and the helpers of shared modules (`sharedSites`, `SHARED_QUERY`, `SharedSite`). `CompileResult` has the `plan`, `file`, `table` and `locate` fields for these, so read them only through the exports above. They are not listed here, and they can change in any release.

## Related

- [Deploying](./deploying.md): Nitro, a server of your own, prerendering and skew protection.
- [Inspect and devtools](./inspect.md): `brumate inspect`, the build report and the devtools.
- [TypeScript](./typescript.md): `brumate check` and the editor plugin.
- [Testing](./testing.md): `virtual:brumate/testing`.
