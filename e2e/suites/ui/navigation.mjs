import { assert } from '../../lib.mjs';

/** Follows the link of the page nav to another page, and waits for its heading. */
async function visit(page, name, heading) {
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name }).click();
  await page.locator('h1', { hasText: heading }).waitFor();
}

export async function steps({ page, url, step }) {
  await step(
    'Navigation: a page that keeps the layout reads its ColorScheme, with no error',
    async () => {
      await page.context().clearCookies();
      await page.goto(`${url}/`, { waitUntil: 'networkidle' });
      // A marker that a full load would remove.
      await page.evaluate(() => (window.kept = true));
      await visit(page, 'Theme', 'Theme');
      await page.locator('.theme-dark').click();
      await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
      await visit(page, 'About', 'About');
      await visit(page, 'Theme', 'Theme');
      assert(
        (await page.locator('.theme-value').textContent()) === 'dark',
        'the route did not read the choice of the layout',
      );
      await page.locator('.theme-light').click();
      await page.waitForFunction(() => document.documentElement.classList.contains('light'));
      await visit(page, 'Parts', '@brumate/ui');
      await page.goBack();
      await page.locator('h1', { hasText: 'Theme' }).waitFor();
      await page.locator('.theme-dark').click();
      await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
      // The later steps run on a light page.
      await page.locator('.theme-light').click();
      await page.waitForFunction(() => document.documentElement.classList.contains('light'));
      assert(await page.evaluate(() => window.kept), 'a page loaded in full');
    },
  );
}
