// What the owner can take back for a short time (SPEC.md, R-078). It is only in memory: after a new
// start, the page says that the change cannot be taken back, and nothing is lost.
import { randomUUID } from 'node:crypto';
import type { Undo } from '../shared/schemas.ts';

const TIME = 30_000;

/** It keeps no text of a task or a milestone, which the owner can delete in the meantime. */
interface Offer {
  /** What the log calls the thing. */
  id: string;
  /** Refuses when the value changed again or cannot be set. */
  run: (at: string) => void;
}

export class Undos {
  private readonly offers = new Map<string, Offer & { until: number }>();

  /** `text` is the change, in words. */
  add(at: string, text: string, offer: Offer): Undo {
    const now = Date.parse(at);
    for (const [word, { until }] of this.offers) {
      if (until < now) {
        this.offers.delete(word);
      }
    }
    const word = randomUUID();
    this.offers.set(word, { ...offer, until: now + TIME });
    return { word, text };
  }

  find(word: string, at: string): Offer | undefined {
    const offer = this.offers.get(word);
    return offer === undefined || offer.until < Date.parse(at) ? undefined : offer;
  }

  forget(word: string): void {
    this.offers.delete(word);
  }
}
