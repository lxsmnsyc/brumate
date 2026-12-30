import { describe, expect, it } from 'vitest';
import { parse } from '../src/index.ts';

function error(source: string): string {
  try {
    parse(source, { filename: 'Test.brm' });
  } catch (caught) {
    // The code of the catalog entry sits before the place. The tests name the message.
    return (caught as Error).message.replace(/ \[BRM\d+\]/, '');
  }
  throw new Error('Expected a syntax error');
}

describe('syntax errors', () => {
  it.each([
    ['<p disabled=a+b>x</p>', 'Wrap this attribute value in parentheses (Test.brm:1:13)'],
    ['<a title="a"href="b">x</a>', 'Expected whitespace between attributes (Test.brm:1:13)'],
    ['<div>', 'Unexpected end of file, expected a closing tag (Test.brm:1:6)'],
    ['<div></span>', 'Expected </div> (Test.brm:1:6)'],
    ['<p {a + b}>x</p>', 'Expected a spread or a shorthand attribute (Test.brm:1:4)'],
    ['#if () { x }', 'Expected an expression after #if (Test.brm:1:6)'],
    ['#if (a) x', 'Expected "{" after #if (Test.brm:1:9)'],
    ['#else { x }', '#else must follow its block (Test.brm:1:1)'],
    [
      '#for (item in list) { x }',
      'Expected "item of list" or "item, index of list" after #for (Test.brm:1:7)',
    ],
    ['#try { x }', '#try needs a #catch block (Test.brm:1:11)'],
    [
      '#switch { #default { a } #case (b) { c } }',
      '#default must be the last branch of #switch (Test.brm:1:26)',
    ],
    ['#switch { <p>x</p> }', 'Only #case and #default are allowed in #switch (Test.brm:1:11)'],
    [
      '#client (soon) { x }',
      'The trigger of #client must be "visible", "idle" or "load" (Test.brm:1:10)',
    ],
    ['#offscreen { x }', 'Expected "(" after #offscreen (Test.brm:1:12)'],
    ['#offscreen () { x }', 'Expected an expression after #offscreen (Test.brm:1:13)'],
    [
      '<p>#defer (later) { x }</p>',
      'The trigger of #defer must be "visible", "idle" or "load" (Test.brm:1:12)',
    ],
    [
      '<form onSubmit:prevent=save></form>',
      'Event modifiers in the attribute name were removed. Write onSubmit=(prevent(handler)) with prevent from brumate/events (Test.brm:1:7)',
    ],
    [
      '<window onKeyDown:stop=go />',
      'Event modifiers in the attribute name were removed. Write onKeyDown=(stop(handler)) with stop from brumate/events (Test.brm:1:9)',
    ],
    [
      '<document onClick:once=go />',
      'Event modifiers in the attribute name were removed. Write onClick=(once(handler)) with once from brumate/events (Test.brm:1:11)',
    ],
    [
      '<Item onKeyDown:prevent=go />',
      'Event modifiers in the attribute name were removed. Write onKeyDown=(prevent(handler)) with prevent from brumate/events (Test.brm:1:7)',
    ],
    [
      '<button onClick:self=go>x</button>',
      'Event modifiers in the attribute name were removed. Write onClick=(handler) with the wrappers of brumate/events, since ":self" is not a modifier (Test.brm:1:9)',
    ],
    [
      '<button onClick:later=go>x</button>',
      'Event modifiers in the attribute name were removed. Write onClick=(handler) with the wrappers of brumate/events, since ":later" is not a modifier (Test.brm:1:9)',
    ],
    [
      '<form onSubmit:prevent:stop=go></form>',
      'Event modifiers in the attribute name were removed. Write onSubmit=(prevent(stop(handler))) with prevent and stop from brumate/events (Test.brm:1:7)',
    ],
    [
      '<button onClick:passive=go>x</button>',
      'Event modifiers in the attribute name were removed. Write onClick=(handler), since listeners are passive unless a handler prevents (Test.brm:1:9)',
    ],
    [
      '<input onKeydown=go />',
      '"onKeydown" is not an event name. Write "onKeyDown" (Test.brm:1:8)',
    ],
    [
      '<input {onFocusout} />',
      '"onFocusout" is not an event name. Write "onFocusOut" (Test.brm:1:8)',
    ],
    [
      '<window onHashchange=go />',
      '"onHashchange" is not an event name. Write "onHashChange" (Test.brm:1:9)',
    ],
    [
      '<document onVisibilitychange=go />',
      '"onVisibilitychange" is not an event name. Write "onVisibilityChange" (Test.brm:1:11)',
    ],
    [
      '<window onPointerdown=go />',
      '"onPointerdown" is not an event name. Write "onPointerDown" (Test.brm:1:9)',
    ],
    [
      '<document onDOMContentLoaded=go />',
      '"onDOMContentLoaded" cannot be a handler. The page code loads after the HTML, mostly after this event, and a client navigation never fires it. Run code at load with $client(fn, \'load\') (Test.brm:1:11)',
    ],
    [
      '<window {onDOMContentLoaded} />',
      '"onDOMContentLoaded" cannot be a handler. The page code loads after the HTML, mostly after this event, and a client navigation never fires it. Run code at load with $client(fn, \'load\') (Test.brm:1:9)',
    ],
    [
      '<div onDomContentLoaded=go></div>',
      '"onDomContentLoaded" cannot be a handler. The page code loads after the HTML, mostly after this event, and a client navigation never fires it. Run code at load with $client(fn, \'load\') (Test.brm:1:6)',
    ],
    [
      '<div onWebkitAnimationEnd=go></div>',
      '"onWebkitAnimationEnd" cannot be a handler. The browser fires the prefixed name only. Write onAnimationEnd (Test.brm:1:6)',
    ],
    [
      '<window onDOMNodeInserted=go />',
      '"onDOMNodeInserted" cannot be a handler. The event is removed. Observe the DOM with a MutationObserver (Test.brm:1:9)',
    ],
    [
      '<button onClick="go()">x</button>',
      'An event handler must be an expression, not a string (Test.brm:1:9)',
    ],
    [
      '<p icon=<Icon />>x</p>',
      'Markup is not allowed in attribute values. Use a #template. (Test.brm:1:9)',
    ],
    ['<p ref=(a)>x</p>', 'ref takes $bind, as in ref=$bind(name) (Test.brm:1:8)'],
    [
      '<p prefetch="idle">x</p>',
      'prefetch is removed. The code of the page loads when it starts (Test.brm:1:4)',
    ],
    ['<window onKeyDown=close>', '<window> must end with "/>" (Test.brm:1:24)'],
    ['<window class="a" />', 'Only event handlers are allowed here (Test.brm:1:9)'],
    [
      '<div><script>let a = 1;</script></div>',
      '<script> must be at the top level or at the start of a block (Test.brm:1:6)',
    ],
    [
      '<script>let a = 1;</script><script>let b = 1;</script>',
      'A file can have one <script> (Test.brm:1:28)',
    ],
    ['<p>{}</p>', 'Expected an expression (Test.brm:1:5)'],
  ])('%s', (source, message) => {
    expect(error(source)).toBe(message);
  });
});

