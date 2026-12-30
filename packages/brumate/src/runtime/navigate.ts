// Client navigation. The loader imports it on the first navigation, so pages
// that never navigate do not load it.

import {
  SHEET,
  WAIT,
  findSheets,
  hasSheet,
  inUse,
  linkPreloads,
  preloadSheets,
  scopes,
  scopesOf,
  sheetKey,
} from './sheets.ts';
import { loadOnce } from './skew.ts';
import { HAS_PRINTED, HAS_SCRIPTS, HAS_STREAMS } from './features.ts';
import { readPrinted } from './html.ts';
import { HTML_END } from './page-end.ts';
import { startTransition } from './view-transitions.ts';
import { trustedHTML, trustedScript } from './trusted.ts';
import { TRACE } from './trace-flag.ts';
import type { RequestTrace } from './trace-browser.ts';
export interface Visit {
  url: string;
  /** For a form that posts to a server function. */
  init?: RequestInit;
  /** False for the back and forward buttons, which already changed the history. */
  push: boolean;
  /**
   * Runs before the new page replaces the old one. `partial` is true when
   * the page keeps its layouts and replaces only some routes.
   */
  leave: (partial: boolean) => Promise<void>;
  /** Runs after the first render of the new page is in the document. */
  enter: () => void;
  /** Swaps the page inside a view transition, where the browser has them. */
  transition?: boolean;
  /** Scrolls to the top of the new page, or to its hash. Defaults to true. */
  scroll?: boolean;
  /** Moves the focus to the new content, as a full page load does. Defaults to false. */
  focus?: boolean;
  /**
   * Loads the page after a server function changed something, as for a
   * redirect from one. As a form does, it replaces the whole page, and does
   * not use a page that a link loaded early.
   */
  reload?: boolean;
  /**
   * The ID of the build of this page. A page of another build loads in
   * full, because the layouts that stay are code of this one.
   */
  build?: string;
  /** The span of the navigation, when the page has `onTrace`. */
  trace?: RequestTrace;
}

/**
 * Runs `update` inside a view transition, with a type that tells how the page
 * was reached: `push` for a link, `traverse` for the back and forward
 * buttons, and `form` for a form. Without transitions, it runs `update`.
 */
async function transition(visit: Visit, update: () => void): Promise<void> {
  if (!visit.transition || typeof document.startViewTransition !== 'function') {
    update();
    return;
  }
  let type = 'traverse';
  if (visit.init || visit.reload) {
    type = 'form';
  } else if (visit.push) {
    type = 'push';
  }
  const started = startTransition(update, [type]);
  await started.updateCallbackDone;
}

let controller: AbortController | undefined;

const STATE = 'script[b-state]';
// A route that a block of its layout renders has a scope ID with a dot, such as `3.0`.
const REGION = /^R(-?[\d.]+):([^:]+):([\d.]+):([^:]*)(?::([\d.]+))?$/;

/** A route slot in the page, between `<!--R…-->` and `<!--/R-->`. */
interface Region {
  /** The scope of the layout that renders the slot, as the comment writes it. */
  layout: string;
  name: string;
  /** The scope of the route in the slot. */
  root: string;
  key: string;
  /** The scope that holds the slot, when a component around it does. */
  holder: string | undefined;
  start: Comment;
  end: Comment;
  children: Region[];
}

/** Finds the route slots in a document, nested as the routes are. */
function regions(root: Node): Region[] {
  const top: Region[] = [];
  const stack: Region[] = [];
  const walker = (root.ownerDocument ?? (root as Document)).createTreeWalker(root, 128);
  for (
    let node = walker.nextNode() as Comment | null;
    node;
    node = walker.nextNode() as Comment | null
  ) {
    const match = REGION.exec(node.data);
    if (match) {
      const region: Region = {
        layout: match[1]!,
        name: match[2]!,
        root: match[3]!,
        key: decodeURIComponent(match[4]!),
        holder: match[5],
        start: node,
        end: node,
        children: [],
      };
      (stack.at(-1)?.children ?? top).push(region);
      stack.push(region);
    } else if (node.data === '/R' && stack.length > 0) {
      stack.pop()!.end = node;
    }
  }
  return top;
}

interface Plan {
  /** Old slots and the new slots that replace them. */
  replace: [Region, Region][];
  alias: Map<string, string>;
}

/**
 * Pairs the slots of the old and the new page by name. A layout with the
 * same key stays, and its slots are compared in turn. Any other route is
 * replaced. Returns undefined when the pages do not line up.
 */
