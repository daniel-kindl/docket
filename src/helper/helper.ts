// Installs a new version of Docket when the owner asks for it in the UI, and takes it back when
// it does not start (SPEC.md, R-075, R-076).
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { readSmall, syncFolder, writeWhole } from '../shared/exchange.ts';
import { isHigher, readLatest, VERSION } from '../shared/release.ts';
import {
  FAILURES,
  type Failure,
  type HelperStatus,
  LIFE,
  READY_FILE,
  readySign,
  REQUEST_FILE,
  REQUEST_LIFE,
  STATUS_FILE,
  updateRequest,
  updateState,
} from '../shared/update.ts';
import { type Compose, isDiskFull, roomOf, type Setup } from './compose.ts';
import { copyFolder, emptyFolder, sizeOf } from './folder.ts';

const LOOK = 1_000;
const BEAT = 30_000;
/** The new version has this time for its sign. */
const START_LIFE = LIFE;
/** A way back that failed is tried again after this. */
const RETRY = 15_000;
const MARGIN = 100 * 1_000_000;
const RESERVE = 1_000_000;

const version = z.string().regex(VERSION);
/** An update that is not over. It is on the disk before each step begins. */
const job = z.object({
  number: z.int(),
  from: version,
  to: version,
  start: z.string(),
  /** `prepare`: Docket runs. `copy`: it stands still, and its data is as it was. `try`: the new
   * version can have changed the data. `back`: the data of before comes back. `restart`: it is
   * there, and the old version can have changed it since. */
  step: z.enum(['prepare', 'copy', 'try', 'back', 'restart']),
  reason: z.enum(FAILURES).nullable(),
});
type Job = z.output<typeof job>;
const saved = z.object({ job: job.nullable(), last: updateState.nullable() });

class UpdateError extends Error {
  constructor(
    readonly reason: Failure,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

const wait = async (time: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, time);
  });

function say(text: string): void {
  process.stdout.write(`${text}\n`);
}

/** Runs a step, and names the reason for the owner when it fails. */
async function or<T>(reason: Failure, step: Promise<T>): Promise<T> {
  try {
    return await step;
  } catch (error) {
    throw new UpdateError(isDiskFull(error) ? 'disk_full' : reason, error);
  }
}

export class Helper {
  private job: Job | null = null;
  /** The new version of this job gave its sign, so its data stays, whatever comes. */
  private isInstalled = false;
  private setup: Setup | undefined;
  private beats: Promise<void> = Promise.resolve();
  private last: HelperStatus['update'] = null;
  private lastBeat = 0;
  private problem = '';
  private readonly stateFile: string;
  private readonly copy: string;
  /** Its room lets the way back begin on a disk that is full. */
  private readonly reserve: string;

  constructor(
    private readonly compose: Compose,
    /** The folder of the helper. The container must not see it. */
    private readonly folder: string,
    private readonly github: string,
  ) {
    this.stateFile = join(folder, 'state.json');
    this.copy = join(folder, 'data-before');
    this.reserve = join(folder, 'reserve');
  }

