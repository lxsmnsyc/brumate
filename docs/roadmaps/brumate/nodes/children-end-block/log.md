# Log: children-end-block

- Base 6b86300a. `pnpm --filter brumate test property/scope-lifetimes/children-blocks test/parser.test.ts`: 14 of 149 fail.
- Cause 1: `parser.ts` built the `#key` and `#portal` nodes with `end: this.pos` before the property that called `parseBody`. The other blocks parse the body first.
- Cause 2: in the render module, the closure of `$$b.children` reads the variables of the first render, while a write goes to the slot. A later insert showed current values only when the export of the children replaced the closure.
- First design (branch `wip/children-end-block-exports`, ab841044): pass the export from more children. Dropped for cause 2.
- Now: the closure reads its variables from their slots again. A browser render passes no export. Base ba2e72af.
