// The pages that the links of the tests lead to, in a pretended internet (SPEC.md, R-051 and
// C-005). Each site has a pretended address and port, and serves it on a local port.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import type { AddressInfo, Server, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TLSSocket } from 'node:tls';
import type { Net } from './docket.ts';

export type Handler = (request: IncomingMessage, response: ServerResponse) => void;

export interface PageRequest {
  /** The pretended `<address> <port>` that received it. */
  site: string;
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  /** The name that the server was asked for in TLS. False without one. */
  name: string | false | null | undefined;
}

export interface Certificate {
  key: string;
  cert: string;
  /** The file of the certificate, for NODE_EXTRA_CA_CERTS. */
  file: string;
}

/** A self-signed certificate for these names, such as `DNS:a.test` or `IP:11.0.0.1`. */
export function certificate(folder: string, name: string, names: string): Certificate {
  const [key, file] = [join(folder, `${name}.key`), join(folder, `${name}.pem`)];
  const made = spawnSync('openssl', [
    ...['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'],
    ...['-days', '30', '-keyout', key, '-out', file, '-subj', `/CN=${name}`],
    ...['-addext', `subjectAltName=${names}`],
  ]);
  if (made.status !== 0) {
    throw new Error(`openssl failed: ${made.stderr.toString()}`);
  }
  return { key: readFileSync(key, 'utf8'), cert: readFileSync(file, 'utf8'), file };
}

/** Answers with a page that has this title. */
export function html(title: string): Handler {
  return (_request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><html><head><title>${title}</title></head></html>`);
  };
}

export function redirect(location: string, status = 302): Handler {
  return (_request, response) => {
    response.writeHead(status, { location });
    response.end();
  };
}

/** A handler for each path. Another path is not found. */
export function paths(handlers: Record<string, Handler>): Handler {
  return (request, response) => {
    const handler = handlers[request.url ?? ''];
    if (handler === undefined) {
      response.writeHead(404, { 'content-type': 'text/html' });
      response.end('<title>Not found</title>');
      return;
    }
    handler(request, response);
  };
}

export class Pages {
  /** The site of each connection that arrived, also without a request. */
  readonly connections: string[] = [];
  readonly requests: PageRequest[] = [];
  readonly names: Net['names'] = {};
  readonly folder = mkdtempSync(join(tmpdir(), 'docket-pages-'));
  private readonly ports: Net['ports'] = {};
  private readonly servers: Server[] = [];
  private readonly sockets = new Set<Socket>();

  private constructor() {
    // Only `start` makes one.
  }

  /** Each address and port without a site of its own leads to a trap, which records it. */
  static async start(): Promise<Pages> {
    const pages = new Pages();
    await pages.site('*', html('trapped'));
    return pages;
  }

  get net(): Net {
    return { names: this.names, ports: this.ports };
  }

  /** Serves `<address> <port>` of the pretended internet. */
  async site(site: string, handler: Handler, tls?: Certificate): Promise<void> {
    const listener = (request: IncomingMessage, response: ServerResponse): void => {
      this.requests.push({
        site,
        method: request.method ?? '',
        path: request.url ?? '',
        headers: request.headers,
        name: request.socket instanceof TLSSocket ? request.socket.servername : undefined,
      });
      handler(request, response);
    };
    const server =
      tls === undefined
        ? createServer(listener)
        : createSecureServer({ key: tls.key, cert: tls.cert }, listener);
    server.on('connection', (socket: Socket) => {
      this.connections.push(site);
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
      socket.on('error', () => socket.destroy());
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    this.ports[site] = (server.address() as AddressInfo).port;
    this.servers.push(server);
  }

  /** A name with one public address and its page on port 80. */
  async name(name: string, address: string, handler: Handler): Promise<void> {
    this.names[name] = [address];
    await this.site(`${address} 80`, handler);
  }

  write(name: string, content: string): string {
    const file = join(this.folder, name);
    writeFileSync(file, content);
    return file;
  }

  /** How many connections are open now. */
  get open(): number {
    return this.sockets.size;
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) {
      socket.destroy();
    }
    await Promise.all(
      this.servers.map((server) => new Promise((resolve) => server.close(resolve))),
    );
    rmSync(this.folder, { recursive: true, force: true });
  }
}