describe('#offscreen', () => {
  it('parses the expression and the body', () => {
    const file = parse('#offscreen (tab === 1) {\n  <p>One</p>\n  Text\n}', {
      filename: 'Test.brm',
    });
    const [block] = file.children;
    expect(block?.kind).toBe('offscreen');
    if (block?.kind !== 'offscreen') {
      return;
    }
    expect(block.visible.code).toBe('tab === 1');
    expect(block.body.children.map((child) => child.kind)).toEqual(['element', 'text']);
    expect(block.end).toBe(file.source.length);
  });

  it('keeps #offscreen and #defer as text without a header or a body', () => {
    const file = parse('<p>#offscreen and #defer</p>', { filename: 'Test.brm' });
    const [paragraph] = file.children;
    expect(paragraph?.kind === 'element' && paragraph.children[0]).toMatchObject({
      kind: 'text',
      value: '#offscreen and #defer',
    });
  });
});

describe('#reveal', () => {
  const reveal = (source: string) => parse(source, { filename: 'Test.brm' }).children[0];

  it('parses the order and collapsed, with sequential by default', () => {
    expect(reveal("#reveal ('together') {\n  <p>One</p>\n}")).toMatchObject({
      kind: 'fragment',
      reveal: { order: 'together', collapsed: false },
      children: [{ kind: 'element' }],
    });
    expect(reveal('#reveal (collapsed) {}')).toMatchObject({
      reveal: { order: 'sequential', collapsed: true },
    });
    expect(reveal('#reveal {}')).toMatchObject({
      reveal: { order: 'sequential', collapsed: false },
    });
  });

  it('refuses another order, and collapsed with an order other than sequential', () => {
    expect(() => reveal("#reveal ('random') {}")).toThrow('#reveal takes an order');
    expect(() => reveal("#reveal ('together', collapsed) {}")).toThrow(
      "it needs the order 'sequential', not 'together'",
    );
    expect(() => reveal('#reveal {\n  <script>let a = 1;</script>\n}')).toThrow(
      '#reveal has no script of its own',
    );
  });
});

