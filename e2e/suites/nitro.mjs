// The Node build of examples/nitro, as `node .output/server/index.mjs` serves it.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { assert, freePort, repo, startProcess, watch } from '../lib.mjs';

const root = path.join(repo, 'examples/nitro');
const TIMEOUT = 5000;

// The body of a form, the button that submits it, and the entries that the loader posts without
// the second argument of `FormData`. A fourth value is what a browser with the argument reads,
// where it differs.
const FORMS = [
  [
    '<input name=a value=1><button id=go name=op value=delete></button><input name=b value=2>',
    'a=1 op=delete b=2',
  ],
  [
    '<button name=op value=save></button><input id=go type=submit name=op value=delete>',
    'op=delete',
  ],
  ['<input type=submit id=go name=op>', 'op=', 'op=Submit'],
  ['<button id=go name=op></button>', 'op='],
  ['<input name=a value=1><button id=go value=x></button>', 'a=1'],
  ['<input name=a value=1><button id=go name=op value=x disabled></button>', 'a=1'],
  ['<fieldset disabled><button id=go name=op value=x></button></fieldset>', ''],
  [
    '<fieldset disabled><legend><button id=go name=op value=x></button></legend></fieldset>',
    'op=x',
  ],
  ['<input name=a value=1 disabled><button id=go name=op value=x></button>', 'op=x'],
  [
    '<input name=op value=1><button id=go name=op value=2></button><input name=op value=3>',
    'op=1 op=2 op=3',
  ],
  ['<input type=file name=doc><button id=go name=op value=x></button>', 'doc=a.txt:4 op=x'],
  [
    '<input name=a value=1><input id=go type=image name=map><input name=b value=2>',
    'a=1 map= b=2',
    'a=1 map.x=0 map.y=0 b=2',
  ],
  ['<input id=go type=image>', '', 'x=0 y=0'],
  ['<input name=a value=1><button name=op value=x></button>', 'a=1'],
  // The button is outside the form and names it.
  ['<input name=a value=1></form><button id=go form=f name=op value=x></button><form>', 'a=1 op=x'],
];

/**
 * Submits each form of `FORMS` to the loader of the page, and records the entries that it posts
 * and those of the browser with the button. `FormData` loses its second argument meanwhile, as in
 * Chrome 111, and no request leaves the page.
 */
async function readForms(page) {
  return page.evaluate((forms) => {
    const Native = window.FormData;
    // A browser with the argument throws here. Chrome 111 ignores it, so it has no entries of
    // its own to compare with.
    let supported = false;
    try {
      // oxlint-disable-next-line no-new -- only whether it throws counts
      new Native(document.createElement('form'), document.body);
    } catch {
      supported = true;
    }
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- the page runs this function
    function list(data) {
      return [...data]
        .map(([name, value]) =>
          typeof value === 'string' ? `${name}=${value}` : `${name}=${value.name}:${value.size}`,
        )
        .join(' ');
    }
    window.fetch = () => new Promise(() => {});
    return forms.map(([body]) => {
      const host = document.createElement('div');
      host.innerHTML = `<form id=f method=post action=/_brumate/none>${body}</form>`;
      document.body.append(host);
      const form = host.querySelector('form');
      const submitter = host.querySelector('#go');
      const file = host.querySelector('[type=file]');
      if (file) {
        const files = new DataTransfer();
        files.items.add(new File(['text'], 'a.txt'));
        file.files = files.files;
      }
      const own = supported ? list(new Native(form, submitter)) : undefined;
      let posted;
      window.FormData = class extends Native {
        constructor(element) {
          super(element);
          if (element === form) {
            posted = list(this);
          }
        }
      };
      // The event alone, so the browser does not submit the form itself.
      form.dispatchEvent(new SubmitEvent('submit', { submitter, bubbles: true, cancelable: true }));
      window.FormData = Native;
      host.remove();
      return { own, posted };
    });
  }, FORMS);
}

// NODE_ENV=production, because a NODE_ENV of `test` or `development` builds for development.
export const build = [
  ['pnpm', ['--filter', 'example-nitro', 'build'], { env: { NODE_ENV: 'production' } }],
];

export async function start() {
  assert(
    existsSync(path.join(root, '.output/server/index.mjs')),
    'examples/nitro/.output is missing. Run without --no-build.',
  );
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const stop = await startProcess(process.execPath, ['.output/server/index.mjs'], {
    cwd: root,
    env: { PORT: String(port), NODE_ENV: 'production' },
    url,
  });
  return { url, stop };
}

export async function run({ browser, url, runner }) {
  const page = await browser.newPage();
  const errors = watch(page);
  const step = runner.flow('nitro', { page, errors });

  await step('/: the page resumes and its counter counts', async () => {
    await page.goto(`${url}/`, { waitUntil: 'load' });
    await page.locator('h1', { hasText: 'Notes' }).waitFor({ timeout: TIMEOUT });
    await page.evaluate(() => (window.__e2eSamePage = true));
    await page.click('button.count');
    await page
      .locator('button.count', { hasText: 'Clicked 1 times' })
      .waitFor({ timeout: TIMEOUT });
  });

  await step('/: a form calls the server function and refreshes the notes', async () => {
    const note = `From e2e ${Date.now()}`;
    await page.fill('input[name=text]', note);
    await page.click('form button');
    await page.locator('li', { hasText: note }).waitFor({ timeout: TIMEOUT });
    assert(await page.evaluate(() => window.__e2eSamePage === true), 'the form loaded a new page');
    assert(
      (await page.textContent('button.count')).includes('Clicked 1 times'),
      'the counter lost its state',
    );
    await page.fill('input[name=text]', '');
    await page.click('form button');
    await page.locator('p.error', { hasText: 'Write a note' }).waitFor({ timeout: TIMEOUT });
  });

  await step('/: the loader posts the entries of the form and its button', async () => {
    const results = await readForms(page);
    for (const [index, { own, posted }] of results.entries()) {
      const [body, wanted, native = wanted] = FORMS[index];
      assert(posted === wanted, `${body} posts "${posted}", not "${wanted}"`);
      assert(own === undefined || own === native, `the browser reads "${own}" from ${body}`);
    }
  });

  // A form with two buttons: the server reads which one submitted it.
  const choose = runner.flow('nitro', { page, errors });

  await choose('/choose: a form of an $action sends the clicked button', async () => {
    await page.goto(`${url}/choose`, { waitUntil: 'load' });
    await page.click('form.result button[value=delete]');
    await page.locator('p.result', { hasText: 'result: delete' }).waitFor({ timeout: TIMEOUT });
  });

  await choose('/choose: a form that the loader posts sends the clicked button', async () => {
    await page.evaluate(() => (window.__e2eSamePage = true));
    await page.click('form.page button[value=delete]');
    await page.locator('p.chosen', { hasText: 'page: delete' }).waitFor({ timeout: TIMEOUT });
    assert(await page.evaluate(() => window.__e2eSamePage === true), 'the form loaded a new page');
  });
  await page.close();
}