  async run(): Promise<never> {
    const text = await readFile(this.stateFile, 'utf8').catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return JSON.stringify({ job: null, last: null });
      }
      throw error;
    });
    ({ job: this.job, last: this.last } = saved.parse(JSON.parse(text)));
    for (;;) {
      try {
        await this.look();
        this.problem = '';
      } catch (error) {
        const problem = error instanceof Error ? error.message : String(error);
        if (problem !== this.problem) {
          this.problem = problem;
          say(problem);
        }
        await wait(this.job === null ? LOOK : RETRY);
      }
      await wait(LOOK);
    }
  }

  private async look(): Promise<void> {
    if (this.job !== null) {
      // It can have another version after this.
      this.setup = undefined;
      const setup = await this.compose.read([this.folder]);
      await this.withBeat(setup, async () => this.finish(setup));
    }
    if (Date.now() - this.lastBeat < BEAT && this.setup !== undefined) {
      await this.takeRequest(this.setup);
      return;
    }
    // Without a file that it can work with, the helper gives no sign, and Docket has no button.
    this.setup = undefined;
    const setup = await this.compose.read([this.folder]);
    await this.compose.checkFile(setup);
    this.setup = setup;
    await this.beat(setup);
    await this.takeRequest(setup);
  }

  private async takeRequest(setup: Setup): Promise<void> {
    const request = await readSmall(join(setup.request, REQUEST_FILE), updateRequest);
    if (request === undefined || request.number === this.last?.number) {
      return;
    }
    const age = Date.now() - Date.parse(request.at);
    if (age < 0 || age > REQUEST_LIFE) {
      return;
    }
    const start = randomBytes(24).toString('hex');
    const { number, version: to } = request;
    await this.save({ number, from: setup.version, to, start, step: 'prepare', reason: null });
    say(`Update from ${setup.version} to ${to}`);
    this.setup = undefined;
    await this.withBeat(setup, async () => this.update(setup, start));
  }

  private async update(setup: Setup, start: string): Promise<void> {
    try {
      await this.prepare(setup);
      await this.step('copy');
      await or('copy', this.compose.stop());
      await or('copy', this.copyData(setup));
      await this.step('try');
      await this.tryVersion(setup, start);
    } catch (error) {
      const reason = error instanceof UpdateError ? error.reason : 'interrupted';
      say(`${reason}: ${error instanceof Error ? error.message : String(error)}`);
      await this.takeBack(setup, reason);
      return;
    }
    await this.end('done', null);
  }

  /** Docket runs during this. */
  private async prepare(setup: Setup): Promise<void> {
    const { to, from } = this.current;
    // Somebody can have changed the file, and not started that version.
    if (!(await or('refused', this.compose.runs(setup, from)))) {
      throw new UpdateError('refused', `${from} is in the compose file, but does not run.`);
    }
    const latest = await or('no_github', readLatest(this.github));
    if (latest?.version !== to || !isHigher(to, from)) {
      throw new UpdateError('refused', `${to} is not the latest version, or not a higher one.`);
    }
    const image = await or('download', this.compose.imageSize(setup));
    const images = await or('download', this.compose.imageRoom());
    const own = await or('copy', roomOf(this.folder));
    // The copy of the last update goes, but not before Docket has a new image.
    const data = Math.max(0, (await sizeOf(setup.data)) - (await sizeOf(this.copy))) + MARGIN;
    const isOneDisk = images.device === own.device;
    if (images.free < image + (isOneDisk ? data : 0) || own.free < data) {
      throw new UpdateError('disk_full', 'The disk has no room for the image and the copy.');
    }
    await or('copy', writeWhole(this.reserve, '-'.repeat(RESERVE), 0o600));
    await or('download', this.compose.download(setup, to));
  }

  private async copyData(setup: Setup): Promise<void> {
    await this.removeCopy();
    await mkdir(this.copy, { mode: 0o700 });
    await copyFolder(setup.data, this.copy);
    await syncFolder(this.folder);
  }

  private async removeCopy(): Promise<void> {
    await emptyFolder(this.copy).catch((error: unknown) => {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
        throw error;
      }
    });
    await rm(this.copy, { recursive: true, force: true });
  }

  private async tryVersion(setup: Setup, start: string): Promise<void> {
    const { to } = this.current;
    // The sign of life goes on with this value, and Docket gives it back when it is ready.
    await or('not_started', this.beat(setup));
    await or('not_started', this.compose.setVersion(setup, to));
    await or('not_started', this.compose.start());
    // Not the time of day, which can jump.
    const end = performance.now() + START_LIFE;
    while (!(await this.isReady(setup, start))) {
      if (performance.now() > end) {
        throw new UpdateError('not_started', 'The new version gave no sign.');
      }
      if (!(await or('not_started', this.compose.runs(setup, to)))) {
        throw new UpdateError('not_started', 'The new version ended.');
      }
      await wait(LOOK / 2);
    }
    this.isInstalled = true;
  }

  private async isReady(setup: Setup, start: string): Promise<boolean> {
    const sign = await readSmall(join(setup.request, READY_FILE), readySign);
    return sign?.start === start && sign.version === this.current.to;
  }

  /** After a stop of the helper or of the server in the middle of an update. */
  private async finish(setup: Setup): Promise<void> {
    const { step, start, reason } = this.current;
    if (this.isInstalled || (step === 'try' && (await this.isReady(setup, start)))) {
      await this.keep();
      return;
    }
    await this.takeBack(setup, reason ?? 'interrupted');
  }

  /** The new version gave its sign, but it can stand still. */
  private async keep(): Promise<void> {
    this.isInstalled = true;
    await this.compose.start();
    await this.end('done', null);
  }

  /** The old version runs again after this. When it fails, the same is tried again later. */
  private async takeBack(setup: Setup, reason: Failure): Promise<void> {
    const { step, from, start } = this.current;
    if (step === 'try') {
      await this.compose.stop();
    }
    // Not before the stop, because the new version could take this room too.
    await rm(this.reserve, { force: true });
    if (step === 'copy') {
      await this.removeCopy();
    }
    if (step === 'try') {
      // Its last moment was enough for the sign. None can come after this.
      if (await this.isReady(setup, start)) {
        await this.keep();
        return;
      }
    }
    await this.step(step === 'try' ? 'back' : step, reason);
    if (step === 'back') {
      await this.compose.stop();
    }
    if (step === 'try' || step === 'back') {
      await emptyFolder(setup.data);
      await copyFolder(this.copy, setup.data);
      await this.step('restart', reason);
    }
    if (step !== 'prepare') {
      await this.compose.setVersion(setup, from);
      await this.compose.start();
    }
    await this.end('failed', reason);
  }

  private get current(): Job {
    if (this.job === null) {
      throw new Error('No update runs.');
    }
    return this.job;
  }

  private async step(step: Job['step'], reason: Failure | null = null): Promise<void> {
    await this.save({ ...this.current, step, reason });
  }

  private async end(state: 'done' | 'failed', reason: Failure | null): Promise<void> {
    const { number, to } = this.current;
    await rm(this.reserve, { force: true });
    const last = { number, version: to, at: new Date().toISOString(), state, reason };
    await writeWhole(this.stateFile, JSON.stringify({ job: null, last }), 0o600);
    this.job = null;
    this.isInstalled = false;
    this.last = last;
    say(`Update to ${to}: ${reason ?? state}`);
  }

  private async save(next: Job): Promise<void> {
    await writeWhole(this.stateFile, JSON.stringify({ job: next, last: this.last }), 0o600);
    this.job = next;
  }

  /** Gives the sign of life during a long step, and at its end what came out. */
  private async withBeat(setup: Setup, work: () => Promise<void>): Promise<void> {
    // A disk that is full must not stop the way back, which makes room.
    const beat = async (): Promise<void> =>
      this.beat(setup).catch((error: unknown) => {
        say(String(error));
      });
    await beat();
    const timer = setInterval(() => void beat(), BEAT);
    try {
      await work();
    } finally {
      clearInterval(timer);
      await beat();
    }
  }

  /** One after the other, so that an older state does not replace a newer one. */
  private async beat(setup: Setup): Promise<void> {
    const beat = this.beats.then(async () => this.writeStatus(setup));
    this.beats = beat.catch(() => undefined);
    return beat;
  }

  private async writeStatus(setup: Setup): Promise<void> {
    const alive = new Date().toISOString();
    const running = this.job;
    const status: HelperStatus = {
      alive,
      start: running?.step === 'try' ? running.start : null,
      update:
        running === null
          ? this.last
          : {
              number: running.number,
              version: running.to,
              at: alive,
              state: 'running',
              reason: null,
            },
    };
    await writeWhole(join(setup.status, STATUS_FILE), JSON.stringify(status));
    this.lastBeat = Date.now();
  }
}
