// One ntfy message for each question to the owner (SPEC.md, R-052). The database holds the state,
// so a restart continues where it stopped. The address is a secret: no error of a request is
// logged, because its text can contain it.
import type { Db } from './database.ts';
import type { Log } from './log.ts';

const ATTEMPTS = 3;
/** The pauses after the first and the second attempt. */
const PAUSES = [1_000, 4_000];
const TIMEOUT = 5_000;

interface Waiting {
  row: number;
  task: string;
  attempts: number;
}

export class Notifier {
  private readonly stopped = new AbortController();
  private isRunning = false;

  constructor(
    private readonly db: Db,
    private readonly address: URL | undefined,
    /** The address of the UI that the message links to. */
    private readonly origin: URL,
    private readonly log: Log,
    private readonly onChange: () => void,
  ) {}

  /** Sends what waits, one message after the other. */
  wake(): void {
    if (this.address === undefined) {
      this.db
        .prepare(`UPDATE questions SET notification = 'off' WHERE notification = 'waiting'`)
        .run();
      return;
    }
    if (!this.isRunning) {
      this.isRunning = true;
      void this.run(this.address);
    }
  }

  stop(): void {
    this.stopped.abort();
  }

  private async run(address: URL): Promise<void> {
    try {
      let waiting = this.findWaiting();
      while (waiting !== undefined && !this.stopped.signal.aborted) {
        await this.attempt(address, waiting);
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
             WHERE notification = 'waiting' AND ended_at IS NULL ORDER BY row LIMIT 1`,
          )
          .get();
  }

  private async attempt(address: URL, { row, task, attempts }: Waiting): Promise<void> {
    if (attempts >= ATTEMPTS) {
      this.finish(row, task, 'failed');
      return;
    }
    // This is stored first, so a crash cannot lead to a fourth attempt.
    this.db.prepare('UPDATE questions SET attempts = attempts + 1 WHERE row = ?').run(row);
    const isSent = await this.post(address, task);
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

  private async post(address: URL, task: string): Promise<boolean> {
    try {
      const response = await fetch(address, {
        method: 'POST',
        body: `${task} needs you`,
        headers: { click: `${this.origin.origin}/tasks/${task}` },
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
    this.onChange();
  }
}
