// Another one changed a text while the owner wrote theirs (SPEC.md, R-083).
import { useEffect, useRef, type JSX, type ReactNode } from 'react';
import type { Actor } from '../shared/schemas.ts';
import { ActorLabel } from './parts.tsx';

export interface ClashText {
  name: string;
  by: Actor;
  /** The text when the owner began, and the one of now. */
  before: string;
  now: string;
}

const isLetter = (letter: string | undefined): boolean =>
  letter !== undefined && /[\p{L}\p{N}]/u.test(letter);

/** Splits the text of now into what is the same as before, what is new, and the same again. */
function splitNew(before: string, now: string): [string, string, string] {
  const most = Math.min(before.length, now.length);
  let start = 0;
  while (start < most && before[start] === now[start]) {
    start++;
  }
  let end = 0;
  while (end < most - start && before.at(-1 - end) === now.at(-1 - end)) {
    end++;
  }
  let until = now.length - end;
  // Only whole words.
  while (start > 0 && isLetter(now[start - 1])) {
    start--;
  }
  while (until < now.length && isLetter(now[until])) {
    until++;
  }
  return [now.slice(0, start), now.slice(start, until), now.slice(until)];
}

function Now({ before, now }: Pick<ClashText, 'before' | 'now'>): JSX.Element {
  const [same, added, rest] = splitNew(before, now);
  return (
    <div className="now">
      {now === '' ? 'None' : same}
      {added !== '' && <mark>{added}</mark>}
      {rest}
    </div>
  );
}

/** Both texts, one beside the other. The owner keeps the one of now or saves theirs. */
export function Clash({
  texts,
  yours,
  isPending,
  error,
  onKeep,
  onSave,
}: {
  texts: ClashText[];
  /** The text of the owner, which they can still change. */
  yours: (name: string) => ReactNode;
  isPending: boolean;
  error: Error | null;
  onKeep: (name: string) => void;
  onSave: () => void;
}): JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const first = texts[0]?.name;
  useEffect(() => {
    headingRef.current?.focus();
  }, [first]);
  return (
    <form
      className="clash"
      // The answer closes the form, so nothing can change on the way.
      inert={isPending}
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      {texts.map((text) => (
        <section key={text.name} aria-label={text.name}>
          <h2 ref={text.name === first ? headingRef : undefined} tabIndex={-1}>
            <ActorLabel actor={text.by} /> changed the {text.name}
          </h2>
          <div className="both">
            <div>
              <h3>Now</h3>
              <Now before={text.before} now={text.now} />
              <button
                type="button"
                className="button"
                onClick={() => {
                  onKeep(text.name);
                }}
              >
                Keep this
              </button>
            </div>
            <div>
              <h3>Yours</h3>
              {yours(text.name)}
            </div>
          </div>
        </section>
      ))}
      <div className="actions">
        <button type="submit" className="button main" disabled={isPending}>
          Save yours
        </button>
        {error !== null && (
          <span className="danger" role="alert">
            {error.message}
          </span>
        )}
      </div>
    </form>
  );
}
