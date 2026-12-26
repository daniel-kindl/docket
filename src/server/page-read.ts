// Reads the title of a linked page (SPEC.md, R-051). The address comes from anywhere, so each
// connection goes only to an address that was checked, within one limit of time and size. An
// error can contain the address, so none leaves this module.
import { request, type IncomingMessage } from 'node:http';
import { isIP, type Socket } from 'node:net';
import { checkServerIdentity, connect as secure } from 'node:tls';
import { isPublic } from './addresses.ts';
import type { Network } from './network.ts';
import { charsetOf, findCharset, findTitle } from './title.ts';

/** For the lookups, the connections, the redirects and the body together. */
const TIME_LIMIT = 5_000;
const MOST_REDIRECTS = 3;
/** The most bytes of a body that are read. */
const SIZE_LIMIT = 1_000_000;
/** The part of a page that can name its charset. */
const CHARSET_PART = 1_024;

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);

type Answer = { location: string } | { title: string | null };

/** A lookup cannot be ended, so its answer is not awaited after the signal. */
async function unless<Result>(signal: AbortSignal, work: Promise<Result>): Promise<Result> {
  return new Promise((resolve, reject) => {
    const end = (): void => {
      reject(new Error('The read ended.'));
    };
    signal.addEventListener('abort', end, { once: true });
    if (signal.aborted) {
      end();
    }
    void work
      .then(resolve, reject)
      .finally(() => {
        signal.removeEventListener('abort', end);
      });
  });
}

/** The one address to connect to. A name with an address that is not public has none. */
async function check(host: string, network: Network, signal: AbortSignal): Promise<string> {
  const addresses = isIP(host) === 0 ? await unless(signal, network.lookup(host)) : [host];
  const [address] = addresses;
  if (address === undefined || !addresses.every(isPublic)) {
    throw new Error('The address is not public.');
  }
  return address;
}

/** A connection of its own to this address. TLS checks the certificate for the host. */
function open(url: URL, host: string, address: string, network: Network): Socket {
  const isSecure = url.protocol === 'https:';
  const socket = network.connect(address, isSecure ? 443 : 80);
  // An error without a listener stops the server and prints the address.
  socket.on('error', () => socket.destroy());
  if (!isSecure) {
    return socket;
  }
  const encrypted = secure({
    socket,
    // An address is no server name.
    servername: isIP(host) === 0 ? host : '',
    rejectUnauthorized: true,
    checkServerIdentity: (_, certificate) => checkServerIdentity(host, certificate),
  });
  encrypted.on('error', () => socket.destroy());
  encrypted.on('close', () => socket.destroy());
  return encrypted;
}

async function send(url: URL, socket: Socket): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      {
        // Without an agent, no connection is kept, and no proxy of the environment is used.
        createConnection: () => socket,
        path: `${url.pathname}${url.search}`,
        headers: {
          host: url.host,
          accept: 'text/html',
          'accept-encoding': 'identity',
          'user-agent': 'Docket',
        },
      },
      resolve,
    );
    outgoing.on('error', reject);
    outgoing.on('close', () => {
      reject(new Error('There is no answer.'));
    });
    outgoing.end();
  });
}

async function readStart(response: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= SIZE_LIMIT) {
      break;
    }
  }
  return Buffer.concat(chunks).subarray(0, SIZE_LIMIT);
}

/** An unknown charset throws. */
function decode(body: Buffer, type: string): string {
  const named =
    charsetOf(type) ?? findCharset(body.subarray(0, CHARSET_PART).toString('latin1')) ?? 'utf-8';
  return new TextDecoder(named).decode(body);
}

async function take(response: IncomingMessage): Promise<Answer> {
  const { statusCode = 0, headers } = response;
  if (REDIRECTS.has(statusCode) && headers.location !== undefined) {
    return { location: headers.location };
  }
  const type = headers['content-type'] ?? '';
  const media = (type.split(';')[0] ?? '').trim().toLowerCase();
  const coding = (headers['content-encoding'] ?? 'identity').trim().toLowerCase();
  if (statusCode !== 200 || !HTML_TYPES.has(media) || coding !== 'identity') {
    return { title: null };
  }
  return { title: findTitle(decode(await readStart(response), type)) };
}

async function get(url: URL, network: Network, signal: AbortSignal): Promise<Answer> {
  const isWeb = url.protocol === 'http:' || url.protocol === 'https:';
  // The port of a URL is empty when it is the standard one of its scheme.
  if (!isWeb || url.port !== '' || url.username !== '' || url.password !== '') {
    return { title: null };
  }
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  const address = await check(host, network, signal);
  signal.throwIfAborted();
  const socket = open(url, host, address, network);
  const end = (): void => {
    socket.destroy();
  };
  signal.addEventListener('abort', end);
  try {
    const answer = await take(await send(url, socket));
    // An ended connection can look like the end of a page.
    signal.throwIfAborted();
    return answer;
  } finally {
    signal.removeEventListener('abort', end);
    socket.destroy();
  }
}

/** The title of the page, or null for every kind of failure. */
export async function readPageTitle(
  address: string,
  network: Network,
  stopped: AbortSignal,
): Promise<string | null> {
  const signal = AbortSignal.any([stopped, AbortSignal.timeout(TIME_LIMIT)]);
  try {
    let url = new URL(address);
    for (let redirects = 0; redirects <= MOST_REDIRECTS; redirects++) {
      const answer = await get(url, network, signal);
      if ('title' in answer) {
        return answer.title;
      }
      url = new URL(answer.location, url);
    }
    return null;
  } catch {
    return null;
  }
}
