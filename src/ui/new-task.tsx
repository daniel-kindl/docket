import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useLocation } from 'wouter';
import { queries } from './api.ts';
import { draftOf } from './draft.ts';
import { DialogButton, Field, PriorityOptions, SendForm } from './parts.tsx';

const draftName = (project: string): string => `new task ${project}`;

/** The choice of a milestone in the form for a new task, when the project has one. */
function MilestoneChoice({ project }: { project: string }): JSX.Element | null {
  const milestones = useQuery(queries.project(project)).data?.milestones ?? [];
  return milestones.length === 0 ? null : (
    <Field label="Milestone" name="milestone">
      <select name="milestone" defaultValue={draftOf(draftName(project), 'milestone')}>
        <option value="">None</option>
        {milestones.map(({ milestone, name }) => (
          <option key={milestone} value={milestone}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** The form for a new task in this project. */
export function NewTask({
  project,
  className = 'button',
  opensTask = false,
}: {
  project: string;
  className?: string;
  /** For a page that does not show the new task. */
  opensTask?: boolean;
}): JSX.Element {
  const [, navigate] = useLocation();
  return (
    <DialogButton label="New task" title="New task" className={className}>
      {(close) => (
        <SendForm
          path="/api/tasks"
          label="Create task"
          draft={draftName(project)}
          onCancel={close}
          onDone={(answer) => {
            close();
            if (opensTask) {
              navigate(`/tasks/${(answer as { id: string }).id}`);
            }
          }}
        >
          <input type="hidden" name="project" value={project} />
          <Field label="Title" name="title" maxLength={200} />
          <Field label="Description" name="description">
            <textarea name="description" rows={8} maxLength={10_000} />
          </Field>
          <div className="pair">
            <Field label="Priority" name="priority">
              <select name="priority" defaultValue="normal">
                <PriorityOptions />
              </select>
            </Field>
            <Field label="Due date" name="due" type="date" required={false} />
          </div>
          <MilestoneChoice project={project} />
        </SendForm>
      )}
    </DialogButton>
  );
}
