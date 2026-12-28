// The milestones that the search found, each a link to its place on the page of its project.
import type { JSX } from 'react';
import { Link } from 'wouter';
import type { ListedMilestone } from '../shared/schemas.ts';
import { milestoneWhen } from './format.ts';

export function MilestoneRows({ milestones }: { milestones: ListedMilestone[] }): JSX.Element {
  return (
    <ul>
      {milestones.map(({ milestone, project, name, state, target, horizon, progress }) => (
        <li key={milestone}>
          <Link
            href={`/projects/${project}/milestones#milestone-${milestone}`}
            className="row status"
          >
            <span className="muted id">{project}</span>
            <span className="wide">{name}</span>
            {state === 'reached' && <span className="muted">Reached</span>}
            <span className="muted">{milestoneWhen({ target, horizon })}</span>
            <span className="muted">
              {progress.completed} of {progress.total}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