function plan(old: Region[], next: Region[], result: Plan): Plan | undefined {
  // The slots of one list are of one layout: those of a nested layout are in the `children` of
  // the slot that holds it.
  for (const region of next) {
    // A slot that a layout shows more than once has no one place to pair, so the whole page is
    // replaced.
    let before: Region | undefined;
    for (const item of old) {
      if (item.name === region.name) {
        if (before) {
          return undefined;
        }
        before = item;
      }
    }
    for (const other of next) {
      if (other !== region && other.name === region.name) {
        return undefined;
      }
    }
    if (!before) {
      return undefined;
    }
    result.alias.set(region.layout, before.layout);
    // The component around the slot, whose contexts the new route reads.
    if (region.holder && before.holder) {
      result.alias.set(region.holder, before.holder);
    }
    if (before.key === region.key && region.children.length > 0) {
      // The layout stays, so its new scope stands for the old one.
      result.alias.set(region.root, before.root);
      if (!plan(before.children, region.children, result)) {
        return undefined;
      }
    } else {
      result.replace.push([before, region]);
    }
  }
  return result;
}

function between(start: Node, end: Node): Node[] {
  const nodes = [start];
  for (let node = start.nextSibling; node && nodes.at(-1) !== end; node = node.nextSibling) {
    nodes.push(node);
  }
  return nodes;
}

/**
 * The server writes a component's stylesheet before its first instance, so
 * an old route can hold the stylesheet of a component that a kept layout
 * still shows. Such a stylesheet moves to the head. The others go with the
 * route, so the page keeps only the CSS of the components that it shows.
 */
function keepStyles(removed: HTMLStyleElement[]): void {
  for (const style of removed) {
    const id = style.getAttribute('b-style')!;
    // The component ID ends with the hash that scopes its elements, as `b-c-<hash>`.
    const attribute = `b-c-${id.slice(id.lastIndexOf('_') + 1)}`;
    const present = document.querySelector(`style[b-style="${CSS.escape(id)}"]`);
    if (!present && document.querySelector(`[${attribute}]`)) {
      document.head.append(style);
    }
  }
}

/**
 * True when a slot's end comment is a sibling of its start comment. The end
 * comes after the start in the document, so it then follows it.
 */
function complete(region: Region): boolean {
  return region.start.parentNode === region.end.parentNode;
}

/**
 * Plans to replace only the routes that change, when the new page has the
 * same root route as the current one. Returns undefined when it cannot.
 */
function planRoutes(next: Document, state: Element | null, requested: number): Plan | undefined {
  const scripts = document.querySelectorAll(`${STATE}[b-route]`);
  const route = scripts[scripts.length - 1]?.getAttribute('b-route');
  if (!route || state?.getAttribute('b-route') !== route) {
    return undefined;
  }
  // A page that did not start its IDs above this one, such as a static file that
  // ignores the request header, would mix its IDs with the kept layouts.
  if (state.getAttribute('b-root') !== String(requested)) {
    return undefined;
  }
  const result = plan(regions(document.body), regions(next.body), {
    replace: [],
    alias: new Map(),
  });
  if (!result || result.replace.length === 0) {
    return undefined;
  }
  for (const [before, region] of result.replace) {
    if (!complete(before) || !complete(region)) {
      return undefined;
    }
  }
  return result;
}

/**
 * Removes the stylesheet links of the head that no element of the page uses: the page keeps only
 * the CSS of the components that it shows. A link counts as used when an element has one of the
 * scopes of its rules. A global stylesheet, one that is not loaded, one that cannot be read and
 * one that a bundle of the page names (a component that the browser renders may need it) stay.
 */
function pruneSheets(): void {
  // An inline style of a component stays while an element of the page has one of its scopes. A
  // style without scopes in its rules is global, and stays.
  for (const style of document.head.querySelectorAll<HTMLStyleElement>('style[b-style]')) {
    if (!inUse([...new Set(style.textContent.match(/b-c-[\w-]+/g) ?? [])])) {
      style.remove();
    }
  }
  const bundled = new Set<string>();
  for (const script of document.querySelectorAll('script[b-load]')) {
    for (const url of script.getAttribute('b-load')!.split(' ')) {
      bundled.add(url.slice(url.lastIndexOf('/') + 1));
    }
  }
  for (const link of document.head.querySelectorAll<HTMLLinkElement>(SHEET)) {
    if (link.hasAttribute('b-bundle')) {
      continue;
    }
    const href = link.getAttribute('href')!;
    if (!bundled.has(href.slice(href.lastIndexOf('/') + 1)) && !inUse(scopesOf(link))) {
      link.remove();
    }
  }
}

/**
 * Moves the stylesheet links that the page still needs out of the routes that go. A link of an
 * old route points at the CSS of a chunk, which can hold the CSS of components that a kept layout
 * shows too. The head gets a copy before the route goes, so the old link applies until the copy
 * does. Returns the links to remove once the copies load, and the copies that turned out useless.
 */
function copySheets(old: Node[]): Map<Element, HTMLLinkElement> {
  const ignore = new Set<Element>();
  const links: HTMLLinkElement[] = [];
  for (const node of old) {
    if (node.nodeType === 1) {
      const element = node as Element;
      for (const link of element.matches(SHEET) ? [element] : findSheets(element)) {
        links.push(link as HTMLLinkElement);
        ignore.add(link);
      }
    }
  }
  const copies = new Map<Element, HTMLLinkElement>();
  for (const link of links) {
    // The scopes come while the link is in the page, and the check comes once the route is out.
    const names = scopesOf(link);
    if (!hasSheet(sheetKey(link), ignore)) {
      const copy = link.cloneNode() as HTMLLinkElement;
      copies.set(link, copy);
      document.head.append(copy);
      scopes.set(copy, names);
    }
  }
  return copies;
}

