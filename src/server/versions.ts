// Once a day, looks for a new version of Docket (SPEC.md, R-073).
import { z } from 'zod';
import { isHigher, readLatest, REPOSITORY } from '../shared/release.ts';
import type { NewVersion, VersionState } from '../shared/schemas.ts';
import type { Clock } from './clock.ts';
import type { Config } from './config.ts';
import type { Db } from './database.ts';
import type { Log } from './log.ts';

const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;
/** How often this looks at the clock, which the tests move. */
const LOOK = 1_000;

const firstRun = z.object({ version: z.string(), since: z.iso.datetime() });

export class Versions {
  private readonly since: string;
  private readonly timer: NodeJS.Timeout | undefined;
  private readonly stopped = new AbortController();
  private newer: NewVersion | null = null;
  private lastGood: number | undefined;
  private lastTry = -Infinity;
  private hasFailed = false;
  private current: Promise<void> | undefined;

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

  /** Asks GitHub now, and returns whether it answered. */
  async lookNow(): Promise<boolean> {
    this.lastTry = this.now().getTime();
    this.current ??= this.check().finally(() => {
      this.current = undefined;
    });
    await this.current;
    return !this.hasFailed;
  }

  private look(): void {
    const time = this.now().getTime();
    // A clock that was set back must not stop the checks.
    if (
      this.current === undefined &&
      Math.abs(time - this.lastTry) >= (this.hasFailed ? HOUR : DAY)
    ) {
      void this.lookNow();
    }
  }

  private async check(): Promise<void> {
    const { origin } = this.config.github.api;
    const read = await readLatest(origin, this.stopped.signal).catch(() => undefined);
    // An abort at the stop is not a failure of GitHub.
    if (this.stopped.signal.aborted) {
      return;
    }
    this.hasFailed = read === undefined;
    if (read !== undefined) {
      this.lastGood = this.now().getTime();
      this.newer =
        read !== null && isHigher(read.version, this.running)
          ? {
              version: read.version,
              released_at: read.releasedAt,
              notes: `https://github.com/${REPOSITORY}/releases/tag/v${read.version}`,
            }
          : null;
    }
    this.log({
      actor: 'system',
      action: 'check_version',
      result: read === undefined ? 'failed' : 'ok',
    });
    this.onChange();
  }
}
