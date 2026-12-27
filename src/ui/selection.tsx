// What the owner does with the selected tasks. The server says where they can move, and changes
// all of them or none.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState, type JSX } from 'react';
import type { ChangedTasks, TaskChoices } from '../shared/schemas.ts';
import { queries, send } from './api.ts';
import { PRIORITY_NAMES } from './format.ts';
import { DialogButton, Field, FormEnd, Pending } from './parts.tsx';

interface Changing {
  tasks: string[];
  /** A change starts, or it is done and so many tasks got another value. */
  onChange: (changed: number | null) => void;
  close: () => void;
}

function useChange({ tasks, onChange, close }: Changing): {
  mutate: (changes: object) => void;
  isPending: boolean;
  error: Error | null;
} {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (changes: object) =>
      (await send('POST', '/api/tasks/changes', { tasks, changes })) as ChangedTasks,
    onMutate: () => {
      onChange(null);
    },
    onSuccess: ({ changed }) => {
      onChange(changed.length);
      close();
    },
  });
  return { mutate, isPending, error };
}

function Problem({ error }: { error: Error | null }): JSX.Element | null {
  return error === null ? null : (
    <p className="danger" role="alert">
      {error.message}
    </p>
  );
}

type Target = TaskChoices['columns'][number];

/** The targets, as the move dialog of the board shows them. */
function StatusForm(props: Changing): JSX.Element {
  const { data, error: unknown } = useQuery(queries.choices(props.tasks));
  const [chosen, setChosen] = useState<Target>();
  const { mutate, isPending, error } = useChange(props);
  if (data === undefined) {
    return (
      <>
        <Pending error={unknown} />
        <button type="button" className="button" onClick={props.close}>
          Back
        </button>
      </>
    );
  }
  return chosen === undefined ? (
    <div className="choices">
      {data.columns.map((target) => (
        <button
          key={target.column}
          type="button"
          className="button"
          disabled={isPending}
          onClick={() => {
            if (target.comment) {
              setChosen(target);
            } else {
              mutate({ column: target.column });
            }
          }}
        >
          {target.name}
        </button>
      ))}
      <Problem error={error} />
      <button type="button" className="button" onClick={props.close}>
        Back
      </button>
    </div>
  ) : (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const comment = new FormData(event.currentTarget).get('comment');
        mutate({ column: chosen.column, comment });
      }}
    >
      <Field label="Comment" name="comment">
        <textarea name="comment" rows={4} maxLength={1_200} required autoFocus />
      </Field>
      <FormEnd label="Move tasks" error={error} isPending={isPending} onCancel={props.close} />
    </form>
  );
}

function PriorityForm(props: Changing): JSX.Element {
  const { mutate, isPending, error } = useChange(props);
  return (
    <div className="choices">
      {Object.entries(PRIORITY_NAMES).map(([priority, name]) => (
        <button
          key={priority}
          type="button"
          className="button"
          disabled={isPending}
          onClick={() => {
            mutate({ priority });
          }}
        >
          {name}
        </button>
      ))}
      <Problem error={error} />
      <button type="button" className="button" onClick={props.close}>
        Back
      </button>
    </div>
  );
}

function MilestoneForm(props: Changing): JSX.Element {
  const { data, error: unknown } = useQuery(queries.choices(props.tasks));
  const { mutate, isPending, error } = useChange(props);
  return (
    <div className="choices">
      {data === undefined ? (
        <Pending error={unknown} />
      ) : (
        data.milestones.map(({ milestone, name }) => (
          <button
            key={milestone}
            type="button"
            className="button"
            disabled={isPending}
            onClick={() => {
              mutate({ milestone });
            }}
          >
            {name}
          </button>
        ))
      )}
      <Problem error={error} />
      <button type="button" className="button" onClick={props.close}>
        Back
      </button>
    </div>
  );
}

function DueForm(props: Changing): JSX.Element {
  const { mutate, isPending, error } = useChange(props);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        mutate({ due: new FormData(event.currentTarget).get('due') });
      }}
    >
      <Field label="Due date" name="due" type="date" />
      <Problem error={error} />
      <div className="buttons">
        <button type="submit" className="button main" disabled={isPending}>
          Set date
        </button>
        <button
          type="button"
          className="button"
          disabled={isPending}
          onClick={() => {
            mutate({ due: null });
          }}
        >
          No date
        </button>
        <button type="button" className="button" onClick={props.close}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** A dialog keeps the tasks it opened with, so a live update takes no text from the owner. */
