/**
 * Runs `compile` for `isolated.ts` in a worker thread, so the caller can stop a compile that does
 * not return. It sorts what happens into an outcome that can cross the thread.
 */
import { parentPort } from 'node:worker_threads';
import { compile } from '../../../src/index.ts';
import { resolveModule } from './sources.ts';

export type Outcome =
  | { kind: 'output' }
  | { kind: 'diagnostics'; codes: string[] }
  | { kind: 'uncoded'; message: string }
  | { kind: 'crash'; message: string };

function attempt(source: string): Outcome {
  try {
    compile(source, { filename: 'Generated.brm', path: '/app/Generated.brm', resolveModule });
    return { kind: 'output' };
  } catch (error) {
    const name = (error as { constructor?: { name?: string } } | null)?.constructor?.name;
    if (name === 'CompileError' || name === 'BrumateError') {
      const message = (error as Error).message;
      const found = [...message.matchAll(/\[(BRM\d{3})\]/g)].map((match) => match[1]!);
      return found.length > 0
        ? { kind: 'diagnostics', codes: found }
        : { kind: 'uncoded', message };
    }
    const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
    return { kind: 'crash', message: text };
  }
}

parentPort!.on('message', (source: string) => {
  parentPort!.postMessage(attempt(source));
});
parentPort!.postMessage('ready');
