// Client navigation to a page that streams, in an app whose root layout renders no `<html>`. Its
// response has no `</html>` to end the first render. The suite writes a small app into e2e/.output,
// builds it with the Vite of examples/todos, and serves the build.
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assert, exec, repo, serveBuild, watch, watchPolicy } from '../lib.mjs';

const root = path.join(repo, 'e2e/.output/fragment');
const TIMEOUT = 5000;

const FILES = {
  'package.json': '{ "name": "fragment", "private": true, "type": "module" }\n',
  'vite.config.ts': `import brumate from 'brumate/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [brumate()],
  build: { rolldownOptions: { input: 'src/client.ts' } },
});
`,
  'src/client.ts': `import 'virtual:brumate/start';\n`,
  'src/server.ts': `export { handle } from 'virtual:brumate/server';
export { handle as route } from 'virtual:brumate/routes';
`,
  'src/later.ts': `export function later(value: string, ms: number): Promise<string> {
  return new Promise((done) => setTimeout(() => done(value), ms));
}
`,
  'src/routes/_layout.brm': `<script>
  import { $props } from 'brumate/signals';

  const { children } = $props<{ children?: unknown }>();
</script>

<nav><a href="/a">a</a> <a href="/stream">stream</a></nav>
<main>{children}</main>
`,
  'src/routes/a.brm': `<h1>a</h1>\n`,
  // The second body settles before the first, and the third is inside the first.
  'src/routes/stream.brm': `<script>
  import { $memo } from 'brumate/signals';
  import { later } from '../later.ts';

  const first = $memo(later('one', 900));
  const second = $memo(later('two', 600));
  const inner = $memo(later('three', 1200));
</script>

<h1>stream</h1>
#loading (first) {
  <p class="body">{first}</p>
  #loading (inner) {
    <p class="body">{inner}</p>
  } #else {
    <i>wait</i>
  }
} #else {
  <i>wait</i>
}
#loading (second) {
  <p class="body">{second}</p>
} #else {
  <i>wait</i>
}
`,
};

// The build of the package is enough: `pnpm build` of the run makes it.
export const build = [];

/** Writes the app, builds it, and serves the build. */
export async function start() {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(path.join(root, 'src/routes'), { recursive: true });
  for (const [name, code] of Object.entries(FILES)) {
    writeFileSync(path.join(root, name), code);
  }
  const modules = path.join(repo, 'examples/todos/node_modules');
  symlinkSync(modules, path.join(root, 'node_modules'), 'junction');
  const vite = path.join(modules, 'vite/bin/vite.js');
  await exec('node', [vite, 'build', '--outDir', 'dist/client'], { cwd: root });
  await exec('node', [vite, 'build', '--ssr', 'src/server.ts', '--outDir', 'dist/server'], {
    cwd: root,
  });
  return serveBuild(root);
}

export async function run({ browser, url, runner }) {
  const page = await browser.newPage();
  const errors = watch(page);
  watchPolicy(page, errors);
  const step = runner.flow('fragment', { page, errors });
  function readTexts(selector) {
    return page.locator(selector).allTextContents();
  }
  function waitForBodies(count) {
    return page.waitForFunction(
      (expected) => document.querySelectorAll('.body').length === expected,
      count,
      { timeout: TIMEOUT },
    );
  }

  await step('a navigation shows the fallbacks, then the bodies', async () => {
    await page.goto(`${url}/a`);
    await page.evaluate(() => (window.kept = document.querySelector('nav')));
    await page.click('a[href="/stream"]');
    await page.waitForSelector('main i', { timeout: TIMEOUT });
    assert((await readTexts('.body')).length === 0, 'a body shows with the fallbacks');
    await waitForBodies(3);
    const bodies = (await readTexts('.body')).join();
    assert(bodies === 'one,three,two', `the bodies are ${bodies}`);
    assert((await readTexts('main i')).length === 0, 'a fallback stays');
    assert(
      await page.evaluate(() => window.kept === document.querySelector('nav')),
      'the layout did not stay',
    );
  });

  await step('going back before the bodies arrive drops them', async () => {
    await page.click('a[href="/a"]');
    await page.waitForSelector('h1:text-is("a")', { timeout: TIMEOUT });
    await page.click('a[href="/stream"]');
    await page.waitForSelector('main i', { timeout: TIMEOUT });
    await page.goBack();
    await page.waitForSelector('h1:text-is("a")', { timeout: TIMEOUT });
    // Past the time of the last body.
    await page.waitForTimeout(1500);
    assert((await readTexts('.body, main i')).length === 0, 'the page that was left shows');
  });

  await page.close();
}
