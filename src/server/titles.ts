// The titles of the linked pages of the items (SPEC.md, R-051). Each address of an item is read
// once, one after the other, in the background. The database holds what waits, so a restart
// continues where it stopped.
import { setImmediate } from 'node:timers/promises';
import type { IdeaLink, TaskLink } from '../shared/schemas.ts';
import type { Clock } from './clock.ts';
import type { Db } from './database.ts';
import type { Log } from './log.ts';
import type { Network } from './network.ts';
import { readPageTitle } from './page-read.ts';

/**
 * Follows the links of an item, in the transaction that changes them: a new address waits, and a
 * removed one loses its title. A row never gets the number of an earlier one.
 */
export function syncTitles(db: Db, idea: number, links: string): void {
  db.prepare(
    `DELETE FROM idea_titles
     WHERE idea = ? AND url NOT IN (SELECT value ->> 'url' FROM json_each(?))`,
  ).run(idea, links);
  db.prepare(
    `INSERT OR IGNORE INTO idea_titles (idea, url, state)
     SELECT ?, value ->> 'url', 'waiting' FROM json_each(?)`,
  ).run(idea, links);
}

export function withTitles(db: Db, idea: number, links: TaskLink[]): IdeaLink[] {
  const rows = db
    .prepare<[number], { url: string; title: string | null }>(
      'SELECT url, title FROM idea_titles WHERE idea = ?',
    )
    .all(idea);
  const titles = new Map(rows.map(({ url, title }) => [url, title]));
  return links.map((link) => ({ ...link, title: titles.get(link.url) ?? null }));
}

interface Waiting {
  number: number;
  idea: number;
  url: string;
}

export class TitleReader {
  private readonly stopped = new AbortController();
  private isRunning = false;

  constructor(
    private readonly db: Db,
    private readonly network: Network,
    private readonly now: Clock,
    private readonly log: Log,
    private readonly onChange: () => void,
  ) {}

  /** Reads what waits. */
  wake(): void {
    if (!this.isRunning && !this.stopped.signal.aborted) {
      this.isRunning = true;
      void this.run();
    }
  }

  /** Ends an open read. */
  stop(): void {
    this.stopped.abort();
  }

  private async run(): Promise<void> {
    try {
      // The answer to the change that woke the reader goes first.
      await setImmediate();
      let next = this.take();
      while (next !== undefined) {
        await this.read(next);
        next = this.take();
      }
    } catch {
      this.log({ actor: 'system', action: 'read_title', result: 'failed' });
    } finally {
      this.isRunning = false;
    }
  }

  /**
   * The oldest address that waits. It is stored as failed before the first connection, so that
   * a crash cannot lead to a second try.
   */
  private take(): Waiting | undefined {
    // After the stop, the database is closed.
    return this.stopped.signal.aborted
      ? undefined
      : this.db
          .prepare<[string], Waiting>(
            `UPDATE idea_titles SET state = 'failed', at = ?
             WHERE number =
               (SELECT number FROM idea_titles WHERE state = 'waiting' ORDER BY number LIMIT 1)
             RETURNING number, idea, url`,
          )
          .get(this.now().toISOString());
  }

  private async read({ number, idea, url }: Waiting): Promise<void> {
    const title = await readPageTitle(url, this.network, this.stopped.signal);
    // Without its row, the link was removed or its item deleted, and the title is thrown away.
    if (title !== null && !this.stopped.signal.aborted) {
      const { changes } = this.db
        .prepare(`UPDATE idea_titles SET state = 'done', title = ? WHERE number = ?`)
        .run(title, number);
      if (changes > 0) {
        this.onChange();
      }
    }
    this.log({
      actor: 'system',
      action: 'read_title',
      id: String(idea),
      result: title === null ? 'failed' : 'ok',
    });
  }
}
