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
  private isRunning = false;
  private isStopped = false;

  constructor(
    private readonly rules: Rules,
    private readonly github: GitHub,
    private readonly now: Clock,
    private readonly log: Log,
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

  private look(): void {
    const time = this.now().getTime();
    // A clock that was set back must not stop the reads.
    if (!this.isRunning && Math.abs(time - this.last) >= EACH) {
      this.last = time;
      this.isRunning = true;
      void this.run();
    }
  }

  private async run(): Promise<void> {
    try {
      const watched = this.rules.listWatched();
      const { reads } = await this.github.readWhatWorks(watched.addresses);
      // After the stop, the database is closed.
      if (!this.isStopped) {
        for (const id of this.rules.applyReads(reads, watched.handovers)) {
          this.log({ actor: 'system', action: 'complete_task', id, result: 'ok' });
        }
      }
    } catch {
      this.log({ actor: 'system', action: 'read_github', result: 'failed' });
    } finally {
      this.isRunning = false;
    }
  }
}
