// Once a day, looks for a new version of Docket (SPEC.md, R-073). The request says nothing about
// the owner: it has no token, and GitHub sees only the address of the server.
import { z } from 'zod';
import type { NewVersion, VersionState } from '../shared/schemas.ts';
import type { Clock } from './clock.ts';
import type { Config } from './config.ts';
import type { Db } from './database.ts';
import type { Log } from './log.ts';

const REPOSITORY = 'daniel-kindl/docket';
const TIMEOUT = 10_000;
/** The notes of a release are in the answer too. */
const LIMIT = 1_000_000;
const DAY = 24 * 60 * 60 * 1_000;
/** How often this looks at the clock, which the tests move. */
const LOOK = 1_000;

const NUMBER = '(0|[1-9]\\d{0,8})';
const TAG = new RegExp(`^v${NUMBER}\\.${NUMBER}\\.${NUMBER}$`);

const release = z.object({
  tag_name: z.string().regex(TAG),
  published_at: z.iso.datetime(),
  draft: z.boolean(),
  prerelease: z.boolean(),
});
const firstRun = z.object({ version: z.string(), since: z.iso.datetime() });

const numbersOf = (tag: string): number[] => TAG.exec(tag)?.slice(1).map(Number) ?? [];

function isHigher(tag: string, other: string): boolean {
  const others = numbersOf(other);
  const steps = numbersOf(tag).map((number, place) => number - (others[place] ?? 0));
  return (steps.find((step) => step !== 0) ?? 0) > 0;
}

/** Ends the connection at the first byte over the limit. */
async function readText(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > LIMIT) {
      throw new Error('The answer of GitHub is too large.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export class Versions {
  private readonly since: string;
  private readonly timer: NodeJS.Timeout | undefined;
  private readonly stopped = new AbortController();
  private newer: NewVersion | null = null;
  private lastGood: number | undefined;
  private lastTry = -Infinity;
  private hasFailed = false;
  private isRunning = false;

  constructor(
    db: Db,
    private readonly running: string,
    private readonly config: Pick<Config, 'github' | 'updateCheck'>,
    private readonly now: Clock,
    private readonly log: Log,
    private readonly onChange: () => void,
  ) {
    this.since = this.readSince(db);
    if (config.updateCheck) {
      this.timer = setInterval(() => {
        this.look();
      }, LOOK);
      this.look();
    }
  }

  get state(): VersionState {
    const at = this.lastGood === undefined ? null : new Date(this.lastGood).toISOString();
    return {
      running: this.running,
      since: this.since,
      newer: this.newer,
      check: this.config.updateCheck ? { at, failed: this.hasFailed } : null,
    };
  }

  stop(): void {
    clearInterval(this.timer);
    this.stopped.abort();
  }

  /** The first start of this version on this data. */
  private readSince(db: Db): string {
    const text = db
      .prepare<[], string>(`SELECT value FROM settings WHERE name = 'version'`)
      .pluck()
      .get();
    const saved = text === undefined ? undefined : firstRun.parse(JSON.parse(text));
    if (saved?.version === this.running) {
      return saved.since;
    }
    const since = this.now().toISOString();
    db.prepare(
      `INSERT INTO settings (name, value) VALUES ('version', ?)
       ON CONFLICT (name) DO UPDATE SET value = excluded.value`,
    ).run(JSON.stringify({ version: this.running, since }));
    return since;
  }

  private look(): void {
    const time = this.now().getTime();
    // A clock that was set back must not stop the checks.
    if (!this.isRunning && Math.abs(time - this.lastTry) >= DAY) {
      this.lastTry = time;
      this.isRunning = true;
      void this.check().finally(() => {
        this.isRunning = false;
      });
    }
  }

  private async check(): Promise<void> {
    const read = await this.read().catch(() => undefined);
    // An abort at the stop is not a failure of GitHub.
    if (this.stopped.signal.aborted) {
      return;
    }
    this.hasFailed = read === undefined;
    if (read !== undefined) {
      this.lastGood = this.now().getTime();
      this.newer = this.toNewer(read);
    }
    this.log({
      actor: 'system',
      action: 'check_version',
      result: read === undefined ? 'failed' : 'ok',
    });
    this.onChange();
  }

  private async read(): Promise<z.output<typeof release>> {
    const address = `${this.config.github.api.origin}/repos/${REPOSITORY}/releases/latest`;
    const response = await fetch(address, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'docket' },
      redirect: 'error',
      signal: AbortSignal.any([this.stopped.signal, AbortSignal.timeout(TIMEOUT)]),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new Error('GitHub did not name a release.');
    }
    return release.parse(JSON.parse(await readText(response)));
  }

  private toNewer({
    tag_name: tag,
    published_at,
    draft,
    prerelease,
  }: z.output<typeof release>): NewVersion | null {
    if (draft || prerelease || !isHigher(tag, `v${this.running}`)) {
      return null;
    }
    return {
      version: tag.slice(1),
      released_at: new Date(published_at).toISOString(),
      notes: `https://github.com/${REPOSITORY}/releases/tag/${tag}`,
    };
  }
}
