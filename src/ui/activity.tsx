// What happened to a task: who did it, when, and what changed.
import type { JSX } from 'react';
import type { Category, FieldChange, Priority, Task } from '../shared/schemas.ts';
import { CATEGORY_NAMES, formatDay, PRIORITY_NAMES } from './format.ts';
import { ActorLabel, DeletePart, Markdown, Time } from './parts.tsx';

function shortValue(field: FieldChange['field'], value: string): string {
  if (value === '') {
    return 'None';
  }
  if (field === 'category') {
    return CATEGORY_NAMES[value as Category];
  }
  if (field === 'priority') {
    return PRIORITY_NAMES[value as Priority];
  }
  return field === 'due' ? formatDay(value) : value;
}

/** Both values of a field. The long texts open with a click. */
function Change({ change }: { change: FieldChange }): JSX.Element {
  const { field } = change;
  if (!['title', 'description', 'checklist', 'links', 'pull_requests'].includes(field)) {
    return (
      <div className="muted">
        {shortValue(field, change.old)} → {shortValue(field, change.new)}
      </div>
    );
  }
  return (
    <details>
      <summary>Show the change</summary>
      <dl className="values">
        <dt>Before</dt>
        <dd>{change.old === '' ? 'None' : change.old}</dd>
        <dt>After</dt>
        <dd>{change.new === '' ? 'None' : change.new}</dd>
      </dl>
    </details>
  );
}

export function ActivityList({ task }: { task: Task }): JSX.Element {
  return (
    <ul className="activity" aria-label="Activity">
      {task.activity.map(({ number, by, at, text, details, change, comment }) => {
        const written = task.comments.find((other) => other.number === comment);
        return (
          <li key={number}>
            <span className="entry">
              <ActorLabel actor={by} />
              <span className="what">{text}</span>
              <span className="muted">
                <Time at={at} />
              </span>
            </span>
            {written !== undefined && (
              <div className="line">
                <Markdown text={written.text} />
                <DeletePart
                  path={`/api/comments/${written.number}`}
                  label="Delete comment"
                  name={String(written.number)}
                />
              </div>
            )}
            {change !== null && <Change change={change} />}
            {details.length > 0 && <div className="detail">{details.join('\n')}</div>}
          </li>
        );
      })}
    </ul>
  );
}
