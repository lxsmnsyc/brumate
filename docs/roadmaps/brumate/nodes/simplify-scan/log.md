# Log: simplify-scan

- Base 9c311771. No candidates list existed.
- Set coverage `include` to `src/**`.
- Ran knip (through `npx`), jscpd (through `npx`), an AST comparison of functions and a declaration reference count.
- First coverage run: 1 of 4557 tests failed (`style-files-postcss.test.ts`, url rewrite). The file passes alone (12 of 12).
