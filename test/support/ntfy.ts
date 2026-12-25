// A replacement for the notification service (SPEC.md, C-005).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Part of the address. It must never appear in an answer or in the log. */
export const TOPIC = 'marker-topic-7f3a';

export interface Message {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

export class FakeNtfy {
  readonly messages: Message[] = [];
  /** The next answers. After them, each answer is 200. `silent` never answers. */
  answers: (number | 'silent')[] = [];
  private readonly folder = mkdtempSync(join(tmpdir(), 'docket-ntfy-'));

  private constructor(private readonly server: Server) {}

  static async start(): Promise<FakeNtfy> {
    const server = createServer();
    const ntfy = new FakeNtfy(server);
    server.on('request', (request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => (body += chunk));
      request.on('end', () => {
        const { method = '', url: path = '', headers } = request;
        ntfy.messages.push({ method, path, headers, body });
        const answer = ntfy.answers.shift() ?? 200;
        if (answer !== 'silent') {
          response.writeHead(answer, answer === 302 ? { location: '/elsewhere' } : {}).end('{}');
        }
      });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    writeFileSync(ntfy.file, `${ntfy.address}\n`);
    return ntfy;
  }

  private get address(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/${TOPIC}`;
  }

  private get file(): string {
    return join(this.folder, 'address');
  }

  /** The settings with which Docket uses this service. */
  get env(): Record<string, string> {
    return { DOCKET_NTFY_FILE: this.file };
  }

  /** Changes the file with the address. Docket reads it when it starts. */
  write(text: string): void {
    writeFileSync(this.file, text);
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => {
      this.server.close(resolve);
      this.server.closeAllConnections();
    });
    rmSync(this.folder, { recursive: true, force: true });
  }
}
