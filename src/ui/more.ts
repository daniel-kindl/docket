// How much of a long list the owner asked for with "Show more".
import { useEffect, useState } from 'react';
import { useHistoryState } from 'wouter/use-browser-location';

/** How many tasks a long list shows at first, and adds on request. */
export const FIRST_TASKS = 50;

/** "Show more" of a board adds this many finished tasks to each column. */
export const MORE_CARDS = 100;

interface Kept {
  more?: number;
}

/**
 * How many entries a list shows besides its first ones, and how to change that. Another list, with
 * another key, starts again. The history keeps the number too, so that Back opens the same list.
 */
export function useMore(key: string): [more: number, setMore: (more: number) => void] {
  const kept = useHistoryState<Kept | null>()?.more ?? 0;
  const [shown, setShown] = useState({ key, more: kept });
  if (shown.key !== key || kept > shown.more) {
    setShown({ key, more: kept });
  }
  const { more } = shown;
  useEffect(() => {
    if (more > kept) {
      history.replaceState({ more } satisfies Kept, '');
    }
  }, [more, kept]);
  return [
    more,
    (next) => {
      setShown({ key, more: next });
    },
  ];
}