describe('text', () => {
  it('keeps # that does not start a block', () => {
    const file = parse('<p>C# and #hashtag and #if without parentheses</p>');
    const paragraph = file.children[0];
    expect(paragraph?.kind === 'element' && paragraph.children).toEqual([
      { kind: 'text', start: 3, end: 46, value: 'C# and #hashtag and #if without parentheses' },
    ]);
  });

  it('drops whitespace-only text across lines', () => {
    const file = parse('<ul>\n  <li>a</li>\n</ul>');
    const list = file.children[0];
    expect(list?.kind === 'element' && list.children.map((child) => child.kind)).toEqual([
      'element',
    ]);
  });
});

describe('attribute values', () => {
  it.each([
    ['onClick=increment', 'increment'],
    ['value=props.label', 'props.label'],
    ['label=items[0]?.name', 'items[0]?.name'],
    ['disabled=!valid', '!valid'],
    ['tabIndex=0', '0'],
    ['href=(base + path)', 'base + path'],
    ['id=`item-${id}`', '`item-${id}`'],
    ['items=[1, 2]', '[1, 2]'],
    ['pattern=/a+/g', '/a+/g'],
    ['style={ color: "red" }', '{ color: "red" }'],
    ['onClick=select(item, 1)', 'select(item, 1)'],
  ])('%s', (attribute, code) => {
    const file = parse(`<p ${attribute}>x</p>`);
    const element = file.children[0];
    if (element?.kind !== 'element') {
      throw new Error('Expected an element');
    }
    const value = element.attributes[0];
    let actual: string | undefined;
    if (value && 'value' in value && value.value !== true && typeof value.value !== 'string') {
      actual = value.value.code;
    } else if (value && 'handler' in value) {
      actual = value.handler.code;
    }
    expect(actual).toBe(code);
  });
});

describe('the range of a block', () => {
  /** Each kind of block, as source. */
  const blocks = [
    '#if (a) { b } #else if (c) { d } #else { e }',
    '#for (x of y) { b } #else { c }',
    '#repeat (2) { b } #else { c }',
    '#switch { #case (a) { b } #default { c } }',
    '#key (a) { b }',
    '#try { b } #catch (e) { c }',
    '#loading { b } #else { c }',
    "#client ('load') { b } #else { c }",
    "#defer ('load') { b } #else { c }",
    '#portal { b }',
    '#portal (a) { b }',
    '#head { <title>b</title> }',
    '#offscreen (a) { b }',
  ];

  for (const source of blocks) {
    it(`ends after its last body: ${source}`, () => {
      const [block] = parse(`${source}\n`).children;
      expect(source.slice(block!.start, block!.end)).toBe(source);
    });
  }
});