/** Replaces the routes that change, and keeps the rest of the page. */
function replaceRoutes(next: Document, state: Element, result: Plan): Node[] {
  const added: Node[] = [];
  const removed: HTMLStyleElement[] = [];
  const old: Node[] = [];
  for (const [before, region] of result.replace) {
    const nodes = between(before.start, before.end);
    for (const node of nodes) {
      old.push(node);
      if (node.nodeType === 1) {
        const element = node as Element;
        if (element.matches('style[b-style]')) {
          removed.push(element as HTMLStyleElement);
        }
        removed.push(...element.querySelectorAll<HTMLStyleElement>('style[b-style]'));
      }
    }
    const parent = before.start.parentNode!;
    for (const node of between(region.start, region.end)) {
      added.push(node);
      parent.insertBefore(document.adoptNode(node), before.start);
    }
    // The slot stays in the kept layout, so its comment names the scopes of this page. The next
    // navigation reads them.
    const held = before.holder ? `:${before.holder}` : '';
    const key = encodeURIComponent(region.key);
    (region.start as Comment).data =
      `R${before.layout}:${region.name}:${region.root}:${key}${held}`;
  }
  // The links of the new routes are in the page now, so a URL that both had stays once.
  const copies = copySheets(old);
  for (const node of old) {
    const copy = copies.get(node as Element);
    if (copy) {
      // A link of the route itself stays until its copy applies, so no frame loses the CSS.
      const remove = () => node.parentNode?.removeChild(node);
      copy.addEventListener('load', remove, { once: true });
      copy.addEventListener('error', remove, { once: true });
      setTimeout(remove, WAIT);
    } else {
      node.parentNode?.removeChild(node);
    }
  }
  keepStyles(removed);
  pruneSheets();
  appendPortals(next.body);
  // The core drops the scopes of the old routes, and adds only the scopes of the new ones.
  const dropped: string[] = [];
  const roots: string[] = [];
  for (const [before, region] of result.replace) {
    dropped.push(before.root);
    roots.push(region.root);
  }
  const aliases: string[] = [];
  for (const [from, to] of result.alias) {
    aliases.push(`${from}:${to}`);
  }
  state.setAttribute('b-drop', dropped.join(','));
  state.setAttribute('b-roots', roots.join(','));
  state.setAttribute('b-alias', aliases.join(','));
  // The records run as they are added, after the IDs and these attributes are set.
  for (const script of next.body.querySelectorAll<HTMLScriptElement>(STATE)) {
    document.body.append(runnable(script));
  }
  return added;
}

// The start comment of the content of a `#portal`, as `COMMENT_IDS` reads it. Other comments of
// the body can start with `P` too.
const PORTAL_START = /^P[\d.]+$/;

/**
 * Moves the content of each `#portal` with no target to this page. The server writes it outside
 * the routes, at the end of the body. The core then removes what the layouts that stay wrote.
 */
function appendPortals(body: HTMLElement): void {
  let inside = false;
  let following: ChildNode | null;
  for (let node = body.firstChild; node; node = following) {
    following = node.nextSibling;
    const data = node.nodeType === 8 ? (node as Comment).data : '';
    inside ||= PORTAL_START.test(data);
    if (inside) {
      document.body.append(document.adoptNode(node));
    }
    inside &&= data !== '/P';
  }
}

/** Visually hidden, so only a screen reader reads it. */
const HIDDEN =
  'position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap';

/**
 * Tells a screen reader that the page changed, as a full page load does:
 * the text of `<meta name="brumate-announce">` of the new page, or its title,
 * or its first heading, in a live region of the loader.
 */
function announce(text: string): void {
  let region = document.querySelector<HTMLElement>('[b-announcer]');
  if (!region) {
    region = document.createElement('div');
    region.setAttribute('b-announcer', '');
    region.setAttribute('aria-live', 'assertive');
    region.setAttribute('aria-atomic', 'true');
    region.setAttribute('style', HIDDEN);
    document.body.append(region);
  }
  region.textContent = text;
}

/**
 * Moves the focus to the first `<h1>` of the new content, or to `<main>`,
 * so the next Tab starts there, as after a full page load. An element that
 * cannot take the focus gets `tabindex="-1"` until it loses it.
 */
function moveFocus(added: Node[]): void {
  const elements: Element[] = [];
  for (const node of added) {
    if (node.nodeType === 1) {
      elements.push(node as Element);
    }
  }
  // An added element that is an `<h1>` wins over one that holds an `<h1>`.
  let heading: Element | null | undefined;
  for (const element of elements) {
    if (element.matches('h1')) {
      heading = element;
      break;
    }
  }
  if (!heading) {
    for (const element of elements) {
      heading = element.querySelector('h1');
      if (heading) {
        break;
      }
    }
  }
  const target = (heading ?? document.querySelector('main') ?? document.body) as HTMLElement;
  if (!target.hasAttribute('tabindex') && target !== document.body) {
    target.setAttribute('tabindex', '-1');
    target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
  }
  target.focus({ preventScroll: true });
}

