import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react';
import type { ChecklistItem, CurrentText, Task } from '../shared/schemas.ts';
import { ApiError, send } from './api.ts';
import { Clash, type ClashText } from './clash.tsx';
import { FieldArea, Form, useForm } from './form.tsx';
import { Field, FormEnd, FormProblem, PriorityOptions, sendLabel } from './parts.tsx';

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

const lines = (items: { text: string }[]): string => items.map(({ text }) => text).join('\n');

/**
 * Keeps each item that is still there. One that both sides added is the same item, with its tick.
 * An item with a new text is a new item, so the ID of its old text is free.
 */
function withIds(items: ItemRow[], checklist: { id?: number; text: string }[]): ItemRow[] {
  const has = (item: Omit<ItemRow, 'row'>, other: { id?: number; text: string }): boolean =>
    item.id === other.id && item.text.trim() === other.text;
  const free = checklist.filter((other) => !items.some((item) => has(item, other)));
  return items.map(({ id, ...item }) => {
    if (id !== undefined && checklist.some((other) => has({ id, text: item.text }, other))) {
      return { id, ...item };
    }
    const same = free.findIndex(({ text }) => text === item.text.trim());
    const [found] = same === -1 ? [] : free.splice(same, 1);
    return found?.id === undefined ? item : { id: found.id, ...item };
  });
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
  name,
  title,
  add,
  onAdd,
  children,
}: {
  /** The field of the request that has the list. */
  name: string;
  title: string;
  add: string;
  onAdd: () => void;
  children: ReactNode;
}): JSX.Element {
  const { problems } = useForm();
  const problem = problems[name];
  const id = useId();
  return (
    <fieldset
      data-list={name}
      tabIndex={-1}
      aria-invalid={problem !== undefined}
      aria-describedby={problem === undefined ? undefined : id}
    >
      <legend>{title}</legend>
      {children}
      {problem !== undefined && (
        <p id={id} className="danger">
          {problem}
        </p>
      )}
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

/**
 * The name of each row of a list for its errors: the place that it had when the owner sent it. So
 * an error stays with its row when the rows get other places.
 */
function useSentNames(list: string, rows: { row: string }[]): (row: string) => string {
  const { isPending } = useForm();
  const now = rows.map(({ row }) => row);
  const [sent, setSent] = useState(now);
  if (isPending && now.join() !== sent.join()) {
    setSent(now);
  }
  return (row) => `${list}.${sent.includes(row) ? sent.indexOf(row) : row}`;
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

/** One value of the task, without the form of all. */
export function ValueForm({
  task,
  name,
  close,
}: {
  task: Task;
  name: 'priority' | 'due';
  close: () => void;
}): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (value: unknown) =>
      send('PATCH', `/api/tasks/${task.id}`, { changes: { [name]: value } }),
    onSuccess: close,
  });
  return (
    <Form
      error={error}
      isPending={isPending}
      onSend={(form) => {
        const value = new FormData(form).get(name);
        mutate(value === '' ? null : value);
      }}
    >
      {name === 'priority' ? (
        <Field label="Priority" name="priority">
          <select name="priority" defaultValue={task.priority}>
            <PriorityOptions />
          </select>
        </Field>
      ) : (
        <Field
          label="Due date"
          name="due"
          type="date"
          required={false}
          defaultValue={task.due ?? ''}
        />
      )}
      <FormEnd label="Save" error={error} isPending={isPending} onCancel={close} />
    </Form>
  );
}

/** The checklist of a task, as the owner changes it. */
function ItemRows({
  items,
  onChange,
}: {
  items: ItemRow[];
  onChange: (items: ItemRow[]) => void;
}): JSX.Element {
  const { forget } = useForm();
  const nameOf = useSentNames('checklist', items);
  const move = (from: number, to: number): void => {
    const [item] = items.slice(from, from + 1);
    if (item !== undefined) {
      onChange(items.toSpliced(from, 1).toSpliced(to, 0, item));
    }
  };
  return (
    <RowList
      name="checklist"
      title="Checklist"
      add="Add item"
      onAdd={() => {
        onChange([...items, { row: newRow(), text: '' }]);
      }}
    >
      {items.map((item, index) => (
        <div key={item.row} className="edit-row">
          <FieldArea name={`${nameOf(item.row)}.text`}>
            <input
              ref={focusNew(item.row)}
              name={`${nameOf(item.row)}.text`}
              aria-label={`Item ${index + 1}`}
              value={item.text}
              maxLength={300}
              required
              autoComplete="off"
              onChange={({ target }) => {
                onChange(items.with(index, { ...item, text: target.value }));
              }}
            />
          </FieldArea>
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
              forget(nameOf(item.row));
              onChange(items.toSpliced(index, 1));
            }}
          />
        </div>
      ))}
    </RowList>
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
  const { forget } = useForm();
  const nameOf = useSentNames('links', links);
  return (
    <RowList
      name="links"
      title="Links"
      add="Add link"
      onAdd={() => {
        onChange([...links, { row: newRow(), url: '', label: '' }]);
      }}
    >
      {links.map((link, index) => (
        <div key={link.row} className="edit-row">
          <FieldArea name={`${nameOf(link.row)}.url`}>
            <input
              ref={focusNew(link.row)}
              name={`${nameOf(link.row)}.url`}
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
          </FieldArea>
          <FieldArea name={`${nameOf(link.row)}.label`}>
            <input
              name={`${nameOf(link.row)}.label`}
              aria-label={`Name ${index + 1}`}
              value={link.label}
              placeholder="Name"
              maxLength={100}
              autoComplete="off"
              onChange={({ target }) => {
                onChange(links.with(index, { ...link, label: target.value }));
              }}
            />
          </FieldArea>
          <RowButton
            label={`Remove link ${index + 1}`}
            sign="×"
            onClick={(button) => {
              focusAdd(button);
              forget(nameOf(link.row));
              onChange(links.toSpliced(index, 1));
            }}
          />
        </div>
      ))}
    </RowList>
  );
}

