# Log: browser-fix-runtime

- Base 50a2624a. Before the change `pnpm check:browsers` reported 5 shipped sites (3 in this node, 2 in ui) and 7 dev sites. With `--dist` on the builds of todos and view-transitions it also reported 6 built sites: `Symbol.dispose` 1, `startViewTransition` 4, `toReversed` 1.
- `Symbol.dispose`: the key is read only when the symbol exists. `Symbol.asyncDispose` on the line above is still read unguarded, so a browser that lacks both symbols still reads the `undefined` property of the value once, as before.
- `startViewTransition`: `?.()` in `begin`. The callers in `events.ts` and `navigate.ts` test `typeof` first, so the call always runs.
- `ClipboardItem`: `startWrite` now holds its body in the `if` that tests the name, which the script reads as a guard.
- No ignore comment used. All guards stay in minified output.
- Todos `jsGzip` in `pnpm bench`: 15206 B on 50a2624a, 15197 B on the branch. The todos bundle holds none of the changed code, so this is noise.
