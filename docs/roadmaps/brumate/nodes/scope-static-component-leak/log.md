# Log: scope-static-component-leak

- Base 92adf321 (release/0.10.1): `pnpm --filter brumate test resume.test.ts -t "nothing that changes"` fails: scopes.size is 3 after the second round, 2 expected (one scope of the leaf stays for each open). Input: test/render/staticLeak.brm, `#if (open) { <StaticLeaf name="bare" /> }`, a leaf with only a prop.
- Branch: the same command passes. `pnpm --filter brumate test`: 131 files, 3940 passed, 1 expected fail.
