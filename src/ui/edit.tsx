import { useMutation } from '@tanstack/react-query';
import { useRef, useState, type JSX, type ReactNode } from 'react';
import type { ChecklistItem, CurrentText, Task } from '../shared/schemas.ts';
import { ApiError, send } from './api.ts';
import { DialogButton, Field, FormEnd, PriorityOptions } from './parts.tsx';

// Each value as the owner sees it in the form.
interface Fields {
  title: string;
  description: string;
  priority: string;
  due: string;
  milestone: string;
  labels: string;
  blocked_by: string;
  pull_requests: string;
}

interface ItemRow {
  row: string;
  /** Of an item that the task has. */
  id?: number;
  text: string;
}

export interface LinkRow {
  row: string;
  url: string;
  label: string;
}

function toFields(task: Task): Fields {
  return {
    title: task.title,
    description: task.description,
    priority: task.priority,
    due: task.due ?? '',
    milestone: String(task.milestone?.milestone ?? ''),
    labels: task.labels.join(', '),
    blocked_by: task.blocked_by.map(({ id }) => id).join(', '),
    pull_requests: task.pull_requests
      .filter(({ linked }) => linked)
      .map(({ url }) => url)
      .join(', '),
  };
}

function toItems(checklist: ChecklistItem[]): ItemRow[] {
  return checklist.map(({ id, text }) => ({ id, text, row: `item-${id}` }));
}

/** An item that the task has keeps its tick on the server. A new one is open. */
function toChecklist(items: ItemRow[]): object[] {
  return items.map(({ id, text }) => (id === undefined ? { text } : { id, text }));
}

function isSame(one: unknown, other: unknown): boolean {
  return JSON.stringify(one) === JSON.stringify(other);
}

function RowButton({
  label,
  sign,
  isOff = false,
  onClick,
}: {
  label: string;
  sign: string;
  isOff?: boolean;
  onClick: (button: HTMLButtonElement) => void;
}): JSX.Element {
  // A disabled button would lose the focus when a row arrives at the end of the list.
  return (
    <button
      type="button"
      className="button small"
      aria-label={label}
      aria-disabled={isOff}
      onClick={({ currentTarget }) => {
        if (!isOff) {
          onClick(currentTarget);
        }
      }}
    >
      {sign}
    </button>
  );
}

function RowList({
  title,
  add,
  onAdd,
  children,
}: {
  title: string;
  add: string;
  onAdd: () => void;
  children: ReactNode;
}): JSX.Element {
  return (
    <fieldset>
      <legend>{title}</legend>
      {children}
      <button type="button" className="button add" onClick={onAdd}>
        {add}
      </button>
    </fieldset>
  );
}

/** Keeps the focus in the list when a row goes away with its button. */
function focusAdd(button: HTMLButtonElement): void {
  button.closest('fieldset')?.querySelector<HTMLButtonElement>('.add')?.focus();
}

/** Puts the cursor into a row that the owner adds. */
function focusNew(row: string): (input: HTMLInputElement | null) => void {
  return (input) => {
    if (row.startsWith('new-') && input?.dataset['seen'] === undefined) {
      input?.setAttribute('data-seen', '');
      input?.focus();
    }
  };
}

/** The current text of what the owner changed too. */
function Current({ text }: { text: Partial<CurrentText> }): JSX.Element {
  return (
    <dl className="values">
      {text.title !== undefined && (
        <>
          <dt>Current title</dt>
          <dd>{text.title}</dd>
        </>
      )}
      {text.description !== undefined && (
        <>
          <dt>Current description</dt>
          <dd>{text.description}</dd>
        </>
      )}
      {text.checklist !== undefined && (
        <>
          <dt>Current checklist</dt>
          <dd>{text.checklist.map((item) => item.text).join('\n')}</dd>
        </>
      )}
    </dl>
  );
}

/** The links of a task or of an item, as the owner changes them. */
export function LinkRows({
  links,
  onChange,
  newRow,
}: {
  links: LinkRow[];
  onChange: (links: LinkRow[]) => void;
  /** A key for a row that the owner adds. */
  newRow: () => string;
}): JSX.Element {
  return (
    <RowList
      title="Links"
      add="Add link"
      onAdd={() => {
        onChange([...links, { row: newRow(), url: '', label: '' }]);
      }}
    >
      {links.map((link, index) => (
        <div key={link.row} className="edit-row">
          <input
            ref={focusNew(link.row)}
            aria-label={`Address ${index + 1}`}
            type="url"
            value={link.url}
            placeholder="https://"
            maxLength={2_000}
            required
            autoComplete="off"
            onChange={({ target }) => {
              onChange(links.with(index, { ...link, url: target.value }));
            }}
          />
          <input
            aria-label={`Name ${index + 1}`}
            value={link.label}
            placeholder="Name"
            maxLength={100}
            autoComplete="off"
            onChange={({ target }) => {
              onChange(links.with(index, { ...link, label: target.value }));
            }}
          />
          <RowButton
            label={`Remove link ${index + 1}`}
            sign="×"
            onClick={(button) => {
              focusAdd(button);
              onChange(links.toSpliced(index, 1));
            }}
          />
        </div>
      ))}
    </RowList>
  );
}

