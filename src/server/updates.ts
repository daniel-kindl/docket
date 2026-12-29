// Asks the helper on the server for a new version of Docket, and shows what came out of it
// (SPEC.md, R-074, R-077). Docket never controls the container engine itself.
import { join } from 'node:path';
import { z } from 'zod';
import { readSmall, writeWhole } from '../shared/exchange.ts';
import type { UpdateView } from '../shared/schemas.ts';
import {
  FAILURES,
  type Failure,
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

/** The last try of the owner. The helper keeps how it ended, if it started it. */
const lastTry = z.object({
  number: z.int(),
  version: z.string(),
  at: z.iso.datetime(),
  /** Why the helper never got it. */
  failure: z.enum(FAILURES).nullable(),
});
type Try = z.output<typeof lastTry>;

export class Updates {
  private readonly timer: NodeJS.Timeout | undefined;
  private status: HelperStatus | undefined;
  private last: Try | undefined;
  private isAsking = false;
  private isLooking = false;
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
    if (folder !== undefined) {
      this.timer = setInterval(() => {
        void this.look();
      }, LOOK);
    }
  }

  get state(): UpdateView {
    const { last, status } = this;
    const isAlive = this.isAlive;
    const isOpen = this.isOpen;
    const view = { can: isAlive && !isOpen, running: null, failed: null };
    if (last === undefined) {
      return view;
    }
    if (isOpen) {
      return { ...view, running: last.version };
    }
    const own = status?.update?.number === last.number ? status.update : undefined;
    const reason = own?.reason ?? last.failure;
    return reason === null
      ? view
      : { ...view, failed: { version: last.version, reason, at: own?.at ?? last.at } };
  }

  /** Docket is ready for requests. The helper waits for this after it started a new version. */
  async ready(): Promise<void> {
    if (this.folder === undefined) {
      return;
    }
    await this.look();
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
      const at = this.now();
      // The helper starts each number once.
      const number = Math.max(at.getTime(), (this.last?.number ?? 0) + 1);
      const next = { number, version, at: at.toISOString() };
      if (!isRead) {
        this.save({ ...next, failure: 'no_github' });
        return false;
      }
      if (!this.shows(version)) {
        return false;
      }
      this.save({ ...next, failure: null });
      await writeWhole(join(this.folder, 'request', REQUEST_FILE), JSON.stringify(next));
      return true;
    } finally {
      this.isAsking = false;
    }
  }

  stop(): void {
    this.isStopped = true;
    clearInterval(this.timer);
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
    if (last?.failure !== null) {
      return false;
    }
    const own = status?.update?.number === last.number ? status.update : undefined;
    return own === undefined ? this.age(last.at) < LIFE : own.state === 'running' && this.isAlive;
  }

  /** Also a time in the future is not now. */
  private age(at: string): number {
    return Math.abs(this.now().getTime() - Date.parse(at));
  }

  private async look(): Promise<void> {
    if (this.folder === undefined || this.isLooking) {
      return;
    }
    this.isLooking = true;
    const read = await readSmall(join(this.folder, 'status', STATUS_FILE), helperStatus);
    this.isLooking = false;
    // After the stop, the database is closed.
    if (this.isStopped) {
      return;
    }
    this.status = read ?? this.status;
    const { last } = this;
    // The file of the request stays, but the helper starts none that is this old.
    if (
      last?.failure === null &&
      this.status?.update?.number !== last.number &&
      this.age(last.at) >= LIFE
    ) {
      this.save({ ...last, failure: 'no_helper' });
    }
    const shown = JSON.stringify(this.state);
    if (shown !== this.shown) {
      this.shown = shown;
      this.onChange();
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
    const failure: Failure | null = last.failure;
    this.log({
      actor: failure === 'no_helper' ? 'system' : 'owner',
      action: 'update_docket',
      result: failure ?? 'asked',
    });
    this.onChange();
  }
}
