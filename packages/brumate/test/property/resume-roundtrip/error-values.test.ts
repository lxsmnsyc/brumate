// @vitest-environment happy-dom
/**
 * Errors in the state (RES-01).
 *
 * Oracle: the row of `Error` in website/docs/reference-serialization.md, "Sent".
 */
import { afterEach, describe, expect, it } from 'vitest';
import { resumeScripts, writeState } from './driver.ts';
import type { Resumed } from './driver.ts';

let page: Resumed | undefined;

afterEach(() => {
  page?.stop();
  page = undefined;
});

/** The error of the state after the round trip. */
async function readBack(error: Error): Promise<Error> {
  page = await resumeScripts(await writeState({ 0: { k: 0, s: [error] } }));
  return page.scopes.get(0)!.s[0] as Error;
}

describe('errors in the state', () => {
  it('RES-01: an error keeps its class, name and message', async () => {
    const read = await readBack(new RangeError('m'));
    expect(read).toBeInstanceOf(RangeError);
    expect(read.name).toBe('RangeError');
    expect(read.message).toBe('m');
  });
});
