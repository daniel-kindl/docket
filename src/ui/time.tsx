import { useMutation } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import type { Task, TimeEntry, TimeKind } from '../shared/schemas.ts';
import { send } from './api.ts';
import { formatWork, TIME_KINDS } from './format.ts';
import { ActorLabel, DialogButton, Field, FormEnd, SendForm, Time } from './parts.tsx';

export const KINDS = Object.keys(TIME_KINDS) as TimeKind[];

export function TimerButton({ task }: { task: Task }): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () =>
      send('POST', `/api/tasks/${task.id}/${task.timer_runs ? 'stop' : 'start'}-timer`),
  });
  return (
    <>
      <button
        type="button"
        className="button"
        disabled={isPending}
        onClick={() => {
          mutate();
        }}
      >
        {task.timer_runs ? 'Stop timer' : 'Start timer'}
      </button>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </>
  );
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
      <DialogButton label="Correct" name={`Correct ${name}`} title={`Correct ${name}`}>
        {(close) => <CorrectForm entry={entry} close={close} />}
      </DialogButton>
      <DialogButton label="Delete" name={`Delete ${name}`} title={`Delete ${name}`}>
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

export function TaskTime({ task }: { task: Task }): JSX.Element {
  return (
    <section className="stack">
      <h2>Time</h2>
      <ul className="facts" aria-label="Time">
        {KINDS.map((kind) => (
          <li key={kind} aria-label={TIME_KINDS[kind]}>
            <span className="muted">{TIME_KINDS[kind]}</span> {formatWork(task.time[kind])}
          </li>
        ))}
      </ul>
      {task.time_entries.length > 0 && (
        <details open={task.time_entries.some(({ own }) => own)}>
          <summary>Entries</summary>
          <ul className="entries" aria-label="Time entries">
            {task.time_entries.map((entry) => (
              <li key={entry.number} className="facts">
                <ActorLabel actor={entry.by} />
                <span>{TIME_KINDS[entry.kind]}</span>
                <span>{formatWork(entry.minutes)}</span>
                <span className="muted">
                  <Time at={entry.from} /> – {entry.to === null ? 'now' : <Time at={entry.to} />}
                </span>
                {entry.own && <OwnEntry entry={entry} />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
