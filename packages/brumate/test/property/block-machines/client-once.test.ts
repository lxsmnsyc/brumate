// @vitest-environment happy-dom
/**
 * A `#client` block renders its body once (BLK-05), driven without a page.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { fill } from '../../../src/runtime/client/branches.ts';
import { configure, scopes } from '../../../src/runtime/client/state.ts';

afterEach(() => {
  scopes.clear();
  document.body.innerHTML = '';
});

describe('a fill of a #client block', () => {
  it('replaces the fallback once, however often it is asked', () => {
    configure({ listen: () => {}, load: () => undefined });
    document.body.innerHTML = '<div><!--b1:0--><p>fallback</p><!--/b--></div>';
    const scope = { id: 1, k: 0, s: [] };
    scopes.set(1, scope);
    let renders = 0;
    for (let turn = 0; turn < 2; turn++) {
      fill(scope, 0, () => `<p>body ${++renders}</p>`);
    }
    expect(renders).toBe(1);
    expect(document.querySelector('div')!.textContent).toBe('body 1');
  });
});