/** Moves the IDs of a page above the IDs of the page in the browser. */
interface Shift {
  /** The number to add to each scope and boundary ID. */
  by: number;
  /** The `b-root` of its state records, which keeps their references apart. */
  root: string;
}

/**
 * A page whose IDs do not start where this page asked, such as a prerendered
 * file on a static host, has its IDs moved before it is read. Returns
 * undefined when the server started them there.
 */
function shiftFor(state: Element | null, requested: number): Shift | undefined {
  if (!state) {
    return undefined;
  }
  const root = Number(state.getAttribute('b-root') ?? 0);
  return root === requested ? undefined : { by: requested - root, root: String(requested) };
}

// An ID inside a `#loading` body is the boundary's ID, a dot and more, such as `5.1`.
const COMMENT_IDS = /^([tb])([\d.]+)(:.*)$|^([ilPq]|q\d+:)([\d.]+)$/;
/** Attributes that hold a scope ID, then `:` and more. */
const SCOPED = ['b-b', 'b-result'];
/** Attributes that hold only a scope or boundary ID. */
const IDS = ['b-v', 'b-l', 'b-h', 'b-next', 'b-held', 'b-gone'];

/**
 * Adds a number to every scope and boundary ID in markup that the server
 * rendered: anchors, markers, swap scripts and state records. The core moves
 * the IDs inside a state record when it reads one with `b-offset`.
 */
