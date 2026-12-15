import { Worker } from 'node:worker_threads';
import type { Outcome } from './compile-worker.ts';

export type { Outcome };

/** An outcome that `compile` did not return within the time limit. */
export type Isolated = Outcome | { kind: 'hang' };

/**
 * Compiles sources in a worker thread. A compile that takes longer than the limit ends the worker
 * and gives `hang`, so a loop in the compiler fails one run and not the whole suite. The worker
 * starts again on the next call. Node 22 before 22.18 needs a flag to run TypeScript.
 */
export class IsolatedCompiler {
  private worker: Worker | undefined;
  private ready: Promise<Worker> | undefined;

  constructor(private readonly limit = 2000) {}

  private start(): Promise<Worker> {
    const execArgv = process.features.typescript ? [] : ['--experimental-strip-types'];
    const worker = new Worker(new URL('./compile-worker.ts', import.meta.url), { execArgv });
    this.worker = worker;
    return new Promise((resolve, reject) => {
      worker.once('error', reject);
      worker.once('message', () => {
        worker.off('error', reject);
        resolve(worker);
      });
    });
  }

  async compile(source: string): Promise<Isolated> {
    this.ready ??= this.start();
    const worker = await this.ready;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        // The compile did not return: end the thread and start a new one for the next call.
        worker.removeAllListeners();
        void worker.terminate();
        this.worker = undefined;
        this.ready = undefined;
        resolve({ kind: 'hang' });
      }, this.limit);
      const onMessage = (outcome: Outcome): void => {
        clearTimeout(timer);
        worker.off('error', onError);
        resolve(outcome);
      };
      const onError = (error: Error): void => {
        clearTimeout(timer);
        worker.off('message', onMessage);
        resolve({ kind: 'crash', message: String(error) });
      };
      worker.once('message', onMessage);
      worker.once('error', onError);
      worker.postMessage(source);
    });
  }

  async stop(): Promise<void> {
    await this.worker?.terminate();
    this.worker = undefined;
    this.ready = undefined;
  }
}
