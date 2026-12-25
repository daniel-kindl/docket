// Tells the open pages that something changed. A message has no content: the page loads again
// what it shows, with its session (SPEC.md, R-042).
const MESSAGE = new TextEncoder().encode('data: changed\n\n');
// The browser waits this long before it connects again.
const HELLO = new TextEncoder().encode('retry: 1000\n\n');
const QUIET = new TextEncoder().encode(': \n\n');
/** Finds pages that are gone and sessions that ended outside this process. */
const CHECK_EVERY = 5_000;
/** A page that does not read gets a new connection later, not a longer queue. */
const QUEUE_LIMIT = 100;

interface Page {
  stream: ReadableStreamDefaultController<Uint8Array>;
  hasSession: () => boolean;
}

export class Live {
  private readonly pages = new Set<Page>();
  private readonly timer = setInterval(() => {
    this.send(QUIET);
  }, CHECK_EVERY).unref();

  /** One stream for each open page. It ends with the session. */
  open(hasSession: () => boolean): ReadableStream<Uint8Array> {
    let page: Page | undefined;
    return new ReadableStream<Uint8Array>({
      start: (stream) => {
        page = { stream, hasSession };
        this.pages.add(page);
        stream.enqueue(HELLO);
      },
      cancel: () => {
        if (page !== undefined) {
          this.pages.delete(page);
        }
      },
    });
  }

  readonly changed = (): void => {
    this.send(MESSAGE);
  };

  private send(message: Uint8Array): void {
    for (const page of this.pages) {
      if (page.hasSession() && (page.stream.desiredSize ?? 0) > -QUEUE_LIMIT) {
        page.stream.enqueue(message);
      } else {
        this.end(page);
      }
    }
  }

  private end(page: Page): void {
    this.pages.delete(page);
    page.stream.close();
  }

  stop(): void {
    clearInterval(this.timer);
    for (const page of this.pages) {
      this.end(page);
    }
  }
}