/** `texts` has those that both sides changed. */
interface Refusal {
  message: string;
  texts: ClashText[];
}

interface Draft {
  base: { version: number; fields: Fields; items: ItemRow[]; links: LinkRow[] };
  fields: Fields;
  items: ItemRow[];
  links: LinkRow[];
  /** Why the last save was refused, until the next one. */
  refusal?: Refusal | undefined;
}

/** What the owner did not save. It is still there when they come back from another page. */
const drafts = new Map<string, Draft>();

export const hasDraft = (task: string): boolean => drafts.has(task);

/** The field that gets the focus. For the links and the checklist, a new row comes with it. */
export type EditStart = keyof Fields | 'links' | 'checklist';

/** Somebody else changed the task, and this is what it has now. */
const isConflict = (error: Error | null): error is ApiError & { current: CurrentText } =>
  error instanceof ApiError && error.current !== undefined && 'title' in error.current;

let rows = 0;
export const newRow = (): string => `new-${++rows}`;

function startDraft(task: Task, start: EditStart): Draft {
  const base = {
    version: task.version,
    fields: toFields(task),
    items: toItems(task.checklist),
    links: task.links.map((link, index): LinkRow => ({ ...link, row: `link-${index}` })),
  };
  return {
    base,
    fields: base.fields,
    items: start === 'checklist' ? [...base.items, { row: newRow(), text: '' }] : base.items,
    links: start === 'links' ? [...base.links, { row: newRow(), url: '', label: '' }] : base.links,
  };
}

