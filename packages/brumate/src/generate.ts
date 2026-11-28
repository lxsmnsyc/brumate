// The code generators, for callers that compile without `compile`. Their
// output carries the marks that `compile` turns into source maps, so these
// remove them.

import type { SFCFile } from './ast.ts';
import { generateClient as client } from './codegen/client.ts';
import { generateRender as render } from './codegen/render.ts';
import { generateServer as server } from './codegen/server.ts';
import type { Plan } from './plan.ts';
import { unmarked } from './sourcemap.ts';

/**
 * Generates the server module.
 * @internal
 */
export function generateServer(file: SFCFile, plan: Plan): string {
  return unmarked(server(file, plan));
}

/**
 * Generates the render module.
 * @internal
 */
export function generateRender(file: SFCFile, plan: Plan): string {
  return unmarked(render(file, plan));
}

/**
 * Generates the client entry and its parts.
 * @internal
 */
export function generateClient(
  file: SFCFile,
  plan: Plan,
  merge?: number,
): ReturnType<typeof client> {
  const result = client(file, plan, merge);
  const parts: Record<string, string> = {};
  for (const [name, code] of Object.entries(result.parts)) {
    parts[name] = unmarked(code);
  }
  return {
    ...result,
    code: unmarked(result.code),
    parts,
  };
}
