// How Docket reaches the pages of links: a name becomes addresses, and an address a connection.
// The tests replace only these two with a pretended internet (SPEC.md, C-005). Each check of
// page-read.ts works on the pretended addresses as on the real ones.
import { Resolver } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { z } from 'zod';

export interface Network {
  /** All addresses of a name. The signal ends the lookup. */
  lookup: (name: string, signal: AbortSignal) => Promise<string[]>;
  /** A connection to this address. It must be checked already. */
  connect: (address: string, port: number) => Socket;
}

/** A name can have addresses of one family only. */
function none(error: unknown): string[] {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  if (code === 'ENODATA' || code === 'ENOTFOUND') {
    return [];
  }
  throw error;
}

/**
 * Not `lookup`: it cannot be ended, and holds one of the few threads of the process for as long as
 * a name server does not answer. The files need the same threads.
 */
async function resolve(name: string, signal: AbortSignal): Promise<string[]> {
  // An ended signal sends no event any more.
  signal.throwIfAborted();
  const resolver = new Resolver();
  const end = (): void => {
    resolver.cancel();
  };
  signal.addEventListener('abort', end, { once: true });
  try {
    const answers = await Promise.all([
      resolver.resolve4(name).catch(none),
      resolver.resolve6(name).catch(none),
    ]);
    return answers.flat();
  } finally {
    signal.removeEventListener('abort', end);
    // When one lookup fails, the other one ends too.
    end();
  }
}

const real: Network = {
  lookup: resolve,
  connect: (address, port) => connect({ host: address, port }),
};

const pretendedInternet = z.object({
  /** A list of lists gives the answers of the lookups one by one, and then the last one. */
  names: z.record(z.string(), z.union([z.array(z.string()), z.array(z.array(z.string())).min(1)])),
  /** The local port that serves `<address> <port>`. `*` serves each other one. */
  ports: z.record(z.string(), z.number()),
});

/** Nothing leaves this machine: each connection goes to a local port that the file names. */
function pretended(file: string): Network {
  const lookups = new Map<string, number>();
  const read = (): z.infer<typeof pretendedInternet> =>
    pretendedInternet.parse(JSON.parse(readFileSync(file, 'utf8')));
  return {
    lookup: async (name) => {
      const answers = read().names[name];
      if (answers === undefined) {
        throw new Error('There is no such name.');
      }
      const count = lookups.get(name) ?? 0;
      lookups.set(name, count + 1);
      const addresses = answers.every((answer) => typeof answer === 'string')
        ? answers
        : (answers[Math.min(count, answers.length - 1)] ?? []);
      return Promise.resolve(addresses);
    },
    connect: (address, port) => {
      const { ports } = read();
      const local = ports[`${address} ${port}`] ?? ports['*'];
      if (local === undefined) {
        throw new Error('There is nothing at this address.');
      }
      return connect({ host: '127.0.0.1', port: local });
    },
  };
}

export function createNetwork(env: NodeJS.ProcessEnv): Network {
  const file = env['DOCKET_TEST_NET'];
  if (file === undefined) {
    return real;
  }
  if (env['NODE_ENV'] === 'production') {
    throw new Error('DOCKET_TEST_NET is for tests only. Remove it in production.');
  }
  return pretended(file);
}