function KeptForm({
  form: Form,
  ...props
}: Changing & { form: (props: Changing) => JSX.Element }): JSX.Element {
  const [tasks] = useState(props.tasks);
  return <Form {...props} tasks={tasks} />;
}

const FORMS = {
  Status: StatusForm,
  Priority: PriorityForm,
  Due: DueForm,
  Milestone: MilestoneForm,
};

/** The bar of the selection, in the head of a list or below it. */
function SelectionBar({
  className,
  tasks,
  onChange,
  onClear,
}: {
  className: string;
  tasks: string[];
  onChange: (changed: number | null) => void;
  onClear: () => void;
}): JSX.Element {
  return (
    <div className={className} role="group" aria-label="Selection">
      <span className="strong chosen">{tasks.length} selected</span>
      {Object.entries(FORMS).map(([name, form]) => (
        <DialogButton key={name} label={name} title={name}>
          {(close) => <KeptForm form={form} tasks={tasks} onChange={onChange} close={close} />}
        </DialogButton>
      ))}
      <button type="button" className="button" onClick={onClear}>
        Clear
      </button>
    </div>
  );
}

export interface Picking {
  selected: Set<string>;
  pick: (id: string, isChecked: boolean, isRange: boolean) => void;
}

/** The checkbox of a task. */
export function Pick({ id, selected, pick }: Picking & { id: string }): JSX.Element {
  return (
    <label className="pick">
      <input
        type="checkbox"
        aria-label={`Select ${id}`}
        checked={selected.has(id)}
        onChange={({ target, nativeEvent }) => {
          // A change of a checkbox comes from a click, which also the keyboard makes.
          pick(id, target.checked, (nativeEvent as globalThis.MouseEvent).shiftKey);
        }}
      />
    </label>
  );
}

/** Which of the listed tasks are selected, and the bar that changes them. */
export function useSelection(
  ids: string[],
  { className, onEmpty }: { className: string; onEmpty: (last: string) => void },
): {
  chosen: string[];
  setSelected: (ids: string[]) => void;
  announced: string;
  picking: Picking;
  bar: JSX.Element | false;
} {
  const [selected, setSelected] = useState(() => new Set<string>());
  const [announced, setAnnounced] = useState('');
  /** Where a range starts. */
  const anchorRef = useRef('');
  const hadRef = useRef(false);
  const chosen = ids.filter((id) => selected.has(id));
  // A task that left the list leaves the selection, and does not come back to it.
  if (chosen.length !== selected.size) {
    setSelected(new Set(chosen));
  }
  const giveFocus = useEffectEvent(() => {
    onEmpty(anchorRef.current);
  });
  // The bar can leave with the control that has the focus.
  useEffect(() => {
    if (hadRef.current && chosen.length === 0 && document.activeElement === document.body) {
      giveFocus();
    }
    hadRef.current = chosen.length > 0;
  }, [chosen.length]);

  const pick = (id: string, isChecked: boolean, isRange: boolean): void => {
    const from = isRange ? ids.indexOf(anchorRef.current) : -1;
    const to = ids.indexOf(id);
    const range = from === -1 ? [id] : ids.slice(Math.min(from, to), Math.max(from, to) + 1);
    const next = new Set(selected);
    for (const other of range) {
      if (isChecked) {
        next.add(other);
      } else {
        next.delete(other);
      }
    }
    anchorRef.current = id;
    setSelected(next);
  };
  return {
    chosen,
    setSelected: (next) => {
      setSelected(new Set(next));
    },
    announced,
    picking: { selected, pick },
    bar: chosen.length > 0 && (
      <SelectionBar
        className={className}
        tasks={chosen}
        onChange={(changed) => {
          const count = changed === 1 ? '1 task' : `${changed ?? 0} tasks`;
          setAnnounced(changed === null ? '' : `${count} changed`);
        }}
        onClear={() => {
          setSelected(new Set());
        }}
      />
    ),
  };
}
