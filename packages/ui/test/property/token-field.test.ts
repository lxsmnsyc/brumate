// Properties of token-field.ts: normalize and tokenize keep the text and leave no loose text.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { normalize, segmentsText, tokenize } from '../../src/token-field.ts';
import type { TokenSegment } from '../../src/token-field.ts';
import { assertProperty } from './support/run.ts';

const arbText = fc.stringMatching(/^[ a-c#@\n\t]{0,8}$/);
const arbSegment: fc.Arbitrary<TokenSegment> = fc.record({
  type: fc.constantFrom<TokenSegment['type']>('text', 'token'),
  text: arbText,
});
const arbSegments = fc.array(arbSegment, { maxLength: 8 });

/** A token pattern that never matches a space, which `tokenize` documents as the end of a token. */
const patterns = ['\\S+', '[#@]\\S+', '#[a-c]+', 'a*', 'ab|c'];
const arbPattern = fc.constantFrom<string | undefined>(undefined, '', ...patterns);

/** The tokens of a value, in order. */
function tokensOf(segments: readonly TokenSegment[]): string[] {
  const tokens: string[] = [];
  for (const segment of segments) {
    if (segment.type === 'token') {
      tokens.push(segment.text);
    }
  }
  return tokens;
}

/** The places where a value has an empty text or a text next to a text. */
function findLooseText(segments: readonly TokenSegment[]): number[] {
  const places: number[] = [];
  for (const [index, segment] of segments.entries()) {
    const next = segments[index + 1];
    if (segment.type === 'text' && (segment.text === '' || next?.type === 'text')) {
      places.push(index);
    }
  }
  return places;
}

/** The new tokens of a value: the tokens that its input did not have. */
function findNewTokens(input: readonly TokenSegment[], result: readonly TokenSegment[]): string[] {
  const kept = tokensOf(input);
  const found: string[] = [];
  for (const token of tokensOf(result)) {
    if (!kept.includes(token)) {
      found.push(token);
    }
  }
  return found;
}

describe('normalize', () => {
  it('is idempotent', async () => {
    await assertProperty(arbSegments, (segments) => {
      const once = normalize(segments);
      expect(normalize(once)).toEqual(once);
    });
  });

  it('keeps the text and the tokens, and leaves no empty or adjacent text', async () => {
    await assertProperty(arbSegments, (segments) => {
      const before = structuredClone(segments);
      const result = normalize(segments);
      expect(segmentsText(result)).toBe(segmentsText(segments));
      expect(tokensOf(result)).toEqual(tokensOf(segments));
      expect(findLooseText(result)).toEqual([]);
      // The input is not changed.
      expect(segments).toEqual(before);
    });
  });
});

/** A naive reference: a word becomes a token when it matches the whole pattern and a space follows. */
function referenceTokenize(segments: readonly TokenSegment[], pattern: string): TokenSegment[] {
  const whole = new RegExp(`^(?:${pattern})$`);
  const out: TokenSegment[] = [];
  // A word can start in one text segment and end in the next, so adjacent text joins first.
  for (const segment of naiveNormalize([...segments])) {
    if (segment.type === 'token') {
      out.push(segment);
      continue;
    }
    const pieces = segment.text.split(/(\s+)/);
    for (const [index, piece] of pieces.entries()) {
      // A word is every second piece, and a space follows it unless it is the last piece.
      const isWord = index % 2 === 0 && piece !== '';
      const followed = index < pieces.length - 1;
      out.push({ type: isWord && followed && whole.test(piece) ? 'token' : 'text', text: piece });
    }
  }
  return naiveNormalize(out);
}

function naiveNormalize(segments: TokenSegment[]): TokenSegment[] {
  const out: TokenSegment[] = [];
  for (const segment of segments) {
    if (segment.type === 'text' && segment.text === '') {
      continue;
    }
    const last = out.at(-1);
    if (segment.type === 'text' && last?.type === 'text') {
      last.text += segment.text;
    } else {
      out.push({ ...segment });
    }
  }
  return out;
}

describe('tokenize', () => {
  it('keeps the text, makes no empty token, and returns a normal value', async () => {
    await assertProperty(fc.tuple(arbSegments, arbPattern), ([segments, pattern]) => {
      const result = tokenize(segments, pattern);
      expect(segmentsText(result)).toBe(segmentsText(segments));
      expect(findLooseText(result)).toEqual([]);
      // The tokens that were there stay, and in order, among the new ones.
      const kept = tokensOf(segments);
      const found = tokensOf(result);
      let at = 0;
      for (const token of found) {
        if (token === kept[at]) {
          at++;
        }
      }
      expect(at).toBe(kept.length);
      // The new tokens are text that the pattern matched, so they are not blank.
      for (const token of findNewTokens(segments, result)) {
        expect(token).not.toBe('');
        expect(/\s/.test(token)).toBe(false);
      }
    });
  });

  it('is idempotent on a normal value', async () => {
    await assertProperty(fc.tuple(arbSegments, arbPattern), ([loose, pattern]) => {
      const segments = normalize(loose);
      const once = tokenize(segments, pattern);
      expect(tokenize(once, pattern)).toEqual(once);
    });
  });

  // Found by FC_SEED=20261209, shrunk to the text `@` and the text ` ` with pattern `\\S+`. The
  // value is the same text however it is split, but a match does not cross two segments.
  it('gives the same tokens however the text is split in segments', () => {
    const split: TokenSegment[] = [
      { type: 'text', text: '@' },
      { type: 'text', text: ' ' },
    ];
    expect(tokenize(split, '\\S+')).toEqual(tokenize(normalize(split), '\\S+'));
  });

  it('without a pattern only normalizes', async () => {
    await assertProperty(arbSegments, (segments) => {
      expect(tokenize(segments, undefined)).toEqual(normalize(segments));
      expect(tokenize(segments, '')).toEqual(normalize(segments));
    });
  });

  it('makes a token of each whole word that matches and a space follows, as a naive reader does', async () => {
    await assertProperty(
      fc.tuple(arbSegments, fc.constantFrom(...patterns)),
      ([segments, pattern]) => {
        expect(tokenize(segments, pattern)).toEqual(referenceTokenize(segments, pattern));
      },
    );
  });

  it('leaves the word that is still typed as text', async () => {
    await assertProperty(fc.stringMatching(/^[a-c#@]{1,6}$/), (word) => {
      expect(tokenize([{ type: 'text', text: word }], '\\S+')).toEqual([
        { type: 'text', text: word },
      ]);
      expect(tokenize([{ type: 'text', text: `${word} ` }], '\\S+')).toEqual([
        { type: 'token', text: word },
        { type: 'text', text: ' ' },
      ]);
    });
  });
});
