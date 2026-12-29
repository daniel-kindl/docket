// Reads the linked pull requests once a minute (SPEC.md, R-028).
import type { Clock } from './clock.ts';
import type { GitHub } from './github.ts';
import type { Log } from './log.ts';
import type { Rules } from './rules.ts';

const EACH = 60_000;
/** How often the watcher looks at the clock, which the tests move. */
const LOOK = 1_000;

export class Watcher {
  private readonly timer: NodeJS.Timeout;
  private last = -Infinity;
  private running: Promise<void> | undefined;
  private isStopped = false;

  constructor(
    private readonly rules: Rules,
    private readonly github: GitHub,
    private readonly now: Clock,
    private readonly log: Log,
    /** Runs when the open pages must know of a read. */
    private readonly onRead: () => void,
  ) {
    this.timer = setInterval(() => {
      this.look();
    }, LOOK);
    this.look();
  }

  stop(): void {
    this.isStopped = true;
    clearInterval(this.timer);
  }

  /** Reads now, for the owner who does not want to wait. */
  async check(): Promise<void> {
    await this.running;
    this.github.endPause();
    await this.start();
    this.onRead();
  }

  private look(): void {
    const time = this.now().getTime();
    // A clock that was set back must not stop the reads.
    if (this.running === undefined && Math.abs(time - this.last) >= EACH) {
      void this.start();
    }
  }

  private async start(): Promise<void> {
    this.last = this.now().getTime();
    this.running ??= this.run().finally(() => {
      this.running = undefined;
    });
    await this.running;
  }

  private async run(): Promise<void> {
    try {
      const watched = this.rules.listWatched();
      const isFirst = this.github.readAt === null;
      const { reads } = await this.github.readWhatWorks(watched.addresses);
      // After the stop, the database is closed.
      if (!this.isStopped) {
        for (const id of this.rules.applyReads(reads, watched.handovers)) {
          this.log({ actor: 'system', action: 'complete_task', id, result: 'ok' });
        }
        if (isFirst && this.github.readAt !== null) {
          this.onRead();
        }
      }
    } catch {
      this.log({ actor: 'system', action: 'read_github', result: 'failed' });
    }
  }
}
