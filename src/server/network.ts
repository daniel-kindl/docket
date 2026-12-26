// How Docket reaches the pages of links: a name becomes addresses, and an address a connection.
// The tests replace only these two with a pretended internet (SPEC.md, C-005). Each check of
// page-read.ts works on the pretended addresses as on the real ones.
import { lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { z } from 'zod';

export interface Network {
  /** All addresses of a name. */
  lookup: (name: string) => Promise<string[]>;
  /** A connection to this address. It must be checked already. */
  connect: (address: string, port: number) => Socket;
}

const real: Network = {
  lookup: async (name) => (await lookup(name, { all: true })).map(({ address }) => address),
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
