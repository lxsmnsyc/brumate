---
'brumate': patch
---

Fixes for builds that failed or pages that broke:

- A build with `verbatimModuleSyntax` no longer fails with `MISSING_EXPORT` on imported types, as it did for `ColorSlider` and other parts of `@brumate/ui`.
- A component whose `<script module>` imports or declares a name can call a function of a `.brm.ts` module that reads the same name.
- Such a function can declare a class, a type, an interface or an enum in its body.
- A component's script can declare a name of its `<script module>` again.
