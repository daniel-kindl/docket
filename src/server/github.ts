// Reads pull requests from GitHub (SPEC.md, R-026 to R-030). The token comes from a file, which is
// read for each query, so a new token works without a restart. It goes only to the configured
// address: a redirect is a failure. No error of a request is logged, because it can contain it.
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { GitHubProblem, PullChecks, PullState } from '../shared/schemas.ts';
import type { Clock } from './clock.ts';
import type { Config } from './config.ts';
import { Refusal } from './errors.ts';
import type { Rules } from './rules.ts';

const TIMEOUT = 10_000;
/** The pull requests of one query. It costs one point of the 5,000 for each hour. */
const BATCH = 25;
const MINUTE = 60_000;
/** The quota returns after an hour at the latest, so a longer pause is a mistake. */
const LONGEST_PAUSE = 60 * MINUTE;

/** What GitHub says about a pull request. */
interface PullRead {
  title: string;
  state: PullState;
  head: string;
  checks: PullChecks;
  files: number;
  added: number;
  removed: number;
}

/**
 * Answers by address in small letters. `undefined`: GitHub does not show the pull request to
 * Docket. An address without an entry was not read.
 */
export interface Reads {
  /** Grows with each start of a read, so that a late answer does not replace a newer one. */
  order: number;
  pulls: Map<string, PullRead | undefined>;
}

const count = z.int().nonnegative();
const pullAnswer = z.object({
  title: z.string(),
  state: z.enum(['OPEN', 'CLOSED', 'MERGED']),
  isDraft: z.boolean(),
  headRefOid: z.string().regex(/^[0-9a-f]{40,64}$/),
  statusCheckRollup: z.object({ state: z.string() }).nullable(),
  changedFiles: count,
  additions: count,
  deletions: count,
});
const errors = z.array(
  z.object({
    type: z.string().optional(),
    path: z.array(z.union([z.string(), z.number()])).optional(),
  }),
);
const answer = z.object({
  data: z
    .record(z.string(), z.unknown())
    .nullish()
    .transform((data) => data ?? {}),
  errors: errors.optional().default([]),
});
const repositoryAnswer = z.object({ pullRequest: pullAnswer });

/** A pull request that GitHub does not show to this token. */
const HIDDEN = new Set(['NOT_FOUND', 'FORBIDDEN']);

class Failure extends Error {
  constructor(
    readonly problem: GitHubProblem,
    /** How long Docket must not ask again, in milliseconds. */
    readonly pause = 0,
  ) {
    super(problem);
  }
}

function toQuery(addresses: string[]): { query: string; variables: Record<string, unknown> } {
  const variables: Record<string, unknown> = {};
  const parts = addresses.map((address, index) => {
    const [, , , owner, repository, , number] = address.split('/');
    variables[`o${index}`] = owner;
    variables[`r${index}`] = repository;
    variables[`n${index}`] = Number(number);
    return `p${index}: repository(owner: $o${index}, name: $r${index}) {
      pullRequest(number: $n${index}) {
        title state isDraft headRefOid statusCheckRollup { state }
        changedFiles additions deletions
      }
    }`;
  });
  const names = addresses.map((_, i) => `$o${i}: String!, $r${i}: String!, $n${i}: Int!`);
  const head = names.length === 0 ? 'query' : `query(${names.join(', ')})`;
  return { query: `${head} { rateLimit { remaining } ${parts.join('\n')} }`, variables };
}

function toChecks(rollup: { state: string } | null): PullChecks {
  switch (rollup?.state) {
    case undefined:
      return 'none';
    case 'SUCCESS':
      return 'passing';
    case 'PENDING':
    case 'EXPECTED':
      return 'running';
    default:
      return 'failing';
  }
}

function toRead(pull: z.output<typeof pullAnswer>): PullRead {
  const open = pull.isDraft ? 'draft' : 'open';
  return {
    title: pull.title,
    state: pull.state === 'OPEN' ? open : pull.state === 'MERGED' ? 'merged' : 'closed',
    head: pull.headRefOid,
    checks: toChecks(pull.statusCheckRollup),
    files: pull.changedFiles,
    added: pull.additions,
    removed: pull.deletions,
  };
}

export class GitHub {
  /** Why Docket cannot read GitHub now. */
  problem: GitHubProblem | null = null;
  /** The last time that GitHub answered. */
  readAt: string | null = null;
  private order = 0;
  private readonly stopped = new AbortController();
  /** GitHub said that this token must wait. */
  private pause: { token: string; until: number } | undefined;

  constructor(
    private readonly config: Config['github'],
    private readonly now: Clock,
    /** Runs when `problem` changes. */
    private readonly onProblem: (problem: GitHubProblem | null) => void,
  ) {}

  stop(): void {
    this.stopped.abort();
  }

  /** The owner asks again, also before the time that GitHub named. */
  endPause(): void {
    this.pause = undefined;
  }

  /** Reads all of them, or refuses the call as temporary. */
  async read(addresses: string[]): Promise<Reads> {
    const { reads, isComplete } = await this.readWhatWorks(addresses);
    if (!isComplete) {
      const problem = this.problem ?? 'unreachable';
      throw new Refusal(
        'github_unavailable',
        {
          missing: 'Docket has no GitHub token.',
          invalid: 'GitHub does not accept the token of Docket.',
          quota: 'The GitHub quota of Docket is used up.',
          unreachable: 'GitHub did not answer.',
        }[problem],
        problem === 'missing' || problem === 'invalid'
          ? 'Tell the owner, who can give Docket a token. Try again after that.'
          : 'Try again in a few minutes. If it stays like this, tell the owner.',
      );
    }
    return reads;
  }

