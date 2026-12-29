// Asks the helper on the server for a new version of Docket, and shows what came out of it
// (SPEC.md, R-074, R-077). Docket never controls the container engine itself.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { readSmall, writeWhole } from '../shared/exchange.ts';
import type { UpdateView } from '../shared/schemas.ts';
import {
  FAILURES,
  type HelperStatus,
  helperStatus,
  LIFE,
  READY_FILE,
  REQUEST_FILE,
  STATUS_FILE,
} from '../shared/update.ts';
import type { Clock } from './clock.ts';
import type { Db } from './database.ts';
import { Refusal } from './errors.ts';
import type { Log } from './log.ts';
import type { Versions } from './versions.ts';

const LOOK = 1_000;

/** The last try of the owner, and how it ended. */
const lastTry = z.object({
  number: z.int(),
  version: z.string(),
  /** The time of the request, and then the one of the end. */
  at: z.iso.datetime(),
  state: z.enum(['asked', 'done', 'failed']),
  reason: z.enum(FAILURES).nullable(),
});
type Try = z.output<typeof lastTry>;

export class Updates {
  private timer: NodeJS.Timeout | undefined;
  private status: HelperStatus | undefined;
  private last: Try | undefined;
  private isAsking = false;
  private isStopped = false;
  private shown = '';

  constructor(
    private readonly db: Db,
    private readonly running: string,
    /** The folder with `request` and `status`. Without it, there is no button. */
    private readonly folder: string | undefined,
    private readonly versions: Versions,
    private readonly now: Clock,
    private readonly log: Log,
    private readonly onChange: () => void,
  ) {
    const text = db
      .prepare<[], string>(`SELECT value FROM settings WHERE name = 'update'`)
      .pluck()
      .get();
    this.last = text === undefined ? undefined : lastTry.parse(JSON.parse(text));
  }

  get state(): UpdateView {
    const { last, isOpen } = this;
    const view = { can: this.isAlive && !isOpen, running: null, failed: null };
    if (last === undefined) {
      return view;
    }
    if (isOpen) {
      return { ...view, running: last.version };
    }
    const { version, reason, at } = last;
    return reason === null ? view : { ...view, failed: { version, reason, at } };
  }

  /** Docket is ready for requests. The helper waits for this after it started a new version. */
  async ready(): Promise<void> {
    if (this.folder === undefined) {
      return;
    }
    await this.look();
    // Not before the first look, which would then find this one at work and read nothing.
    this.goOn();
    if (typeof this.status?.start === 'string') {
      const sign = { version: this.running, start: this.status.start };
      await writeWhole(join(this.folder, 'request', READY_FILE), JSON.stringify(sign));
    }
  }

  /**
   * The owner wants the version that Docket shows. Returns whether the update began. Else the
   * state has the reason: GitHub did not answer, or a higher version is there now.
   */
  async ask(version: string): Promise<boolean> {
    if (this.folder === undefined || !this.isAlive) {
      throw new Refusal('conflict', 'No helper runs that can update Docket.', 'Start the helper.');
    }
    if (this.isAsking || this.isOpen) {
      throw new Refusal('conflict', 'An update runs already.', 'Wait for its end.');
    }
    if (!this.shows(version)) {
      throw new Refusal('conflict', 'This version is not the new one.', 'Load the page again.');
    }
    this.isAsking = true;
    try {
      const isRead = await this.versions.lookNow();
      if (this.isStopped) {
        return false;
      }
      const at = this.now();
      // The helper starts each number once.
      const number = Math.max(at.getTime(), (this.last?.number ?? 0) + 1);
      const next = { number, version, at: at.toISOString() };
      if (!isRead) {
        this.save({ ...next, state: 'failed', reason: 'no_github' });
        return false;
      }
      if (!this.shows(version)) {
        return false;
      }
      await this.send(join(this.folder, 'request', REQUEST_FILE), next);
      return true;
    } finally {
      this.isAsking = false;
    }
  }

  stop(): void {
    this.isStopped = true;
    clearTimeout(this.timer);
  }

  /** Looks again and again, one look after the other. */
  private goOn(): void {
    if (this.isStopped) {
      return;
    }
    this.timer = setTimeout(() => {
      void this.look().finally(() => {
        this.goOn();
      });
    }, LOOK);
  }

  /** Docket knows of the request before the helper can see it, also after a crash. */
  private async send(file: string, next: Pick<Try, 'number' | 'version' | 'at'>): Promise<void> {
    const before = this.last;
    this.save({ ...next, state: 'asked', reason: null });
    try {
      await writeWhole(file, JSON.stringify(next));
    } catch (error) {
      await rm(file, { force: true }).catch(() => undefined);
      this.save({ ...(before ?? { ...next, state: 'done', reason: null }) });
      throw error;
    }
  }

  private shows(version: string): boolean {
    return this.versions.state.newer?.version === version;
  }

  private get isAlive(): boolean {
    return this.status !== undefined && this.age(this.status.alive) < LIFE;
  }

  /** The helper works on the last try, or can still start it. */
  private get isOpen(): boolean {
    const { last, status } = this;
    if (last?.state !== 'asked') {
      return false;
    }
    return status?.update?.number === last.number ? this.isAlive : this.age(last.at) < LIFE;
  }

  /** Also a time in the future is not now. */
  private age(at: string): number {
    return Math.abs(this.now().getTime() - Date.parse(at));
  }

  private async look(): Promise<void> {
    if (this.folder === undefined) {
      return;
    }
    const read = await readSmall(join(this.folder, 'status', STATUS_FILE), helperStatus);
    // After the stop, the database is closed.
    if (this.isStopped) {
      return;
    }
    this.status = read ?? this.status;
    this.settle();
    const shown = JSON.stringify(this.state);
    if (shown !== this.shown) {
      this.shown = shown;
      this.onChange();
    }
  }

  /** Keeps how the last try ended, because the helper can lose it. */
  private settle(): void {
    const { last, status } = this;
    if (last?.state !== 'asked') {
      return;
    }
    if (status?.update?.number === last.number) {
      const { state, reason, at } = status.update;
      if (state !== 'running') {
        this.save({ ...last, at, state, reason });
      }
    } else if (this.age(last.at) >= LIFE) {
      // The file of the request stays, but the helper starts none that is this old.
      this.save(
        this.running === last.version
          ? { ...last, state: 'done' }
          : { ...last, state: 'failed', reason: 'no_helper' },
      );
    }
  }

  private save(last: Try): void {
    this.db
      .prepare(
        `INSERT INTO settings (name, value) VALUES ('update', ?)
         ON CONFLICT (name) DO UPDATE SET value = excluded.value`,
      )
      .run(JSON.stringify(last));
    this.last = last;
    this.log({
      actor: last.state === 'asked' || last.reason === 'no_github' ? 'owner' : 'system',
      action: 'update_docket',
      result: last.reason ?? last.state,
    });
    this.onChange();
  }
}
