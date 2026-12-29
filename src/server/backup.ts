// Once a day, a complete copy of the database and the files (SPEC.md, R-061). The folder of the
// copies is the only record of them, so the state is right also after a restore or a change of the
// disk. A copy gets its name when it is complete, and only then the older ones go.
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { access, mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import Database from 'better-sqlite3';
import type { BackupProblem, BackupState, Connections } from '../shared/schemas.ts';
import type { Clock } from './clock.ts';
import type { Config } from './config.ts';
import type { Db } from './database.ts';
import type { FileStore, Stored } from './images.ts';
import type { Log } from './log.ts';

/** How often this looks at the clock, which the tests move. */
const LOOK = 1_000;
const TRY_AGAIN = 60 * 60 * 1000;
/** The folders of the files, by the table that names their numbers. */
type Stores = Record<'images' | 'idea_files', FileStore>;

/** The time of a copy, in a form that each file system takes. */
const COPY = /^docket-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/;
const UNFINISHED = /^docket-unfinished-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function toName(time: number): string {
  return `docket-${new Date(time).toISOString().replace(/[:.]/g, '-')}`;
}

function toTime(name: string): number | undefined {
  const [, day, hour, minute, second, rest] = COPY.exec(name) ?? [];
  return day === undefined
    ? undefined
    : Date.parse(`${day}T${hour ?? ''}:${minute ?? ''}:${second ?? ''}.${rest ?? ''}Z`);
}

const PROBLEMS: Record<string, BackupProblem> = {
  ENOENT: 'no_folder',
  ENOTDIR: 'no_folder',
  EACCES: 'not_allowed',
  EPERM: 'not_allowed',
  EROFS: 'not_allowed',
  ENOSPC: 'no_space',
  EDQUOT: 'no_space',
  // The code of SQLite for a disk that is full
  SQLITE_FULL: 'no_space',
};

class Damaged extends Error {}

function problemOf(error: unknown): BackupProblem {
  const code = error instanceof Error && 'code' in error ? String(error.code) : '';
  return error instanceof Damaged ? 'damaged' : (PROBLEMS[code] ?? 'unknown');
}

async function sizeOf(folder: string): Promise<number> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  let size = 0;
  for (const entry of entries) {
    if (entry.isFile()) {
      size += (await stat(join(entry.parentPath, entry.name))).size;
    }
  }
  return size;
}

/** Waits until the disk has the file, or the names in the folder. */
async function sync(path: string): Promise<void> {
  const file = await open(path, 'r');
  try {
    await file.sync();
  } finally {
    await file.close();
  }
}

export class Backup {
  private readonly timer: NodeJS.Timeout | undefined;
  private readonly stopped = new AbortController();
  private last: number | undefined;
  private failedAt: number | undefined;
  private reason: BackupProblem | null = null;
  /** The size of the copy of this time. */
  private measured: { time: number; size: number } | undefined;
  private running: Promise<void> | undefined;

  constructor(
    private readonly db: Db,
    private readonly stores: Stores,
    private readonly config: Pick<Config, 'backup' | 'days'>,
    private readonly now: Clock,
    private readonly log: Log,
    private readonly onChange: () => void,
  ) {
    const { backup } = config;
    if (backup === undefined) {
      return;
    }
    this.last = this.findLast(backup.folder);
    this.timer = setInterval(() => {
      this.look(backup);
    }, LOOK);
    this.look(backup);
  }

  /** Without a folder for copies, there is none. */
  get state(): BackupState | null {
    return this.config.backup === undefined
      ? null
      : {
          at: this.last === undefined ? null : new Date(this.last).toISOString(),
          failed: this.failedAt !== undefined,
        };
  }

  /** What Settings says about the copies (SPEC.md, R-082). */
  async readFacts(): Promise<Connections['backup']> {
    const { state } = this;
    const { backup } = this.config;
    return state === null || backup === undefined
      ? null
      : {
          ...state,
          folder: backup.folder,
          size: await this.readSize(backup.folder),
          reason: this.reason,
          next: new Date(this.nextAfter(this.now().getTime(), backup.time)).toISOString(),
        };
  }

  private async readSize(folder: string): Promise<number | null> {
    const time = this.last;
    if (time !== undefined && this.measured?.time !== time) {
      try {
        this.measured = { time, size: await sizeOf(join(folder, toName(time))) };
      } catch {
        // The disk of the copies can be away.
        return null;
      }
    }
    return time === undefined ? null : (this.measured?.size ?? null);
  }

  private nextAfter(now: number, time: string): number {
    if (this.failedAt !== undefined) {
      return this.failedAt + TRY_AGAIN;
    }
    const planned = this.plannedBefore(now, time);
    const { days } = this.config;
    const day = days.toLocal(new Date(planned).toISOString()).slice(0, 10);
    return days.fromLocal(`${days.add(day, 1)}T${time}`);
  }

