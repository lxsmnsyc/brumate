import type { Run } from './pages.ts';

/** Runs a script of the stream, as a browser does when it parses it. */
function runScript(script: Element): void {
  // oxlint-disable-next-line no-eval -- The script is a swap from the server.
  (0, eval)(script.textContent!);
}

/**
 * Puts a first render in the document and applies each chunk after it, as the
 * browser does: templates stay, scripts run in order, state records stay in
 * the document without running.
 */
export function applyStream(run: Pick<Run, 'html' | 'state' | 'chunks'>): void {
  // The swaps keep counters on the global object, which a run before this one may have left set.
  resetSwaps();
  document.body.innerHTML = run.html + run.state;
  for (const chunk of run.chunks) {
    const holder = document.createElement('div');
    holder.innerHTML = chunk;
    // A copy: appending a node moves it out of the list.
    // oxlint-disable-next-line no-useless-spread
    for (const node of [...holder.childNodes]) {
      if (node instanceof Element && node.localName === 'script') {
        if (node.hasAttribute('b-state')) {
          document.body.append(node);
        } else {
          runScript(node);
        }
      } else {
        document.body.append(node);
      }
    }
  }
}

/** Puts a render in order in the document. Its page has no swaps. */
export function applyInOrder(run: Pick<Run, 'html' | 'state'>): void {
  document.body.innerHTML = run.html + run.state;
}

/** The markup of the page without its state records. */
export function pageMarkup(): string {
  const copy = document.body.cloneNode(true) as HTMLElement;
  for (const script of copy.querySelectorAll('script')) {
    script.remove();
  }
  return copy.innerHTML;
}

/** The state records of the page, as text. */
export function stateRecords(): string[] {
  return [...document.body.querySelectorAll('script[b-state]')].map((node) => node.textContent!);
}

/** Removes the swap functions that the stream defined, so a second page starts clean. */
export function resetSwaps(): void {
  const scope = globalThis as Record<string, unknown>;
  for (const name of ['$bS', '$bX', '$bR', '$bN', '$bQ', '$bW', '$brm']) {
    delete scope[name];
  }
}

/** The module name that the compiler hashes into handler references, which differs for each compile. */
export function withoutModuleNames(text: string): string {
  return text.replace(/Streaming\d+_[a-z0-9]+/g, 'M');
}

/**
 * Puts the `#catch` markup of `<template b-c>` where the loader of the browser
 * puts it, between the markers of its `#try` block, so a streamed page can be
 * compared with a page in order, which has the markup in place.
 */
export function withCatches(markup: string): string {
  let result = markup;
  const catches = [...markup.matchAll(/<template b-c="([^"]+)">(.*?)<\/template>/g)];
  for (const [whole, key, inner] of catches) {
    result = result.replace(whole!, '');
    const open = `<!--b${key}-->`;
    const start = result.indexOf(open);
    if (start === -1) {
      continue;
    }
    // Find the end marker that closes this block, counting the blocks inside it.
    let depth = 0;
    let at = start + open.length;
    let end = -1;
    for (const match of result.slice(at).matchAll(/<!--(\/b|b[^-]*)-->/g)) {
      if (match[1] === '/b') {
        if (depth === 0) {
          end = at + match.index!;
          break;
        }
        depth--;
      } else {
        depth++;
      }
    }
    if (end !== -1) {
      result = result.slice(0, at) + inner + result.slice(end);
    }
  }
  return result;
}

/**
 * The scopes that state records declare, as `id k p` lines in order. A scope
 * record is `"<id>":{k:<kind>,p:<parent>}`, with a reference prefix when a
 * stream wrote it.
 */
export function scopesOf(records: string[]): string[] {
  const scopes: string[] = [];
  for (const record of records) {
    for (const match of record.matchAll(/"([\d.]+)":(?:\$R\[\d+\]=)?\{k:(\d+),p:([^}]*)\}/g)) {
      scopes.push(`${match[1]} ${match[2]} ${match[3]}`);
    }
  }
  return scopes.toSorted();
}
