// What the tests of the page titles share (SPEC.md, R-051): a server with a pretended internet,
// items with links, and the reads in the log.
import { expect } from 'vitest';
import { Docket, type Answer, type Owner } from './docket.ts';
import { Pages } from './pages.ts';

interface Link {
  url: string;
  label: string;
  title: string | null;
}

export interface Idea {
  number: number;
  version: number;
  links: Link[];
  suggested_title: string;
}

export async function ok<Data>(answer: Promise<Answer>): Promise<Data> {
  const { status, text } = await answer;
  expect(status, text).toBeLessThan(300);
  return JSON.parse(text) as Data;
}

export class World {
  private constructor(
    readonly pages: Pages,
    readonly docket: Docket,
    readonly owner: Owner,
  ) {}

  /** The pages are set up first, because a server reads an old database at its start. */
  static async start(
    setUp: (pages: Pages) => Promise<void> = async () => {
      // Nothing to set up.
    },
    options: Parameters<typeof Docket.start>[0] | ((pages: Pages) => object) = {},
  ): Promise<World> {
    const pages = await Pages.start();
    await setUp(pages);
    const given = typeof options === 'function' ? options(pages) : options;
    const docket = await Docket.start({ ...given, net: pages.net });
    return new World(pages, docket, await docket.login());
  }

  /** Call it after a change of the names or the sites. */
  update(): void {
    this.docket.setNet(this.pages.net);
  }

  async stop(): Promise<void> {
    await this.docket.stop();
    await this.pages.stop();
  }

  /** Makes an item with these links, and returns its number. */
  async add(...addresses: string[]): Promise<number> {
    const content = addresses.join('\n');
    return (await ok<{ number: number }>(this.owner.post('/api/ideas', { content }))).number;
  }

  async idea(number: number): Promise<Idea> {
    return ok<Idea>(this.owner.get(`/api/ideas/${number}`));
  }

  /** Changes the links of an item. */
  async links(number: number, ...addresses: string[]): Promise<void> {
    const { version } = await this.idea(number);
    const links = addresses.map((url) => ({ url, label: '' }));
    await ok(this.owner.send('PATCH', `/api/ideas/${number}`, { version, links }));
  }

  /** The reads of the links of an item that have ended, as the log has them. */
  reads(number: number): ('ok' | 'failed')[] {
    return this.docket.log
      .split('\n')
      .filter((line) => line.includes('"read_title"'))
      .map((line) => JSON.parse(line) as { id: string; result: 'ok' | 'failed' })
      .filter(({ id }) => id === String(number))
      .map(({ result }) => result);
  }

  /** Waits until this many reads of the item have ended. */
  async read(number: number, count: number, timeout = 8_000): Promise<void> {
    await expect.poll(() => this.reads(number).length, { timeout, interval: 20 }).toBe(count);
  }

  /** The titles of the links of an item, after all of them were read. */
  async titles(number: number, count?: number): Promise<(string | null)[]> {
    const links = count ?? (await this.idea(number)).links.length;
    await this.read(number, links);
    return (await this.idea(number)).links.map((link) => link.title);
  }
}
