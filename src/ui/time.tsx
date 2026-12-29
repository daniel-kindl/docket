import { useMutation, type UseMutationResult } from '@tanstack/react-query';
import { use, useState, type JSX } from 'react';
import type { Task, TimeEntry, TimeKind } from '../shared/schemas.ts';
import { send } from './api.ts';
import { formatClock, formatWork, TIME_KINDS } from './format.ts';
import { ActorLabel, DialogButton, Field, FormEnd, SendForm, Time } from './parts.tsx';
import { SayContext } from './say.ts';

export const KINDS = Object.keys(TIME_KINDS) as TimeKind[];

/** Starts or stops the timer of a task. Only one runs, so a start can stop the one of another. */
export function useTimer(task: Task): UseMutationResult<unknown, Error, void> {
  const say = use(SayContext);
  return useMutation({
    mutationFn: async () =>
      send('POST', `/api/tasks/${task.id}/${task.timer_runs ? 'stop' : 'start'}-timer`),
    onSuccess: (answer) => {
      const { stopped } = answer as { stopped?: string | null };
      if (typeof stopped === 'string') {
        say(`Timer of ${stopped} stopped`, `/tasks/${stopped}`);
      }
    },
  });
}

/** Sends only what the owner changed, because the form has no seconds. */
function CorrectForm({ entry, close }: { entry: TimeEntry; close: () => void }): JSX.Element {
  const [from, setFrom] = useState(entry.local_from);
  const [to, setTo] = useState(entry.local_to ?? '');
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (change: object) => send('PATCH', `/api/time/${entry.number}`, change),
    onSuccess: close,
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const change = {
          ...(from === entry.local_from ? {} : { from }),
          ...(to === (entry.local_to ?? '') ? {} : { to }),
        };
        if (Object.keys(change).length === 0) {
          close();
        } else {
          mutate(change);
        }
      }}
    >
      <Field
        label="From"
        name="from"
        type="datetime-local"
        value={from}
        onChange={({ target }) => {
          setFrom(target.value);
        }}
      />
      {entry.local_to !== null && (
        <Field
          label="To"
          name="to"
          type="datetime-local"
          value={to}
          onChange={({ target }) => {
            setTo(target.value);
          }}
        />
      )}
      <FormEnd label="Save" error={error} isPending={isPending} onCancel={close} />
    </form>
  );
}

function OwnEntry({ entry }: { entry: TimeEntry }): JSX.Element {
  const name = `time of ${entry.local_from.replace('T', ' ')}`;
  return (
    <span className="own">
      <DialogButton
        label="Correct"
        className="button quiet"
        name={`Correct ${name}`}
        title={`Correct ${name}`}
      >
        {(close) => <CorrectForm entry={entry} close={close} />}
      </DialogButton>
      <DialogButton
        label="Delete"
        className="button quiet"
        name={`Delete ${name}`}
        title={`Delete ${name}`}
      >
        {(close) => (
          <SendForm
            method="DELETE"
            path={`/api/time/${entry.number}`}
            label="Delete"
            tone="danger"
            cancelLabel="Back"
            onCancel={close}
            onDone={close}
          />
        )}
      </DialogButton>
    </span>
  );
}

export function TimeTotals({ task }: { task: Task }): JSX.Element | null {
  const kinds = KINDS.filter((kind) => task.time[kind] > 0);
  return kinds.length === 0 ? null : (
    <ul aria-label="Time">
      {kinds.map((kind) => (
        <li key={kind} aria-label={TIME_KINDS[kind]}>
          <span>{TIME_KINDS[kind]}</span> {formatWork(task.time[kind])}
        </li>
      ))}
    </ul>
  );
}

export function TimeEntries({ entries }: { entries: TimeEntry[] }): JSX.Element | null {
  return entries.length === 0 ? null : (
    <details open={entries.some(({ own }) => own)}>
      <summary>
        Time{' '}
        <span className="muted">
          {formatWork(entries.reduce((sum, { minutes }) => sum + minutes, 0))}
        </span>
      </summary>
      <ul className="entries" aria-label="Time entries">
        {entries.map((entry) => (
          <li key={entry.number} className="facts">
            <ActorLabel actor={entry.by} />
            <span>{TIME_KINDS[entry.kind]}</span>
            <span>{formatWork(entry.minutes)}</span>
            <span className="muted">
              <Time at={entry.from} /> –{' '}
              {entry.to === null ? (
                'now'
              ) : entry.local_from.slice(0, 10) === entry.local_to?.slice(0, 10) ? (
                formatClock(Date.parse(entry.to))
              ) : (
                <Time at={entry.to} />
              )}
            </span>
            {entry.own && <OwnEntry entry={entry} />}
          </li>
        ))}
      </ul>
    </details>
  );
}
