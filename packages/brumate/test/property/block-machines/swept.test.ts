// @vitest-environment happy-dom
/**
 * The indexes of comments and elements drop the nodes that left the page (TPL-12).
 */
import { describe, expect, it } from 'vitest';
import { sweepIndexes } from '../../../src/runtime/client/blocks.ts';
import { comments, elements } from '../../../src/runtime/client/state.ts';

describe('a sweep of the indexes', () => {
  it('keeps the nodes in the page and drops the others, once the indexes are large', () => {
    comments.clear();
    elements.clear();
    const kept = document.createComment('b1:0');
    const element = document.createElement('p');
    document.body.append(kept, element);
    comments.set('b1:0', kept);
    elements.set('1:0', element);
    for (let id = 2; id < 3000; id++) {
      comments.set(`b${id}:0`, document.createComment(`b${id}:0`));
      elements.set(`${id}:0`, document.createElement('p'));
    }
    sweepIndexes();
    expect([...comments]).toEqual([['b1:0', kept]]);
    expect([...elements]).toEqual([['1:0', element]]);
  });
});
