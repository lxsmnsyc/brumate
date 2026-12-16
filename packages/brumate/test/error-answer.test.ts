import { describe, expect, it } from 'vitest';
import { fromJSON, toJSON } from 'seroval';
import { storePlugins } from '../src/runtime/serial.ts';
import { fromChunkStream, toChunkStream } from '../src/runtime/stream.ts';

/** The error that the page tests use: wrapped, with a field that holds a secret. */
function wrapped(): Error {
  return Object.assign(new RangeError('m', { cause: new Error('SECRET-cause') }), {
    token: 'SECRET-token',
  });
}

describe('an error in the answer of a server function', () => {
  it('keeps the class, name and message only', async () => {
    const answer = (await fromChunkStream(toChunkStream({ error: wrapped() }))) as {
      error: Error;
    };
    expect(answer.error).toBeInstanceOf(RangeError);
    expect(answer.error.name).toBe('RangeError');
    expect(answer.error.message).toBe('m');
    expect(Object.getOwnPropertyNames(answer.error).filter((key) => key !== 'stack')).toEqual([
      'message',
    ]);
    expect('cause' in answer.error).toBe(false);
  });

  it('keeps the name of a subclass and sends an AggregateError as an Error named so', async () => {
    class Custom extends TypeError {
      override name = 'Custom';
    }
    const answer = (await fromChunkStream(
      toChunkStream([new Custom('c'), new AggregateError([new Error('SECRET-inner')], 'agg')]),
    )) as Error[];
    expect(answer[0]).toBeInstanceOf(TypeError);
    expect(answer[0]!.name).toBe('Custom');
    expect(answer[1]!.name).toBe('AggregateError');
    expect(answer[1]!.message).toBe('agg');
    expect('errors' in answer[1]!).toBe(false);
  });
});

describe('an error in a value that stays on the server', () => {
  it('keeps the cause and the fields', () => {
    const text = JSON.parse(
      JSON.stringify(toJSON({ error: wrapped() }, { plugins: storePlugins })),
    );
    const { error } = fromJSON<{ error: Error & { token: string } }>(text, {
      plugins: storePlugins,
    });
    expect(error.token).toBe('SECRET-token');
    expect((error.cause as Error).message).toBe('SECRET-cause');
  });
});
