// A replacement for the GraphQL API of GitHub (SPEC.md, C-005). test/real reads the real one.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Docket } from './docket.ts';

/** It must never appear in an answer, in the log or at another address. */
export const TOKEN = 'marker-github-token-5c1e';

export interface Pull {
  title: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  isDraft: boolean;
  head: string;
  /** The result of all checks of the head commit. Without checks, GitHub answers null. */
  checks: 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | 'EXPECTED' | null;
  changedFiles: number;
  additions: number;
  deletions: number;
}

/** A commit hash that is easy to see: `commit(7)` is forty times 7. */
export function commit(digit: number): string {
  return String(digit).repeat(40);
}

export function address(name: string): string {
  return `https://github.com/${name.replace('#', '/pull/')}`;
}

interface Query {
  authorization: string;
  /** The pull requests in the order of the query, such as `octo/harbor#1`. */
  pulls: string[];
}

interface Answer {
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}

const PART =
  /(\w+)\s*:\s*repository\s*\(\s*owner\s*:\s*\$(\w+)\s*,\s*name\s*:\s*\$(\w+)\s*\)\s*\{\s*pullRequest\s*\(\s*number\s*:\s*\$(\w+)\s*\)/g;

/** What GitHub says about the latest release of Docket. */
export function releaseOf(
  version: string,
  change: Record<string, unknown> = {},
): { status: number; body: unknown } {
  const body = {
    tag_name: `v${version}`,
    published_at: '2026-01-12T09:00:00Z',
    draft: false,
    prerelease: false,
    ...change,
  };
  return { status: 200, body };
}

export class FakeGitHub {
  readonly queries: Query[] = [];
  /** The requests for the latest release of Docket, with all their headers. */
  readonly releaseReads: string[] = [];
  /** The latest release of Docket: its answer, such as the one of `releaseOf`. */
  latest: { status: number; body: unknown } | 'silent' = releaseOf('0.0.1');
  /** The requests that came to another address after a redirect. */
  readonly redirected: string[] = [];
  /** How GitHub fails now. */
  failure: 'error' | 'silent' | 'redirect' | 'broken' | 'hidden_checks' | 'secondary' | undefined;
  /** The one pull request for which GitHub has an internal error. */
  broken: string | undefined;
  /** When the quota is used up, the time of its return. */
  quotaReturns: Date | undefined;
  /** The queries that are left before the quota is used up. */
  budget = Infinity;
  private readonly pulls = new Map<string, Pull>();
  private readonly folder = mkdtempSync(join(tmpdir(), 'docket-github-'));
  private readonly waiting: (() => void)[] = [];
  private isHolding = false;

  private constructor(
    private readonly server: Server,
    private readonly other: Server,
  ) {}

  static async start(): Promise<FakeGitHub> {
    const [server, other] = [createServer(), createServer()];
    const github = new FakeGitHub(server, other);
    other.on('request', (request, response) => {
      github.redirected.push(JSON.stringify(request.headers));
      response.end('{}');
    });
    server.on('request', (request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => (body += chunk));
      request.on('end', () => {
        if (request.url === '/repos/daniel-kindl/docket/releases/latest') {
          github.releaseReads.push(JSON.stringify([request.method, request.headers, body]));
          if (github.latest !== 'silent') {
            github.send(response, github.latest);
          }
          return;
        }
        const isQuery = request.method === 'POST' && request.url === '/graphql';
        const answer = isQuery
          ? github.answer(request.headers.authorization ?? '', body)
          : { status: 404, body: { message: 'Not Found' } };
        github.send(response, answer);
      });
    });
    for (const each of [server, other]) {
      await new Promise<void>((resolve) => {
        each.listen(0, '127.0.0.1', resolve);
      });
    }
    github.writeToken(TOKEN);
    return github;
  }

  private static origin(server: Server): string {
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  /** The settings with which Docket uses this service. */
  get env(): Record<string, string> {
    return {
      DOCKET_GITHUB_API: FakeGitHub.origin(this.server),
      DOCKET_GITHUB_TOKEN_FILE: join(this.folder, 'token'),
    };
  }

  /** Changes the file of the token. Without a text, the file is gone. */
  writeToken(text?: string): void {
    const file = join(this.folder, 'token');
    if (text === undefined) {
      rmSync(file);
    } else {
      writeFileSync(file, `${text}\n`);
    }
  }

  /** Creates or changes a pull request, such as `octo/harbor#1`, and returns its address. */
  set(name: string, change: Partial<Pull> = {}): string {
    const before = this.pulls.get(name) ?? {
      title: `Title of ${name}`,
      state: 'OPEN',
      isDraft: false,
      head: commit(1),
      checks: 'SUCCESS',
      changedFiles: 1,
      additions: 1,
      deletions: 0,
    };
    this.pulls.set(name, { ...before, ...change });
    return address(name);
  }

  remove(name: string): void {
    this.pulls.delete(name);
  }

  /** From now on, answers wait. They keep what GitHub knew when the request came. */
  hold(): void {
    this.isHolding = true;
  }

  /** Takes the answers that wait, the oldest first. Each one is sent when the test calls it. */
  waitingAnswers(): (() => void)[] {
    return this.waiting.splice(0);
  }

  release(): void {
    this.isHolding = false;
    for (const send of this.waitingAnswers()) {
      send();
    }
  }

  /** Lets one minute pass, and waits until Docket has read GitHub and used the answer. */
  async round(docket: Docket): Promise<void> {
    const before = this.queries.length;
    docket.advance(1);
    await this.queried(before + 1);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  async queried(count: number): Promise<void> {
    for (let attempt = 0; this.queries.length < count; attempt++) {
      if (attempt === 200) {
        throw new Error('Docket did not read GitHub.');
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }

  private send(response: ServerResponse, { status, headers, body }: Answer): void {
    const send = (): void => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    if (this.isHolding) {
      this.waiting.push(send);
    } else if (this.failure !== 'silent') {
      send();
    }
  }

  private answer(authorization: string, text: string): Answer {
    const { query, variables } = JSON.parse(text) as {
      query: string;
      variables: Record<string, string | number>;
    };
    const parts = [...query.matchAll(PART)].map(([, alias = '', ...names]) => {
      const [owner, repository, number] = names.map((name) => variables[name]);
      return { alias, name: `${owner ?? ''}/${repository ?? ''}#${number ?? ''}` };
    });
    this.queries.push({ authorization, pulls: parts.map(({ name }) => name) });
    if (authorization !== `Bearer ${TOKEN}`) {
      return { status: 401, body: { message: 'Bad credentials' } };
    }
    switch (this.failure) {
      case 'error':
        return { status: 502, body: { message: 'Something went wrong' } };
      case 'broken':
        return { status: 200, body: '<html>' };
      case 'redirect':
        return {
          status: 307,
          headers: { location: `${FakeGitHub.origin(this.other)}/graphql` },
          body: {},
        };
      case 'secondary':
        return {
          status: 403,
          headers: { 'retry-after': '120' },
          body: { message: 'You have exceeded a secondary rate limit.' },
        };
      case 'silent':
      case 'hidden_checks':
      case undefined:
    }
    if (this.quotaReturns !== undefined && this.budget <= 0) {
      return {
        status: 200,
        headers: {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(Math.floor(this.quotaReturns.getTime() / 1_000)),
        },
        body: { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] },
      };
    }
    this.budget--;
    return this.read(parts);
  }

  private read(parts: { alias: string; name: string }[]): Answer {
    const errors: object[] = [];
    const data: Record<string, unknown> = { rateLimit: { remaining: 4_000 } };
    for (const { alias, name } of parts) {
      const pull = this.pulls.get(name.toLowerCase());
      if (pull === undefined) {
        data[alias] = null;
        const message = 'Could not resolve to a Repository.';
        errors.push({ type: 'NOT_FOUND', path: [alias], message });
        continue;
      }
      if (name === this.broken) {
        data[alias] = { pullRequest: null };
        errors.push({ path: [alias, 'pullRequest'], message: 'Something went wrong' });
        continue;
      }
      const { head, checks, ...plain } = pull;
      const isHidden = this.failure === 'hidden_checks';
      if (isHidden) {
        const path = [alias, 'pullRequest', 'statusCheckRollup'];
        const message = 'Resource not accessible by personal access token';
        errors.push({ type: 'FORBIDDEN', path, message });
      }
      const statusCheckRollup = checks === null || isHidden ? null : { state: checks };
      data[alias] = { pullRequest: { ...plain, headRefOid: head, statusCheckRollup } };
    }
    return { status: 200, body: errors.length === 0 ? { data } : { data, errors } };
  }

  async stop(): Promise<void> {
    for (const server of [this.server, this.other]) {
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
    }
    rmSync(this.folder, { recursive: true, force: true });
  }
}
