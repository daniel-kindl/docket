// The items of the Dump as rows, each a link to its page.
import type { JSX } from 'react';
import { Link } from 'wouter';
import type { IdeaRow } from '../shared/schemas.ts';
import { formatMinutes, IDEA_STATE_NAMES } from './format.ts';
import { ActorLabel } from './parts.tsx';

export function IdeaRows({ ideas }: { ideas: IdeaRow[] }): JSX.Element {
  return (
    <ul>
      {ideas.map(({ number, line, state, created_by, minutes, files }) => (
        <li key={number}>
          <Link href={`/dump/${number}`} className="row status" data-idea={number}>
            <span className="wide">{line === '' ? `Idea ${number}` : line}</span>
            {files > 0 && (
              <span className="muted">{files === 1 ? '1 file' : `${files} files`}</span>
            )}
            <span className="state muted">{IDEA_STATE_NAMES[state]}</span>
            <ActorLabel actor={created_by} />
            <span className="muted age">{formatMinutes(minutes)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