function EditForm({ task, close }: { task: Task; close: () => void }): JSX.Element {
  // The page can load the task again while the owner writes. The form stays as it is.
  const [base, setBase] = useState(() => ({
    version: task.version,
    fields: toFields(task),
    items: toItems(task.checklist),
    links: task.links.map((link, index): LinkRow => ({ ...link, row: `link-${index}` })),
  }));
  const [fields, setFields] = useState(base.fields);
  const [items, setItems] = useState(base.items);
  const [links, setLinks] = useState(base.links);
  const [current, setCurrent] = useState<Partial<CurrentText>>({});
  const rowRef = useRef(0);
  const newRow = (): string => `new-${++rowRef.current}`;

  const hasNewItems = !isSame(toChecklist(items), toChecklist(base.items));

  /** Takes over what the owner did not change, and shows the rest next to it. */
  const merge = (now: CurrentText): void => {
    const keepsTitle = fields.title !== base.fields.title;
    const keepsDescription = fields.description !== base.fields.description;
    setCurrent({
      ...(keepsTitle ? { title: now.title } : {}),
      ...(keepsDescription ? { description: now.description } : {}),
      ...(hasNewItems ? { checklist: now.checklist } : {}),
    });
    const { title, description, checklist, version } = now;
    setBase({
      ...base,
      version,
      fields: { ...base.fields, title, description },
      items: toItems(checklist),
    });
    setFields({
      ...fields,
      title: keepsTitle ? fields.title : title,
      description: keepsDescription ? fields.description : description,
    });
    setItems(
      hasNewItems
        ? items.map(({ id, ...item }) =>
            checklist.some((other) => other.id === id) && id !== undefined ? { id, ...item } : item,
          )
        : toItems(checklist),
    );
  };

  const { mutate, isPending, error } = useMutation({
    mutationFn: async (changes: object) =>
      send('PATCH', `/api/tasks/${task.id}`, { version: base.version, changes }),
    onSuccess: close,
    onError: (refused) => {
      if (
        refused instanceof ApiError &&
        refused.current !== undefined &&
        'title' in refused.current
      ) {
        merge(refused.current);
      }
    },
  });

  const save = (): void => {
    const changes = {
      ...Object.fromEntries(
        Object.entries(fields).filter(
          ([name, value]) => value !== base.fields[name as keyof Fields],
        ),
      ),
      ...(hasNewItems ? { checklist: toChecklist(items) } : {}),
      ...(isSame(links, base.links)
        ? {}
        : { links: links.map(({ url, label }) => ({ url, label })) }),
    };
    if (Object.keys(changes).length === 0) {
      close();
    } else {
      mutate(changes);
    }
  };

  const field = (
    name: keyof Fields,
  ): {
    name: string;
    value: string;
    onChange: (event: { target: { value: string } }) => void;
  } => ({
    name,
    value: fields[name],
    onChange: ({ target }) => {
      setFields({ ...fields, [name]: target.value });
    },
  });
  const move = (from: number, to: number): void => {
    const [item] = items.slice(from, from + 1);
    if (item !== undefined) {
      setItems(items.toSpliced(from, 1).toSpliced(to, 0, item));
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Field label="Title" maxLength={200} {...field('title')} />
      <Field label="Description" name="description">
        <textarea rows={8} maxLength={10_000} {...field('description')} />
      </Field>
      <RowList
        title="Checklist"
        add="Add item"
        onAdd={() => {
          setItems([...items, { row: newRow(), text: '' }]);
        }}
      >
        {items.map((item, index) => (
          <div key={item.row} className="edit-row">
            <input
              ref={focusNew(item.row)}
              aria-label={`Item ${index + 1}`}
              value={item.text}
              maxLength={300}
              required
              autoComplete="off"
              onChange={({ target }) => {
                setItems(items.with(index, { ...item, text: target.value }));
              }}
            />
            <RowButton
              label={`Move item ${index + 1} up`}
              sign="↑"
              isOff={index === 0}
              onClick={() => {
                move(index, index - 1);
              }}
            />
            <RowButton
              label={`Move item ${index + 1} down`}
              sign="↓"
              isOff={index === items.length - 1}
              onClick={() => {
                move(index, index + 1);
              }}
            />
            <RowButton
              label={`Remove item ${index + 1}`}
              sign="×"
              onClick={(button) => {
                focusAdd(button);
                setItems(items.toSpliced(index, 1));
              }}
            />
          </div>
        ))}
      </RowList>
      <div className="pair">
        <Field label="Priority" name="priority">
          <select {...field('priority')}>
            <PriorityOptions />
          </select>
        </Field>
        <Field label="Due date" type="date" required={false} {...field('due')} />
      </div>
      {task.milestone_choices.length > 0 && (
        <Field label="Milestone" name="milestone">
          <select {...field('milestone')}>
            <option value="">None</option>
            {task.milestone_choices.map(({ milestone, name }) => (
              <option key={milestone} value={milestone}>
                {name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Labels" required={false} placeholder="map, night" {...field('labels')} />
      <Field
        label="Blocked by"
        required={false}
        placeholder={`${task.project.key}-1, ${task.project.key}-2`}
        {...field('blocked_by')}
      />
      <Field
        label="Pull requests"
        required={false}
        placeholder="https://github.com/owner/repository/pull/12"
        {...field('pull_requests')}
      />
      <LinkRows links={links} onChange={setLinks} newRow={newRow} />
      <FormEnd label="Save" error={error} isPending={isPending} onCancel={close}>
        <Current text={current} />
      </FormEnd>
    </form>
  );
}

export function EditTask({ task }: { task: Task }): JSX.Element {
  return (
    <DialogButton label="Edit" title={`Edit ${task.id}`}>
      {(close) => <EditForm task={task} close={close} />}
    </DialogButton>
  );
}

export function Checklist({ task }: { task: Task }): JSX.Element {
  const { mutate, isPending, variables, error } = useMutation({
    mutationFn: async (ticked: number) =>
      send('PATCH', `/api/tasks/${task.id}`, {
        version: task.version,
        changes: {
          checklist: task.checklist.map(({ id, text, done }) => ({
            id,
            text,
            done: id === ticked ? !done : done,
          })),
        },
      }),
  });
  return (
    <section>
      <h2>
        Checklist{' '}
        <span className="muted">
          {task.checked.done} of {task.checked.total}
        </span>
      </h2>
      <ul className="checklist">
        {task.checklist.map(({ id, text, done }) => (
          <li key={id}>
            <label>
              <input
                type="checkbox"
                checked={isPending && variables === id ? !done : done}
                onChange={() => {
                  if (!isPending) {
                    mutate(id);
                  }
                }}
              />
              {text}
            </label>
          </li>
        ))}
      </ul>
      {error !== null && (
        <p className="danger" role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}

/** One field of a short form. */
export interface ChangeField {
  name: string;
  label: string;
  value: string;
  type?: 'number';
  min?: number;
  maxLength?: number;
  placeholder?: string;
  required?: boolean;
  isLong?: boolean;
}

/**
 * Sends only the fields that the owner changed, so that a change of an agent to another field
 * stays.
 */
export function ChangeForm({
  path,
  fields,
  close,
}: {
  path: string;
  fields: ChangeField[];
  close: () => void;
}): JSX.Element {
  // The page can load again while the owner writes. The form stays as it is.
  const [base] = useState(() => fields);
  const [values, setValues] = useState(() =>
    Object.fromEntries(fields.map(({ name, value }) => [name, value])),
  );
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (changes: object) => send('PATCH', path, changes),
    onSuccess: close,
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const changed = base.filter(({ name, value }) => values[name] !== value);
        if (changed.length === 0) {
          close();
        } else {
          mutate(Object.fromEntries(changed.map(({ name }) => [name, values[name]])));
        }
      }}
    >
      {base.map(({ name, label, value: _, isLong = false, ...input }) => {
        const shown = {
          name,
          value: values[name] ?? '',
          onChange: ({ target }: { target: { value: string } }): void => {
            setValues({ ...values, [name]: target.value });
          },
        };
        return isLong ? (
          <Field key={name} label={label} name={name}>
            <textarea rows={8} maxLength={input.maxLength} {...shown} />
          </Field>
        ) : (
          <Field key={name} label={label} {...input} {...shown} />
        );
      })}
      <FormEnd label="Save" error={error} isPending={isPending} onCancel={close} />
    </form>
  );
}
