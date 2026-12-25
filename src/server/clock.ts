import { readFileSync } from 'node:fs';

export type Clock = () => Date;

/** The real time, or the time in a file, which the tests move (SPEC.md, C-005). */
export function createClock(env: NodeJS.ProcessEnv): Clock {
  const file = env['DOCKET_TEST_CLOCK'];
  if (file === undefined) {
    return () => new Date();
  }
  if (env['NODE_ENV'] === 'production') {
    throw new Error('DOCKET_TEST_CLOCK is for tests only. Remove it in production.');
  }
  return () => new Date(readFileSync(file, 'utf8').trim());
}