/** The task as a form, in the place of its text. */
export function EditTask({
  task,
  start,
  onClose,
}: {
  task: Task;
  start: EditStart;
  onClose: () => void;
}): JSX.Element {
  const formRef = useRef<HTMLFormElement>(null);
  // The page can load the task again while the owner writes. The form stays as it is.
  const [first] = useState(() => drafts.get(task.id) ?? startDraft(task, start));
  const [base, setBase] = useState(first.base);
  const [fields, setFields] = useState(first.fields);
  const [items, setItems] = useState(first.items);
  const [links, setLinks] = useState(first.links);
  const [refusal, setRefusal] = useState(first.refusal);
  /** Whether nothing is left to save. */
  const isBase = (wanted: Fields, rowsNow: ItemRow[]): boolean =>
    isSame(wanted, base.fields) &&
    // An empty new row is no change, but an item that lost its text is.
    isSame(
      toChecklist(rowsNow.filter(({ id, text }) => id !== undefined || text !== '')),
      toChecklist(base.items),
    ) &&
    isSame(
      links.filter(({ url, label }) => url !== '' || label !== ''),
      base.links,
    );
  const isUnchanged = isBase(fields, items);
  useEffect(() => {
    if (isUnchanged) {
      drafts.delete(task.id);
    } else {
      drafts.set(task.id, { base, fields, items, links, refusal });
    }
  }, [task.id, isUnchanged, base, fields, items, links, refusal]);
  useEffect(() => {
    const field = formRef.current?.elements.namedItem(start);
    if (field instanceof HTMLElement) {
      field.focus();
    }
  }, [start]);
  const close = (): void => {
    drafts.delete(task.id);
    onClose();
  };

  const hasNewItems = !isSame(toChecklist(items), toChecklist(base.items));

  /** Takes over what the owner did not change, and shows the rest next to it. */
  const merge = (now: CurrentText, message: string): void => {
    const keepsTitle = fields.title !== base.fields.title;
    const keepsDescription = fields.description !== base.fields.description;
    const { title, description, checklist, version, changed_by } = now;
    const texts = [
      { name: 'title', before: base.fields.title, now: title, yours: fields.title },
      {
        name: 'description',
        before: base.fields.description,
        now: description,
        yours: fields.description,
      },
      {
        name: 'checklist',
        before: lines(base.items),
        now: lines(checklist),
        yours: lines(items),
      },
    ] as const;
    setRefusal({
      message,
      texts: texts.flatMap(({ yours, ...text }) =>
        [text.before, yours].includes(text.now) || yours === text.before
          ? []
          : [{ ...text, by: changed_by[text.name] }],
      ),
    });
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
    setItems(hasNewItems ? withIds(items, checklist) : toItems(checklist));
  };

  const { mutate, isPending, error } = useMutation({
    onMutate: () => drafts.get(task.id),
    mutationFn: async (changes: object) =>
      send('PATCH', `/api/tasks/${task.id}`, { version: base.version, changes }),
    // The owner can be back in a new form before the answer. What they write there stays.
    onSuccess: (_answer, _changes, sent) => {
      if (drafts.get(task.id) === sent) {
        drafts.delete(task.id);
      }
    },
    onError: (refused) => {
      if (isConflict(refused)) {
        merge(refused.current, refused.message);
      } else {
        // The form shows what is wrong. The owner decided already which text stays.
        setRefusal(undefined);
      }
    },
  });

  const save = (): void => {
    // The owner can take an item of now into theirs, by its text.
    const checklist = toChecklist(withIds(items, base.items));
    const changes = {
      ...Object.fromEntries(
        Object.entries(fields).filter(
          ([name, value]) => value !== base.fields[name as keyof Fields],
        ),
      ),
      ...(isSame(checklist, toChecklist(base.items)) ? {} : { checklist }),
      ...(isSame(links, base.links)
        ? {}
        : { links: links.map(({ url, label }) => ({ url, label })) }),
    };
    if (Object.keys(changes).length === 0) {
      close();
    } else {
      mutate(changes, { onSuccess: onClose });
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
  /** Takes the text of now. What else the owner changed waits in the form. */
  const keepNow = (name: string): void => {
    const wanted = {
      ...fields,
      ...(name === 'title' ? { title: base.fields.title } : {}),
      ...(name === 'description' ? { description: base.fields.description } : {}),
    };
    const rowsNow = name === 'checklist' ? base.items : items;
    const texts = refusal?.texts.filter((text) => text.name !== name) ?? [];
    if (texts.length === 0 && isBase(wanted, rowsNow)) {
      close();
      return;
    }
    setFields(wanted);
    setItems(rowsNow);
    setRefusal(texts.length === 0 || refusal === undefined ? undefined : { ...refusal, texts });
  };

  if (refusal !== undefined && refusal.texts.length > 0) {
    return (
      <div className="edit-task">
        <h1 className="title">Edit {task.id}</h1>
        <Clash
          key={base.version}
          texts={refusal.texts}
          yours={(name) =>
            name === 'title' ? (
              <FieldArea name="title">
                <input aria-label="Your title" maxLength={200} {...field('title')} />
              </FieldArea>
            ) : name === 'description' ? (
              <FieldArea name="description">
                <textarea
                  aria-label="Your description"
                  rows={8}
                  maxLength={10_000}
                  {...field('description')}
                />
              </FieldArea>
            ) : (
              <ItemRows items={items} onChange={setItems} />
            )
          }
          isPending={isPending}
          error={isConflict(error) ? null : error}
          onKeep={keepNow}
          onSave={save}
        />
      </div>
    );
  }

  return (
    <Form
      ref={formRef}
      className="edit-task"
      aria-label={`Edit ${task.id}`}
      error={isConflict(error) ? null : error}
      isPending={isPending}
      inert={isPending}
      onSend={save}
    >
      <h1 className="title">Edit {task.id}</h1>
      {refusal !== undefined && (
        <p className="danger" role="alert">
          {refusal.message}
        </p>
      )}
      <Field label="Title" maxLength={200} {...field('title')} />
      <Field label="Description" name="description">
        <textarea rows={8} maxLength={10_000} {...field('description')} />
      </Field>
      <ItemRows items={items} onChange={setItems} />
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
      <div className="actions">
        <FormProblem error={isConflict(error) ? null : error} />
        <button type="submit" className="button main" disabled={isPending}>
          {sendLabel('Save', isConflict(error) ? null : error)}
        </button>
        <button type="button" className="button" onClick={close}>
          Cancel
        </button>
      </div>
    </Form>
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
  const next = task.checklist.find(({ done }) => !done)?.id;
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
            <label className={done ? 'muted' : id === next ? 'strong' : undefined}>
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
  save,
  fields,
  close,
  children,
}: {
  save: (changes: Record<string, string>) => Promise<unknown>;
  fields: ChangeField[];
  close: () => void;
  /** What is below the form, and whether a save runs. */
  children?: (isPending: boolean) => ReactNode;
}): JSX.Element {
  // The page can load again while the owner writes. The form stays as it is.
  const [base] = useState(() => fields);
  const [values, setValues] = useState(() =>
    Object.fromEntries(fields.map(({ name, value }) => [name, value])),
  );
  const { mutate, isPending, error } = useMutation({
    mutationFn: save,
    onSuccess: close,
  });
  return (
    <>
      <Form
        error={error}
        isPending={isPending}
        onSend={() => {
          const changed = base.filter(({ name, value }) => values[name] !== value);
          if (changed.length === 0) {
            close();
          } else {
            mutate(Object.fromEntries(changed.map(({ name }) => [name, values[name] ?? ''])));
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
      </Form>
      {children?.(isPending)}
    </>
  );
}
