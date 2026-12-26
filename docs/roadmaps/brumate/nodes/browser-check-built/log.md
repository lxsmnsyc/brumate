# Log: browser-check-built

- 2026-12-26, base 375475b2. Reproduced with a scratch app that imports all 122 `.brm` files of `packages/ui/src` (copied to `src/ui`, `brumate({ features: 'all' })`): `vite build --app`, then `node scripts/check-browsers.ts --dist <app>/dist` gives 20 `[api] role` built violations, exit 1.
- `examples/ui` does not use every part, so the scratch app is the proof.
- Chosen: unsure list for `role` and `aria*`, in built files only. A scan of an unminified build keeps the 15 `field.role` reads, so it was rejected.
- A template key matches in a guard only as a key or left of `in`. Matching any template hid one `role` site of the website build (`.includes(`role`)`).
