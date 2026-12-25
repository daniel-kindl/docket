import { useMutation, useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';
import { Link, useLocation } from 'wouter';
import type {
  Activity,
  Category,
  Comment,
  FieldChange,
  LinkedTask,
  Priority,
  StatusName,
  Step,
  Task,
  TaskLink,
} from '../../shared/schemas.ts';
import { ApiError, queries, sendFile } from '../api.ts';
import { Checklist, EditTask } from '../edit.tsx';
import { CATEGORY_NAMES, formatDay, formatMinutes, PRIORITY_NAMES } from '../format.ts';
import {
  ActorLabel,
  Ask,
  DialogButton,
  Field,
  Images,
  Markdown,
  OutsideLink,
  Pending,
  Proof,
  PullRequests,
  SendForm,
  TaskActions,
  TaskMarks,
  TextChange,
  Time,
} from '../parts.tsx';
import { ChangeStatus } from '../statuses.tsx';
import { TaskTime, TimerButton } from '../time.tsx';

/** The current step has the name of the status of the task. */
function Steps({ steps, status }: { steps: Step[]; status: StatusName }): JSX.Element {
  return (
    <ol className="steps" aria-label="Steps">
      {steps.map(({ category, state, by, minutes }) => {
        const name = state === 'current' ? status.name : CATEGORY_NAMES[category];
        return (
          <li
            key={category}
            className={state}
            aria-label={name}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className="line">
              <span className="strong">{name}</span>
              {minutes !== null && <span className="muted">{formatMinutes(minutes)}</span>}
            </span>
            {by !== null && <ActorLabel actor={by} />}
          </li>
        );
      })}
    </ol>
  );
}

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

function ActivityList({ entries }: { entries: Activity[] }): JSX.Element {
  return (
    <ul className="activity" aria-label="Activity">
      {entries.map(({ number, by, at, text, details, change }) => (
        <li key={number}>
          <span className="entry">
            <ActorLabel actor={by} />
            <span className="muted">
              <Time at={at} />
            </span>
          </span>
          <div>{text}</div>
          {change !== null && <Change change={change} />}
          {details.length > 0 && <div className="detail muted">{details.join('\n')}</div>}
        </li>
      ))}
    </ul>
  );
}

function LinkedTasks({ title, tasks }: { title: string; tasks: LinkedTask[] }): JSX.Element | null {
  return tasks.length === 0 ? null : (
    <section>
      <h2>{title}</h2>
      <ul className="links">
        {tasks.map((task) => (
          <li key={task.id}>
            <Link href={`/tasks/${task.id}`}>
              {task.id} {task.title}
            </Link>{' '}
            <span className="muted">{task.status.name}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Links({ links }: { links: TaskLink[] }): JSX.Element {
  return (
    <section>
      <h2>Links</h2>
      <ul className="links">
        {links.map(({ url, label }) => (
          <li key={`${url} ${label}`}>
            <OutsideLink href={url}>{label === '' ? url : label}</OutsideLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Asks first, and then deletes a part of the task. */
function DeletePart({
  path,
  label,
  name,
}: {
  path: string;
  label: string;
  name: string;
}): JSX.Element {
  return (
    <DialogButton label="Delete" name={`${label} ${name}`} title={`${label} ${name}`}>
      {(close) => (
        <SendForm
          method="DELETE"
          path={path}
          label={label}
          tone="danger"
          cancelLabel="Back"
          onCancel={close}
          onDone={close}
        />
      )}
    </DialogButton>
  );
}

function TaskImages({ task }: { task: Task }): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (file: File) => sendFile(`/api/tasks/${task.id}/images`, file),
  });
  return (
    <section className="stack">
      <div className="line">
        <h2>Images</h2>
        <label className="button file">
          Add image
          <input
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            disabled={isPending}
            onChange={({ target }) => {
              const file = target.files?.[0];
              if (file !== undefined) {
                mutate(file);
              }
              // The same file can be selected again after an error.
              target.value = '';
            }}
          />
        </label>
      </div>
      {error !== null && (
        <p className="danger" role="alert">
          {error.message}
        </p>
      )}
      <Images images={task.images}>
        {({ file, name, by, at }) => (
          <>
            <span className="cut">{name}</span>
            <span className="line">
              <ActorLabel actor={by} />
              <DeletePart path={`/api/files/${file}`} label="Delete image" name={name} />
            </span>
            <span className="muted">
              <Time at={at} />
            </span>
          </>
        )}
      </Images>
    </section>
  );
}

function Comments({ task }: { task: Task }): JSX.Element {
  return (
    <section className="stack">
      <h2>Comments</h2>
      {task.comments.length > 0 && (
        <ul className="comments" aria-label="Comments">
          {task.comments.map(({ number, by, at, text }: Comment) => (
            <li key={number}>
              <div className="line">
                <span className="entry">
                  <ActorLabel actor={by} />
                  <span className="muted">
                    <Time at={at} />
                  </span>
                </span>
                <DeletePart
                  path={`/api/comments/${number}`}
                  label="Delete comment"
                  name={String(number)}
                />
              </div>
              <Markdown text={text} />
            </li>
          ))}
        </ul>
      )}
      <SendForm path={`/api/tasks/${task.id}/comments`} label="Comment">
        <Field label="Comment" name="text">
          <textarea name="text" rows={3} required />
        </Field>
      </SendForm>
    </section>
  );
}

function MoveTask({ task }: { task: Task }): JSX.Element | null {
  return task.moves.length === 0 ? null : (
    <DialogButton label="Move" title={`Move ${task.id}`}>
      {(close) => (
        <SendForm
          path={`/api/tasks/${task.id}/move`}
          label="Move"
          cancelLabel="Back"
          onCancel={close}
          onDone={close}
        >
          <Field label="To" name="to">
            <select name="to">
              {task.moves.map((category) => (
                <option key={category} value={category}>
                  {CATEGORY_NAMES[category]}
                </option>
              ))}
            </select>
          </Field>
        </SendForm>
      )}
    </DialogButton>
  );
}

function DeleteTask({ task }: { task: Task }): JSX.Element {
  const [, navigate] = useLocation();
  return (
    <DialogButton label="Delete" title={`Delete ${task.id}: ${task.title}`}>
      {(close) => (
        <SendForm
          method="DELETE"
          path={`/api/tasks/${task.id}`}
          label="Delete task"
          tone="danger"
          cancelLabel="Back"
          onCancel={close}
          onDone={() => {
            navigate(`/projects/${task.project.key}`);
          }}
        />
      )}
    </DialogButton>
  );
}

export function TaskPage({ id }: { id: string }): JSX.Element {
  const { data: task, error } = useQuery(queries.task(id));
  // A task that was deleted a moment ago is still in the memory of the page.
  if (task === undefined || (error instanceof ApiError && error.status === 404)) {
    return <Pending error={error} />;
  }
  return (
    <>
      <title>{`${task.id} ${task.title} · Docket`}</title>
      <header className="top">
        <Link href={`/projects/${task.project.key}`}>{task.project.name}</Link>
        <span className="muted">{task.id}</span>
        <span className="space" />
        <TaskActions task={task} />
        <TimerButton task={task} />

        <ChangeStatus task={task} />
        <MoveTask task={task} />
        <EditTask task={task} />
        <DeleteTask task={task} />
      </header>
      <Steps steps={task.steps} status={task.status} />
      <div className="columns">
        <div className="content">
          <div>
            <h1 className="title">{task.title}</h1>
            <TaskMarks task={task} />
            <TextChange task={task} />
            {task.labels.length > 0 && (
              <ul className="labels" aria-label="Labels">
                {task.labels.map((label) => (
                  <li key={label}>{label}</li>
                ))}
              </ul>
            )}
          </div>
          {task.question !== null && (
            <section className="stack" aria-label="Question">
              <h2>Question</h2>
              <Ask key={task.question.number} task={task} question={task.question} />
            </section>
          )}
          {task.handover !== null && (
            <section className="stack">
              <h2>Hand-over</h2>
              <Proof task={task} />
            </section>
          )}
          {task.pull_requests.length > 0 && (
            <section>
              <h2>Pull requests</h2>
              <PullRequests pulls={task.pull_requests} />
            </section>
          )}
          {task.description !== '' && (
            <section>
              <h2>Description</h2>
              <Markdown text={task.description} />
            </section>
          )}
          {task.checklist.length > 0 && <Checklist task={task} />}
          <LinkedTasks title="Blocked by" tasks={task.blocked_by} />
          <LinkedTasks title="Blocks" tasks={task.blocks} />
          {task.links.length > 0 && <Links links={task.links} />}
          <TaskTime task={task} />
          <TaskImages task={task} />
          <Comments task={task} />
          <span className="fact muted">
            Created by <ActorLabel actor={task.created_by} /> <Time at={task.created_at} />
          </span>
        </div>
        <section className="content">
          <h2>Activity</h2>
          <ActivityList entries={task.activity} />
        </section>
      </div>
    </>
  );
}
