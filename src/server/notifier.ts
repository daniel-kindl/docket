// One ntfy message for each question to the owner (SPEC.md, R-052). The database holds the state,
// so a restart continues where it stopped. The address is a secret: no error of a request is
// logged, because its text can contain it.
import type { NotificationState } from '../shared/schemas.ts';
import type { Config } from './config.ts';
import type { Db } from './database.ts';
import { Refusal } from './errors.ts';
import type { Log } from './log.ts';

const ATTEMPTS = 3;
/** The pauses after the first and the second attempt. */
const PAUSES = [1_000, 4_000];
const TIMEOUT = 5_000;

type Ntfy = NonNullable<Config['ntfy']>;

interface Waiting {
  row: number;
  task: string;
  attempts: number;
}

export class Notifier {
  private readonly stopped = new AbortController();
  private isRunning = false;
  private hasFailed: boolean;

  constructor(
    private readonly db: Db,
    private readonly ntfy: Config['ntfy'],
    private readonly log: Log,
    private readonly onChange: () => void,
  ) {
    // An older Docket stored only the results of the questions.
    this.hasFailed =
      db
        .prepare<[], string | null>(
          `SELECT ifnull(
             (SELECT value FROM settings WHERE name = 'notification'),
             (SELECT notification FROM questions
              WHERE notification IN ('sent', 'failed') ORDER BY row DESC LIMIT 1))`,
        )
        .pluck()
        .get() === 'failed';
  }

  get state(): NotificationState {
    return this.ntfy === undefined ? 'off' : this.hasFailed ? 'failed' : 'on';
  }

  /** One message without a task, so that the owner knows that the phone gets it. */
  async test(): Promise<void> {
    if (this.ntfy === undefined) {
      const next = 'Set DOCKET_NTFY_FILE on the server.';
      throw new Refusal('conflict', 'Notifications are off.', next);
    }
    const isSent = await this.post(this.ntfy, 'Docket sends notifications', '/');
    if (this.stopped.signal.aborted) {
      throw new Refusal('conflict', 'Docket stops.', 'Try again.');
    }
    this.record(!isSent);
    if (!isSent) {
      throw new Refusal('conflict', 'ntfy did not take the message.', 'Check its address.');
    }
  }

  /** Sends what waits, one message after the other. */
  wake(): void {
    if (this.ntfy === undefined) {
      this.db
        .prepare(`UPDATE questions SET notification = 'off' WHERE notification = 'waiting'`)
        .run();
      return;
    }
    if (!this.isRunning) {
      this.isRunning = true;
      void this.run(this.ntfy);
    }
  }

  stop(): void {
    this.stopped.abort();
  }

  private async run(ntfy: Ntfy): Promise<void> {
    try {
      let waiting = this.findWaiting();
      while (waiting !== undefined && !this.stopped.signal.aborted) {
        await this.attempt(ntfy, waiting);
        waiting = this.findWaiting();
      }
    } catch {
      this.log({ actor: 'system', action: 'notify', result: 'failed' });
    } finally {
      this.isRunning = false;
    }
  }

  private findWaiting(): Waiting | undefined {
    // After the stop, the database is closed.
    return this.stopped.signal.aborted
      ? undefined
      : this.db
          .prepare<[], Waiting>(
            `SELECT row, task, attempts FROM questions
             WHERE notification = 'waiting' ORDER BY row LIMIT 1`,
          )
          .get();
  }

  private async attempt(ntfy: Ntfy, { row, task, attempts }: Waiting): Promise<void> {
    if (attempts >= ATTEMPTS) {
      this.finish(row, task, 'failed');
      return;
    }
    // This is stored first, so a crash cannot lead to a fourth attempt.
    this.db.prepare('UPDATE questions SET attempts = attempts + 1 WHERE row = ?').run(row);
    const isSent = await this.post(ntfy, `${task} needs you`, `/tasks/${task}`);
    if (this.stopped.signal.aborted) {
      return;
    }
    if (isSent) {
      this.finish(row, task, 'sent');
    } else if (attempts + 1 >= ATTEMPTS) {
      this.finish(row, task, 'failed');
    } else {
      await this.pause(PAUSES[attempts] ?? 0);
    }
  }

  private async post({ address, origin }: Ntfy, body: string, path: string): Promise<boolean> {
    try {
      const response = await fetch(address, {
        method: 'POST',
        body,
        headers: { click: `${origin.origin}${path}` },
        redirect: 'manual',
        signal: AbortSignal.any([this.stopped.signal, AbortSignal.timeout(TIMEOUT)]),
      });
      await response.body?.cancel();
      return response.ok;
    } catch {
      return false;
    }
  }

  private async pause(milliseconds: number): Promise<void> {
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        this.stopped.signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, milliseconds);
      this.stopped.signal.addEventListener('abort', done);
    });
  }

  private finish(row: number, task: string, state: 'sent' | 'failed'): void {
    this.db.prepare('UPDATE questions SET notification = ? WHERE row = ?').run(state, row);
    this.log({
      actor: 'system',
      action: 'notify',
      id: task,
      result: state === 'sent' ? 'ok' : 'failed',
    });
    this.record(state === 'failed');
  }

  private record(hasFailed: boolean): void {
    this.hasFailed = hasFailed;
    this.db
      .prepare(
        `INSERT INTO settings (name, value) VALUES ('notification', ?)
         ON CONFLICT (name) DO UPDATE SET value = excluded.value`,
      )
      .run(hasFailed ? 'failed' : 'sent');
    this.onChange();
  }
}
