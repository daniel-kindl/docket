// What became Completed in the last seven days: each task is a circle, and its area is the time.
import type { CSSProperties, JSX } from 'react';
import { Link } from 'wouter';
import type { FinishedDay, FinishedTask } from '../shared/schemas.ts';
import { dayFormat, formatWork } from './format.ts';

const formatWeekday = dayFormat({ weekday: 'short' });
/** The largest circle, as a root of minutes. A longer task makes all others smaller. */
const LARGEST = 15;

/** The time has whole minutes. A task with less than one has the circle of one. */
const timeOf = ({ minutes }: FinishedTask): number => Math.max(1, minutes.agents + minutes.owner);

function toLabel({ title, agents, minutes }: FinishedTask): string {
  return [
    title,
    ...(agents.length === 0 ? [] : [`${agents.join(', ')} ${formatWork(minutes.agents)}`]),
    ...(minutes.owner === 0 ? [] : [`You ${formatWork(minutes.owner)}`]),
  ].join(', ');
}

export function Week({ days }: { days: FinishedDay[] }): JSX.Element | null {
  if (days.length === 0) {
    return null;
  }
  const longest = Math.max(...days.flatMap(({ tasks }) => tasks.map(timeOf)));
  const scale = Math.min(1, LARGEST / Math.sqrt(longest));
  return (
    <ol className="week" aria-label="Completed this week">
      {days.map(({ day, tasks }) => (
        <li key={day}>
          <ul>
            {tasks.map((task) => (
              <li key={task.id}>
                <Link
                  href={`/tasks/${task.id}`}
                  className={task.agents.length === 0 ? 'own' : ''}
                  style={{ '--root': Math.sqrt(timeOf(task)) * scale } as CSSProperties}
                  aria-label={toLabel(task)}
                  title={toLabel(task)}
                >
                  <span />
                </Link>
              </li>
            ))}
          </ul>
          {formatWeekday(day)}
        </li>
      ))}
    </ol>
  );
}
