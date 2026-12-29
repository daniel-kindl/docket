// The page before this one, with its name, for the button Back (SPEC.md, R-085). The browser keeps
// it with each page of its history, so it is also there after a reload and after Forward.
import { useSyncExternalStore } from 'react';
import { MOVES } from './api.ts';

export interface Before {
  name: string;
  path: string;
  /** How far back it is. A page can change its own address, for example with a filter. */
  steps: number;
}

const KEY = 'docketBefore';

function read(): Before | undefined {
  const state: unknown = history.state;
  return typeof state === 'object' && state !== null && KEY in state
    ? (state[KEY] as Before)
    : undefined;
}

let before = read();
/** The page of one workspace has the path of all projects. Other parts of an address are filters. */
export function placeOf({ pathname, search }: Pick<Location, 'pathname' | 'search'>): string {
  const workspace = new URLSearchParams(search).get('workspace');
  return workspace === null ? pathname : `${pathname}?workspace=${workspace}`;
}

let here = placeOf(location);

/** A task is known by its ID, and another page by its title. */
function nameOf(path: string): string {
  const [, place, id = ''] = path.split('/');
  return place === 'tasks' ? decodeURIComponent(id) : document.title.replace(/ · Docket$/, '');
}

// Before the router, which then shows the other page, and while the title is still the old one.
for (const move of MOVES) {
  window.addEventListener(
    move,
    ({ type }) => {
      const from = here;
      here = placeOf(location);
      if (type === 'popstate') {
        before = read();
        return;
      }
      if (type === 'pushState') {
        if (from !== here) {
          before = { name: nameOf(from), path: from, steps: 1 };
        } else if (before !== undefined) {
          before = { ...before, steps: before.steps + 1 };
        }
      }
      if (before !== undefined) {
        // Not through the router, which would take it for another move.
        // A list keeps its length there too.
        const kept = history.state as object | null;
        History.prototype.replaceState.call(history, { ...kept, [KEY]: before }, '');
      }
    },
    { capture: true },
  );
}

function follow(notify: () => void): () => void {
  for (const move of MOVES) {
    window.addEventListener(move, notify);
  }
  return () => {
    for (const move of MOVES) {
      window.removeEventListener(move, notify);
    }
  };
}

export function useBefore(): Before | undefined {
  return useSyncExternalStore(follow, () => before);
}