  /**
   * Reads the first ones first, until GitHub fails. Without an address, it finds out whether the
   * token works.
   */
  async readWhatWorks(addresses: string[]): Promise<{ reads: Reads; isComplete: boolean }> {
    const reads: Reads = { order: ++this.order, pulls: new Map() };
    try {
      let start = 0;
      do {
        await this.readBatch(addresses.slice(start, start + BATCH), reads);
        start += BATCH;
      } while (start < addresses.length);
      this.readAt = this.now().toISOString();
      this.setProblem(null);
      const isComplete = addresses.every((address) => reads.pulls.has(address.toLowerCase()));
      return { reads, isComplete };
    } catch (error) {
      if (!(error instanceof Failure)) {
        throw error;
      }
      this.setProblem(error.problem);
      return { reads, isComplete: false };
    }
  }

  private setProblem(problem: GitHubProblem | null): void {
    // An abort at the stop is not a problem of GitHub.
    if (this.problem !== problem && !this.stopped.signal.aborted) {
      this.problem = problem;
      this.onProblem(problem);
    }
  }

  private readToken(): string {
    let token = '';
    try {
      token =
        this.config.tokenFile === undefined ? '' : readFileSync(this.config.tokenFile, 'utf8');
    } catch {
      // The owner can add the file later.
    }
    token = token.trim();
    if (token === '') {
      throw new Failure('missing');
    }
    // Such a text cannot be in a header, so it is no token.
    if (!/^[\x21-\x7E]+$/.test(token)) {
      throw new Failure('invalid');
    }
    return token;
  }

  private async readBatch(addresses: string[], reads: Reads): Promise<void> {
    const token = this.readToken();
    if (this.pause?.token === token && this.now().getTime() < this.pause.until) {
      throw new Failure('quota');
    }
    this.pause = undefined;
    try {
      const { data, errors } = await this.ask(token, addresses);
      addresses.forEach((address, index) => {
        const problems = errors.filter(({ path }) => path?.[0] === `p${index}`);
        if (problems.some(({ type }) => HIDDEN.has(type ?? ''))) {
          reads.pulls.set(address.toLowerCase(), undefined);
          return;
        }
        const pull = repositoryAnswer.safeParse(data[`p${index}`]);
        // Without its checks, a pull request must not look like one that has none. The others are
        // not concerned.
        if (problems.length === 0 && pull.success) {
          reads.pulls.set(address.toLowerCase(), toRead(pull.data.pullRequest));
        }
      });
    } catch (error) {
      if (error instanceof Failure && error.pause > 0) {
        const until = this.now().getTime() + Math.min(error.pause, LONGEST_PAUSE);
        this.pause = { token, until };
      }
      throw error;
    }
  }

  private async ask(token: string, addresses: string[]): Promise<z.output<typeof answer>> {
    let response: Response;
    let body: unknown;
    try {
      response = await fetch(`${this.config.api.origin}/graphql`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'user-agent': 'docket',
        },
        body: JSON.stringify(toQuery(addresses)),
        redirect: 'manual',
        signal: AbortSignal.any([this.stopped.signal, AbortSignal.timeout(TIMEOUT)]),
      });
      body = await response.json().catch(() => undefined);
    } catch {
      throw new Failure('unreachable');
    }
    if (response.status === 401) {
      throw new Failure('invalid');
    }
    const parsed = answer.safeParse(body);
    const isLimited =
      parsed.success &&
      parsed.data.errors.some(({ type }) => type === 'RATE_LIMITED' || type === 'RATE_LIMIT');
    if (isLimited || (response.status !== 200 && this.saysWait(response))) {
      throw new Failure('quota', this.pauseOf(response));
    }
    if (response.status !== 200 || !parsed.success) {
      throw new Failure('unreachable');
    }
    // An error without a place is about the whole query.
    if (parsed.data.errors.some(({ path }) => path === undefined)) {
      throw new Failure('unreachable');
    }
    return parsed.data;
  }

  private saysWait({ status, headers }: Response): boolean {
    return (
      status === 429 ||
      (status === 403 &&
        (headers.has('retry-after') || headers.get('x-ratelimit-remaining') === '0'))
    );
  }

  private pauseOf({ headers }: Response): number {
    const after = Number(headers.get('retry-after') ?? NaN) * 1_000;
    if (after > 0) {
      return after;
    }
    const reset = Number(headers.get('x-ratelimit-reset') ?? NaN) * 1_000 - this.now().getTime();
    return headers.get('x-ratelimit-remaining') === '0' && reset > 0 ? reset : MINUTE;
  }
}

/** Asks GitHub before a change that needs it, and keeps the answer also if the change is refused. */
export async function readPulls(
  { rules, github }: { rules: Rules; github: GitHub },
  addresses: string[],
): Promise<Reads | undefined> {
  if (addresses.length === 0) {
    return undefined;
  }
  const reads = await github.read(addresses);
  rules.saveReads(reads);
  return reads;
}
