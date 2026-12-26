# Log: remove-tree-changes

- Resumed from a stopped worker's commit 8e19729b. It had removed the counter, the SCP-09 tests and the inventory row.
- Search for `treeChange`: nothing in `packages/brumate/src`, `docs/` outside the roadmaps, `website/docs` or the built `packages/*/dist`.
- Updated the inventory counts table (scopes 21 to 20) and the model comment of `ids.test.ts`, which described the SCP-09 model.
- `pnpm bench --only brumate --scenario todos`: base 229a038e and branch, see outcome.md.
