// @vitest-environment happy-dom
/**
 * The markers of the page format and the runtime that finds them (TPL-05, TPL-06).
 *
 * A forest is generated as a model: blocks, inserts and items that nest, elements with an
 * anchor, text, and comments that are not markers. It is built as DOM, and the model remembers
 * each end marker. The oracles are the model and `website/docs/page-format.md`: a marker is a
 * comment that starts with a letter of `btilP` and a digit, an end marker starts with `/`, and
 * the key of a block is its scope and anchor without the branch.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  findComment,
  findElement,
  indexMarkers,
  observeMarkers,
  rangeEnd,
  stopObserving,
} from '../../../src/runtime/client/blocks.ts';
import { assertProperty } from '../support/run.ts';
import { arbitraryItems, build, notes } from './forest.ts';
import type { Built, Item } from './forest.ts';

const root = document.createElement('div');

afterEach(clear);

/** Empties the page, so each case has only its own markers. */
function clear(): void {
  stopObserving();
  root.remove();
  root.replaceChildren();
}

function place(items: Item[]): Built {
  clear();
  document.body.append(root);
  const built: Built = { ranges: [], anchors: [] };
  build(items, root, built);
  return built;
}

const arbitraryForest = arbitraryItems(3);

const long = 3_600_000;

describe('markers of the page format', () => {
  it(
    'TPL-06: rangeEnd finds the end marker that closes each start marker, past nested ranges',
    async () => {
      let ranges = 0;
      await assertProperty(arbitraryForest, (items) => {
        const built = place(items);
        for (const { start, end } of built.ranges) {
          ranges++;
          expect(rangeEnd(start)).toBe(end);
        }
      });
      expect(ranges).toBeGreaterThan(0);
    },
    long,
  );

  it(
    'TPL-05: after the markers are indexed, findComment and findElement give the node of the key, and nothing that is not a marker',
    async () => {
      await assertProperty(arbitraryForest, (items) => {
        const built = place(items);
        indexMarkers(document.documentElement);
        for (const { start, key } of built.ranges) {
          expect(findComment(key)).toBe(start);
        }
        for (const { element, scope, anchor } of built.anchors) {
          expect(findElement(scope, anchor)).toBe(element);
        }
        // Comments that only look like markers are not found by any key.
        for (const note of notes) {
          expect(findComment(note)).toBeUndefined();
        }
      });
    },
    long,
  );

  it(
    'TPL-05: markup that others add is found with no index of the page, and after the page changed',
    async () => {
      await assertProperty(arbitraryForest, (items) => {
        // The observer indexes what others insert, as it does for a streamed `#loading` body.
        observeMarkers();
        const built = place(items);
        for (const { start, key } of built.ranges) {
          expect(findComment(key)).toBe(start);
        }
        for (const { element, scope, anchor } of built.anchors) {
          expect(findElement(scope, anchor)).toBe(element);
        }
        // Markers that left the page are not found, and a marker that comes back is.
        const kept = [...root.childNodes];
        root.replaceChildren();
        for (const { key } of built.ranges) {
          expect(findComment(key)).toBeUndefined();
        }
        root.append(...kept);
        for (const { start, key } of built.ranges) {
          expect(findComment(key)).toBe(start);
        }
        stopObserving();
      });
    },
    long,
  );
});
