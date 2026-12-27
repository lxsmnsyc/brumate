# Log: key-resume-equal

- The pin (`it.fails` in `test/property/block-machines/key.test.ts`) is the reproduction on `fd6ff19a`.
- Chose to send the key in the page state, after the slots of the scope. See outcome.md.
- Implemented `$$b.keyed` (server), `sentKey` (client), `sentKeys` (codegen).
- Package suite before `pnpm build`: 8 failures in vite, view-transitions, skill and postcss. vite, view-transitions and skill passed after the build (151 tests), postcss passed alone (12).