function shiftIds(root: Node, shift: Shift): void {
  // An ID inside a boundary moves with its boundary, the number before the first dot.
  function add(value: string): string {
    const dot = value.indexOf('.');
    return dot === -1
      ? String(Number(value) + shift.by)
      : `${Number(value.slice(0, dot)) + shift.by}${value.slice(dot)}`;
  }
  function visit(node: Node): void {
    if (node.nodeType === 8) {
      const comment = node as Comment;
      const region = REGION.exec(comment.data);
      if (region) {
        const layout = region[1]!.startsWith('-') ? region[1]! : add(region[1]!);
        const held = region[5] ? `:${add(region[5])}` : '';
        comment.data = `R${layout}:${region[2]}:${add(region[3]!)}:${region[4]}${held}`;
        return;
      }
      const match = COMMENT_IDS.exec(comment.data);
      if (match) {
        comment.data = match[1]
          ? `${match[1]}${add(match[2]!)}${match[3]}`
          : `${match[4]}${add(match[5]!)}`;
      }
      return;
    }
    if (node.nodeType !== 1) {
      return;
    }
    const element = node as Element;
    for (const name of SCOPED) {
      const value = element.getAttribute(name);
      if (value) {
        const [scope, rest] = value.split(':') as [string, string];
        element.setAttribute(name, `${add(scope)}:${rest}`);
      }
    }
    for (const name of IDS) {
      const value = element.getAttribute(name);
      if (value) {
        // `b-v` can list several IDs.
        element.setAttribute(name, value.split(' ').map(add).join(' '));
      }
    }
    // A handler that a spread passed on names the scope of its owner after `@`, such as
    // `change=Switch#h4@5.0` or `click=App#h2@5@%5B1%5D` with the arguments of `$handler`.
    const on = element.getAttribute('b-on');
    if (on?.includes('@')) {
      const entries: string[] = [];
      for (const entry of on.split(' ')) {
        const [ref, scope, ...args] = entry.split('@');
        entries.push(scope === undefined ? entry : [ref, add(scope), ...args].join('@'));
      }
      element.setAttribute('b-on', entries.join(' '));
    }
    // A `#defer` block: `<trigger>:<boundary>:<base>`. The page now renders from the new base.
    const defer = element.getAttribute('b-defer');
    if (defer) {
      const [trigger, boundary, from] = defer.split(':') as [string, string, string];
      element.setAttribute('b-defer', `${trigger}:${add(boundary)}:${add(from)}`);
    }
    // Only a script can match the state selector, so other elements skip it. The text of a
    // record is not changed: the core moves the IDs in its value when it reads it.
    if (element.localName === 'script' && element.matches(STATE)) {
      element.setAttribute('b-offset', String(shift.by));
      element.setAttribute('b-root', shift.root);
    } else if (element.tagName === 'SCRIPT' && !element.hasAttribute('type')) {
      // The scripts that swap in `#loading` bodies and their head name the boundary.
      element.textContent = trustedScript(
        element.textContent!.replace(
          /\$b([SH])\(("?)([\d.]+)/g,
          (_, kind: string, quote: string, id: string) => `$b${kind}(${quote}${add(id)}`,
        ),
      );
    }
    for (const child of element.tagName === 'TEMPLATE'
      ? (element as HTMLTemplateElement).content.childNodes
      : element.childNodes) {
      visit(child);
    }
  }
  visit(root);
}

/** A number above every scope and boundary ID in the page, for the server to start the next page at. */
function base(): number {
  let value = 0;
  for (const script of document.querySelectorAll(`${STATE}[b-next]`)) {
    value = Math.max(value, Number(script.getAttribute('b-next')));
  }
  return value;
}

/**
 * The Content Security Policy nonce of the page that the browser loaded.
 * Its policy stays for the whole visit, so scripts of later pages need it,
 * not the nonce of their own response. Read once, while a script holds it.
 */
let loadedNonce: string | undefined;

/** The nonce of a script. Browsers hide the attribute once the page loads, and keep the property. */
function readNonce(script: HTMLScriptElement): string | null {
  return script.nonce || script.getAttribute('nonce');
}

function pageNonce(): string | undefined {
  for (const script of loadedNonce ? [] : document.querySelectorAll('script')) {
    loadedNonce = readNonce(script) || undefined;
    if (loadedNonce) {
      break;
    }
  }
  return loadedNonce;
}

/** Copies a script, so the browser runs it. Scripts from a parser that has no window do not run. */
function runnable(script: HTMLScriptElement): HTMLScriptElement {
  const copy = document.createElement('script');
  for (const attribute of script.attributes) {
    if (HAS_SCRIPTS && attribute.name === 'src') {
      // Under `require-trusted-types-for`, a script that the markup holds loads its file this way.
      copy.setAttribute('src', trustedScript(attribute.value, true));
    } else if (attribute.name !== 'nonce') {
      copy.setAttribute(attribute.name, attribute.value);
    }
  }
  // A script that its server gave a nonce runs under the policy of the loaded page.
  const nonce = readNonce(script);
  if (nonce) {
    copy.nonce = pageNonce() ?? nonce;
    // A DOM without the property, such as in tests, reads the attribute.
    copy.setAttribute('nonce', copy.nonce);
  }
  copy.textContent = trustedScript(script.textContent ?? '');
  return copy;
}

/** Moves nodes into the body. Inline scripts, such as the ones that swap in `#loading` bodies, run. */
function append(nodes: Node[], shift: Shift | undefined): void {
  for (const node of nodes) {
    if (shift) {
      shiftIds(node, shift);
    }
    const adopted = document.adoptNode(node);
    const scripts: HTMLScriptElement[] = [];
    if (adopted.nodeType === 1) {
      if ((adopted as Element).matches('script')) {
        scripts.push(adopted as HTMLScriptElement);
      }
      scripts.push(...(adopted as Element).querySelectorAll('script'));
    }
    document.body.append(adopted);
    for (const script of scripts) {
      if (
        !script.src &&
        (!script.type || script.type === 'text/javascript' || script.type === 'module')
      ) {
        script.replaceWith(runnable(script));
      }
    }
  }
}

/**
 * The HTML of a head element, which says whether the new page has the same one. The nonce is left
 * out: each response has its own, and the browser hides the one of the loaded page.
 */
function headHTML(element: Element): string {
  return element.outerHTML.replace(/^(<[^>]*?) nonce="[^"]*"/, '$1');
}

/**
 * Makes the head of the page match the new one, keeping elements that are in both.
 * Returns the scripts that ask to run again, which the caller adds once the body is in place.
 */
function updateHead(next: Document, keepSheets: boolean): HTMLScriptElement[] {
  const rerun: HTMLScriptElement[] = [];
  const keep = new Map<string, Element>();
  // A stylesheet is the same by its URL, and an inline one by its component, not by their markup:
  // with a nonce, the markup differs per request, and they would load again on every navigation.
  const identity = (element: Element): string => {
    if (element.matches(SHEET)) {
      return `sheet:${sheetKey(element)}`;
    }
    return element.matches('style[b-style]')
      ? `style:${element.getAttribute('b-style')}`
      : headHTML(element);
  };
  for (const element of document.head.children) {
    keep.set(identity(element), element);
  }
  // A copy, because adopting an element removes it from the live list.
  // oxlint-disable-next-line unicorn/no-useless-spread
  for (const element of [...next.head.children]) {
    const html = identity(element);
    if (element.matches('script[data-rerun]')) {
      // Never kept: the old copy leaves and a new one runs after the body.
      rerun.push(element as HTMLScriptElement);
    } else if (keep.has(html)) {
      keep.delete(html);
    } else {
      document.head.append(document.adoptNode(element));
    }
  }
  for (const element of keep.values()) {
    // Module scripts stay, because removing them does not unload them, and so do the stylesheets
    // of the bundles that the loader added, whose code stays too.
    if (
      element.matches('script[data-rerun]') ||
      (!(element.tagName === 'SCRIPT' && (element as HTMLScriptElement).src) &&
        !element.hasAttribute('b-bundle') &&
        // Replacing routes keeps the layouts, whose components can use the CSS of these links.
        !(keepSheets && (element.matches(SHEET) || element.matches('style[b-style]'))))
    ) {
      element.remove();
    }
  }
  return rerun;
}

function scroll(url: URL, saved: number | undefined): void {
  if (saved !== undefined) {
    window.scrollTo(0, saved);
    return;
  }
  const target = url.hash && document.getElementById(decodeURIComponent(url.hash.slice(1)));
  if (target) {
    target.scrollIntoView();
  } else {
    window.scrollTo(0, 0);
  }
}

/**
 * Loads a page and replaces the current one with it. The first render of the
 * page replaces the document as soon as it arrives. Markup that the server
 * streams after it, such as `#loading` bodies, follows as it arrives.
 */
// Pages that a link started to load before its click, by URL without the hash.
const prefetched = new Map<
  string,
  { at: number; base: number; response: Promise<Response>; controller: AbortController }
>();

/** How long a page that loaded early is used, in milliseconds. */
const FRESH = 10_000;

/**
 * Starts loading a page before its link is clicked. A click within a few
 * seconds uses the response, so the page arrives sooner.
 */
export function prefetch(url: string): void {
  const key = url.split('#')[0]!;
  const entry = prefetched.get(key);
  if (entry && performance.now() - entry.at < FRESH) {
    return;
  }
  entry?.controller.abort();
  const requested = base();
  const loading = new AbortController();
  const response = fetch(key, {
    headers: { 'x-brumate-base': String(requested) },
    signal: loading.signal,
  });
  const next = { at: performance.now(), base: requested, response, controller: loading };
  // A failed load is not used. The click loads the page again.
  response.catch(() => {
    if (prefetched.get(key) === next) {
      prefetched.delete(key);
    }
  });
  prefetched.set(key, next);
}

/** Stops the pages that loaded early and were not used, so they free their connections. */
function clearPrefetched(): void {
  for (const entry of prefetched.values()) {
    entry.controller.abort();
  }
  prefetched.clear();
}

/** The response of a page that loaded early for these IDs, if it is still fresh. */
function takePrefetched(url: string, requested: number): Promise<Response> | undefined {
  const key = url.split('#')[0]!;
  const entry = prefetched.get(key);
  prefetched.delete(key);
  if (entry && entry.base === requested && performance.now() - entry.at < FRESH) {
    return entry.response;
  }
  entry?.controller.abort();
  return undefined;
}

/** What the devtools learn of a navigation. See `DevtoolsHooks.navigated`. */
export interface NavigationReport {
  url: string;
  /** `push` for a link, `traverse` for the back and forward buttons, `form` for a form or a reload. */
  kind: 'push' | 'traverse' | 'form';
  /** The routes that stayed, by their keys, when only some routes were replaced. */
  kept: string[];
  /** The slots whose route was replaced, with the keys of the old and the new route. */
  replaced: { slot: string; from: string; to: string }[];
  /** True when the whole page was replaced. */
  full: boolean;
  /** How much the IDs of the new page moved, when they did not start where this page asked. */
  shift?: number;
  /** When the navigation started, and how long it took until the page changed. */
  start: number;
  time: number;
}

/** True on the dev server, which has the devtools. A build leaves the report out. */
const DEV = (import.meta as { env?: { DEV?: boolean } }).env?.DEV;

/** Tells the devtools what a navigation kept and replaced. */
function report(
  visit: Visit,
  start: number,
  routes: Plan | undefined,
  shift: Shift | undefined,
): void {
  const hooks = (globalThis as Record<symbol, { navigated?: (report: NavigationReport) => void }>)[
    Symbol.for('brumate.devtools')
  ];
  if (!hooks?.navigated) {
    return;
  }
  // The slots that were replaced, by their start comment, since each walk of the page makes new regions.
  const replaced = new Set<Comment>();
  for (const [before] of routes?.replace ?? []) {
    replaced.add(before.start);
  }
  // The routes of the page before, without those that were replaced or are inside one. The root
  // layout is outside every slot.
  const kept: string[] = [];
  function walk(list: Region[]): void {
    for (const region of list) {
      if (!replaced.has(region.start)) {
        kept.push(region.key);
        walk(region.children);
      }
    }
  }
  if (routes) {
    const scripts = document.querySelectorAll(`${STATE}[b-route]`);
    const root = scripts[scripts.length - 1]?.getAttribute('b-route');
    if (root) {
      kept.push(root);
    }
    walk(regions(document.body));
  }
  let kind: NavigationReport['kind'] = 'traverse';
  if (visit.init || visit.reload) {
    kind = 'form';
  } else if (visit.push) {
    kind = 'push';
  }
  const swaps: { slot: string; from: string; to: string }[] = [];
  for (const [before, after] of routes?.replace ?? []) {
    swaps.push({ slot: after.name, from: before.key, to: after.key });
  }
  hooks.navigated({
    url: visit.url,
    kind,
    kept,
    replaced: swaps,
    full: !routes,
    shift: shift?.by,
    start,
    time: performance.now() - start,
  });
}

export function navigate(visit: Visit): Promise<void> {
  return TRACE && visit.trace ? traced(visit, visit.trace) : load(visit);
}

/** Navigates inside a `brumate.navigation` span, when the page has `onTrace`. */
function traced(visit: Visit, trace: RequestTrace): Promise<void> {
  return load(visit, trace).then(
    // A navigation that ended early, such as one that a later navigation replaced, ends here.
    () => trace.span.end(),
    (error: unknown) => {
      trace.end(undefined, error);
      throw error;
    },
  );
}

async function load(visit: Visit, trace?: RequestTrace): Promise<void> {
  const started = performance.now();
  // Read before the page changes, while the scripts of the loaded page are in it.
  pageNonce();
  controller?.abort();
  const requested = base();
  const current = new AbortController();
  controller = current;
  // The scroll position of the page that is left, for the back button.
  history.replaceState({ ...history.state, scroll: window.scrollY }, '');
  let response: Response;
  try {
    // A page that loaded early, before `onTrace` was set, has no `traceparent`: request it again.
    const early =
      visit.init || visit.reload || (TRACE && trace?.header)
        ? undefined
        : takePrefetched(visit.url, requested);
    const headers = new Headers(visit.init?.headers);
    headers.set('x-brumate-base', String(requested));
    if (TRACE && trace?.header) {
      headers.set('traceparent', trace.header);
    }
    response = await (early ??
      fetch(visit.url, { ...visit.init, headers, signal: current.signal }));
    // Other pages loaded for this page, whose IDs no longer fit the next one.
    clearPrefetched();
  } catch (error) {
    // A later navigation stopped this one.
    if (current.signal.aborted) {
      return;
    }
    location.assign(visit.url);
    throw error;
  }
  if (current.signal.aborted) {
    // A page that loaded early is not tied to the signal, so its body is cancelled here.
    response.body?.cancel().catch(() => {});
    return;
  }
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('text/html') || !response.body) {
    if (!visit.init) {
      // Not a page, such as a file. The browser opens it.
      location.assign(visit.url);
      return;
    }
    // The error of a form post, which a browser without scripts shows as text.
    const text = await response.text();
    response = new Response(
      `<!doctype html><pre>${text.replace(/[&<]/g, (char) => (char === '&' ? '&amp;' : '&lt;'))}</pre>`,
    );
  }
  const url = new URL(response.url || visit.url, location.href);
  url.hash = new URL(visit.url, location.href).hash;
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  // Frees the connection of a page that a later navigation replaced.
  function stop(): void {
    reader.cancel().catch(() => {});
  }
  // Also for a page that loaded early, whose request the signal does not stop.
  current.signal.addEventListener('abort', stop);
  // The next chunk, or nothing once a later navigation started.
  async function read(): Promise<ReadableStreamReadResult<string> | undefined> {
    try {
      const chunk = await reader.read();
      if (!current.signal.aborted) {
        return chunk;
      }
    } catch (error) {
      if (!current.signal.aborted) {
        throw error;
      }
    }
    stop();
    return undefined;
  }

  // What comes after the first render streams in later.
  let text = '';
  let end = -1;
  while (end === -1) {
    // oxlint-disable-next-line no-await-in-loop -- Chunks arrive in order.
    const chunk = await read();
    if (!chunk) {
      return;
    }
    if (chunk.done) {
      end = text.length;
      break;
    }
    // A tag split across chunks starts at the last `<` of the text so far.
    HTML_END.lastIndex = Math.max(0, text.lastIndexOf('<'));
    text += chunk.value;
    const match = HTML_END.exec(text);
    if (match) {
      end = match.index + match[0].length;
    }
  }
  const next = new DOMParser().parseFromString(trustedHTML(text.slice(0, end)), 'text/html');
  linkPreloads(next);
  const state = next.body.querySelector(`${STATE}[b-route]`);
  // A page of another build: the site was deployed since this page loaded, so it loads in full,
  // once for each build. When two builds answer in turn during a deploy, the page swaps in.
  const nextBuild = state?.getAttribute('b-build') ?? undefined;
  if (
    visit.build !== undefined &&
    nextBuild !== undefined &&
    nextBuild !== visit.build &&
    loadOnce(nextBuild)
  ) {
    stop();
    location.assign(url.href);
    return;
  }
  const shift = visit.init ? undefined : shiftFor(state, requested);
  if (shift) {
    // The head holds markup of the page too, such as a `<title>` of `#head` with its anchor.
    shiftIds(next.head, shift);
    shiftIds(next.body, shift);
  }
  // A link keeps the layouts that stay the same. A form, or a redirect from a server
  // function, replaces the whole page, because what it changed can show anywhere on it.
  const routes = visit.init || visit.reload ? undefined : planRoutes(next, state, requested);
  if (DEV) {
    report(visit, started, routes, shift);
  }
  // The stylesheets of the new page load before the swap, so no frame shows it unstyled.
  await preloadSheets(next, current.signal);
  // A newer visit may have taken over while the stylesheets loaded, and the old one must not leave.
  if (current.signal.aborted) {
    stop();
    return;
  }
  await visit.leave(routes !== undefined);
  if (current.signal.aborted) {
    stop();
    return;
  }
  await transition(visit, () => {
    // Only the attributes that a server page sent change. `b-html` names those of this page.
    const root = document.documentElement;
    for (const name of [...(root.getAttribute('b-html') ?? '').split(' '), 'b-html']) {
      if (name && !next.documentElement.hasAttribute(name)) {
        root.removeAttribute(name);
      }
    }
    for (const attribute of next.documentElement.attributes) {
      root.setAttribute(attribute.name, attribute.value);
    }
    // Read before the head moves, because moving the <title> clears it in `next`.
    const title = next.title;
    const announced =
      next.head.querySelector('meta[name="brumate-announce"]')?.getAttribute('content') ||
      title ||
      next.body.querySelector('h1')?.textContent ||
      '';
    const rerun = updateHead(next, routes !== undefined);
    document.title = title;
    const same = url.href === location.href;
    // A change of only the query string, such as a filter, keeps the focus, so typing goes on.
    const samePath = url.pathname === location.pathname;
    const top = window.scrollY;
    // The raw HTML that the new page printed, which its state reads back, is read from the page
    // as it came, since the layouts that stay keep the old markup and drop the new one.
    if (HAS_PRINTED) {
      (globalThis as { $bP?: Record<string, string> }).$bP = {};
      readPrinted(next.body);
    }
    let added: Node[];
    if (routes) {
      added = replaceRoutes(next, state!, routes);
    } else {
      added = [next.body];
      document.body.replaceWith(document.adoptNode(next.body));
      // The state records of the page run in order, so the core reads them when it starts again.
      for (const script of document.body.querySelectorAll<HTMLScriptElement>(STATE)) {
        script.replaceWith(runnable(script));
      }
    }
    // A link to the page itself, or a form that comes back to it, does not add to the history.
    if (visit.push && !same) {
      history.pushState({}, '', url);
    } else if (!same) {
      history.replaceState(history.state, '', url);
    }
    // Scripts that ask to run again read the new body and the new URL.
    for (const script of rerun) {
      document.head.append(runnable(script));
    }
    visit.enter();
    if (visit.scroll === false || ((visit.init || visit.reload) && same)) {
      // A form that comes back to its page keeps the place on the page.
      window.scrollTo(0, top);
    } else {
      scroll(url, visit.push ? undefined : (history.state?.scroll as number | undefined));
    }
    if (!samePath && announced) {
      announce(announced);
    }
    if (visit.focus && !samePath) {
      moveFocus(added);
    }
  });
  if (TRACE && trace) {
    // The page is in the document. Only a page with the state of a route has a pattern to show,
    // with no ID in it. Any other answer, such as an error page, has no route.
    trace.end(
      response.status,
      undefined,
      state ? { 'http.route': trace.route(url.pathname, state.getAttribute('b-params')) } : {},
    );
  }
  if (current.signal.aborted) {
    stop();
    return;
  }

  // Later markup is parsed in a document without a window, so it can arrive
  // in any pieces. A node is complete once the parser has moved past it.
  const sink = document.implementation.createHTMLDocument('');
  sink.open();
  sink.write(trustedHTML('<!doctype html><body>'));
  // The core waits for the record of a scope while records can still come.
  const page = globalThis as { $bL?: number };
  if (HAS_STREAMS) {
    page.$bL = (page.$bL ?? 0) + 1;
  }
  try {
    let rest = text.slice(end);
    for (;;) {
      if (rest) {
        sink.write(trustedHTML(rest));
        append([...sink.body.childNodes].slice(0, -1), shift);
      }
      let chunk: ReadableStreamReadResult<string> | undefined;
      try {
        // oxlint-disable-next-line no-await-in-loop -- Chunks arrive in order.
        chunk = await read();
      } catch (error) {
        // The connection failed, so the bodies that are still missing will not come.
        failPending();
        throw error;
      }
      if (!chunk) {
        return;
      }
      if (chunk.done) {
        break;
      }
      rest = chunk.value;
    }
    sink.close();
    append([...sink.body.childNodes], shift);
    failPending();
  } finally {
    if (HAS_STREAMS) {
      page.$bL!--;
      // A handler of a body that never arrived stops waiting. After a later navigation took
      // over, the handlers of this page wait until its markup is gone, and then do nothing.
      if (!current.signal.aborted) {
        dispatchEvent(new Event('brumate:wake'));
      }
    }
  }
}

/**
 * Called when the stream of a page ends. A `#loading` boundary that still shows its fallback
 * lost its body, such as when the connection dropped. The page gets a `brumate:error` event for
 * each, and the fallback stays.
 */
function failPending(): void {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const id = /^l([\d.]+)$/.exec((node as Comment).data)?.[1];
    // The body of a `#defer` block waits for its trigger. A body that failed on the server was
    // reported by its `b-fail` record.
    if (
      id !== undefined &&
      !(node.previousSibling as Element | null)?.hasAttribute?.('b-defer') &&
      !document.querySelector(`script[b-fail="${id}"]`)
    ) {
      const error = new Error('The page stopped loading before this part arrived');
      window.dispatchEvent(new CustomEvent('brumate:error', { detail: { error } }));
      console.error(error);
    }
  }
}
