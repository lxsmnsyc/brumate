import { readdir, rename } from 'node:fs/promises';
import path from 'node:path';

// Cloudflare Pages answers `/docs/components` with a redirect to `/docs/components/` when the page
// is `docs/components/index.html`, and serves `docs/components.html` at `/docs/components` with
// no redirect. The site links to paths without a trailing slash, so each page moves to
// `<path>.html`. The root `index.html` stays.
const root = path.join(
  path.dirname(path.dirname(new URL(import.meta.url).pathname)),
  'dist/client',
);

async function flattenPages(dir: string): Promise<number> {
  let moved = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === 'assets') {
      continue;
    }
    const child = path.join(dir, entry.name);
    // Deeper pages first.
    // oxlint-disable-next-line no-await-in-loop -- Folders are walked one at a time.
    moved += await flattenPages(child);
    // oxlint-disable-next-line no-await-in-loop -- Read after its subfolders moved their pages.
    const children = await readdir(child);
    if (children.includes('index.html')) {
      // oxlint-disable-next-line no-await-in-loop -- Each move is one rename.
      await rename(path.join(child, 'index.html'), `${child}.html`);
      moved += 1;
    }
  }
  return moved;
}

const moved = await flattenPages(root);
console.log(`Moved ${moved} pages to <path>.html`);
