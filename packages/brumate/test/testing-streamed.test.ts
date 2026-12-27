// @vitest-environment happy-dom
// `visit` of `brumate/testing` with a page whose root component renders no `<html>`, so its
// response has no `</html>` to end the first render.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { compile } from '../src/index.ts';
import { renderToStream } from '../src/runtime/server.ts';
import type { Component } from '../src/runtime/server.ts';
import { createVisit } from '../src/runtime/testing.ts';
import type { Visited } from '../src/runtime/testing.ts';

const output = resolve(import.meta.dirname, '.output/testing-streamed');

const PAGE = `<script>
  import { $memo, $props } from 'brumate/signals';

  const { value } = $props<{ value: Promise<string> }>();
  const data = $memo(value);
</script>

<h1>Page</h1>
#loading (data) {
  <p class="body">{data}</p>
} #else {
  <i class="wait">wait</i>
}
`;

let page: Visited | undefined;

beforeAll(() => {
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'Page.ts'), compile(PAGE, { filename: 'Page.brm' }).server);
});

afterAll(() => {
  page?.close();
  rmSync(output, { recursive: true, force: true });
});

it('shows the fallback before the body of a page with no `</html>` settles', async () => {
  const module = (await import(pathToFileURL(join(output, 'Page.ts')).href)) as {
    default: Component<object>;
  };
  let settle!: (value: string) => void;
  const value = new Promise<string>((done) => {
    settle = done;
  });
  const visit = createVisit({
    // The page runs no handler, so the module of its component needs no code.
    load: async () => ({}) as never,
    routes: async () => async () => {
      const stream = renderToStream(module.default, { value }, {});
      return new Response(stream.pipeThrough(new TextEncoderStream()), {
        headers: { 'content-type': 'text/html' },
      });
    },
    calls: async () => async () => undefined,
  });

  page = await visit('/');
  expect(page.text('.wait')).toBe('wait');
  settle('ready');
  await vi.waitFor(() => expect(page!.text('.body')).toBe('ready'));
});
