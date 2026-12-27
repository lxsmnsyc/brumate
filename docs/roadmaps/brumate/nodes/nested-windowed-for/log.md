# Log: nested-windowed-for

- Base 7044532c, `npx vitest run test/resume.test.ts -t "windowed list"` in packages/brumate: the two new tests fail, both client modules with `Duplicated export 'w0'`.
- `render/windowedNested.brm` already compiled on the base because its inner list has another anchor number.
- Fix: `nameWindow` in `codegen/markup.ts`, used by both sides.