  /** The last time that a copy was due. */
  private plannedBefore(now: number, time: string): number {
    const { days } = this.config;
    const today = days.toLocal(new Date(now).toISOString()).slice(0, 10);
    const atToday = days.fromLocal(`${today}T${time}`);
    return atToday <= now ? atToday : days.fromLocal(`${days.add(today, -1)}T${time}`);
  }

  /** Ends a copy that is not complete. The database can close after this. */
  async stop(): Promise<void> {
    this.stopped.abort();
    clearInterval(this.timer);
    await this.running;
  }

  private findLast(folder: string): number | undefined {
    try {
      const times = readdirSync(folder).map(toTime);
      return times.filter((time) => time !== undefined).sort((a, b) => b - a)[0];
    } catch {
      // The copy that follows fails too, and that is visible.
      return undefined;
    }
  }

  private look({ folder, time }: NonNullable<Config['backup']>): void {
    const now = this.now().getTime();
    if (this.running !== undefined || !this.isDue(now, time)) {
      return;
    }
    this.running = this.run(folder, now).finally(() => {
      this.running = undefined;
    });
  }

  private isDue(now: number, time: string): boolean {
    if (this.failedAt !== undefined && Math.abs(now - this.failedAt) < TRY_AGAIN) {
      return false;
    }
    const planned = this.plannedBefore(now, time);
    // A clock that was set back must not stop the copies.
    return this.last === undefined || this.last < planned || this.last > now;
  }

  private async run(folder: string, now: number): Promise<void> {
    let result = 'ok';
    try {
      await this.copy(folder, now);
      this.failedAt = undefined;
      this.reason = null;
    } catch (error) {
      if (this.stopped.signal.aborted) {
        return;
      }
      this.failedAt = now;
      this.reason = problemOf(error);
      // The text of an error can contain a path. Its code, such as ENOSPC, says enough.
      result =
        error instanceof Error && 'code' in error && typeof error.code === 'string'
          ? error.code
          : 'failed';
    }
    this.log({ actor: 'system', action: 'backup', result });
    this.onChange();
  }

  private async copy(folder: string, now: number): Promise<void> {
    // A folder that is not there can be a disk that is not mounted, so Docket does not create it.
    await access(folder);
    for (const name of await readdir(folder)) {
      if (UNFINISHED.test(name)) {
        await rm(join(folder, name), { recursive: true });
      }
    }
    const unfinished = join(folder, `docket-unfinished-${randomUUID()}`);
    // A file that the owner deletes now can still be in the copy of the database.
    const stores = Object.values(this.stores);
    for (const store of stores) {
      store.hold();
    }
    try {
      await mkdir(unfinished, { mode: 0o700 });
      await this.fill(unfinished);
      await rename(unfinished, join(folder, toName(now)));
    } catch (error) {
      // What is there of it must not keep the disk full.
      await rm(unfinished, { recursive: true, force: true });
      throw error;
    } finally {
      for (const store of stores) {
        store.release();
      }
    }
    await sync(folder);
    try {
      for (const name of await readdir(folder)) {
        if (COPY.test(name) && name !== toName(now)) {
          await rm(join(folder, name), { recursive: true });
        }
      }
    } finally {
      // The new copy is good, also when an older one cannot go.
      this.last = now;
    }
  }

  private async fill(folder: string): Promise<void> {
    const database = join(folder, 'docket.db');
    // Changes that Docket makes during this are in the copy too.
    await this.db.backup(database, {
      progress: () => {
        this.stopped.signal.throwIfAborted();
        return 100;
      },
    });
    const stored = this.check(database);
    await sync(database);
    for (const [table, store] of Object.entries(this.stores)) {
      // The same names as in the data folder, so that a restore is a copy of the folder.
      const files = join(folder, basename(store.folder));
      await mkdir(files, { mode: 0o700 });
      for (const file of stored.get(table) ?? []) {
        this.stopped.signal.throwIfAborted();
        for (const path of await store.copy(file, files)) {
          await sync(path);
        }
      }
      await sync(files);
    }
    await sync(folder);
  }

  /** Checks the copy, and returns what it says about its files by their table. */
  private check(path: string): Map<string, Stored[]> {
    const copy = new Database(path);
    try {
      // One file is easier to handle than one with a log beside it.
      copy.pragma('journal_mode = DELETE');
      if (copy.pragma('integrity_check', { simple: true }) !== 'ok') {
        throw new Damaged('The copy of the database is damaged.');
      }
      return new Map(
        Object.keys(this.stores).map((table) => [
          table,
          copy.prepare<[], Stored>(`SELECT number, preview FROM ${table}`).all(),
        ]),
      );
    } finally {
      copy.close();
    }
  }
}
