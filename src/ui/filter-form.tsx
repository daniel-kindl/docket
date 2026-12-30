// The filter of a board and of its list (SPEC.md, R-034 and R-035). The address keeps it, the
// server applies it, and the owner can save it as a view.
import { useMutation } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type JSX } from 'react';
import { Link } from 'wouter';
import { send } from './api.ts';
import {
  CLAIM_NAMES,
  DUE_WORDS,
  GROUP_NAMES,
  PRIORITY_NAMES,
  SORT_NAMES,
  STATUS_NAMES,
} from './format.ts';
import { Form } from './form.tsx';
import { DialogButton, Field, FormEnd, showProblem } from './parts.tsx';

// What the filter offers. Another value is there when the address has it.
const STATUSES = ['waiting', 'ready', 'active', 'review', 'backlog', 'completed', 'cancelled'];
const DUE_CHOICES = ['', 'overdue', 'today', 'this_week', 'next_week', 'none'];
const GROUP_CHOICES = ['', 'priority', 'project', 'milestone', 'label'];
const SORT_CHOICES = ['', 'priority', 'due', 'created', 'since', 'title'];

const DUE_NAMES = { '': 'Any', ...DUE_WORDS };
const SORTS = { '': 'Default', ...SORT_NAMES };

/** The fields of the address. The first two take several values, with commas between them. */
const LISTS = ['priorities', 'categories'] as const;
type FilterField = (typeof LISTS)[number] | 'due' | 'claim' | 'group' | 'sort' | 'descending';

/** The values of a list. An address that the owner wrote can have one twice. */
const splitOf = (value: string): string[] => [
  ...new Set(value.split(',').filter((entry) => entry !== '')),
];

/** The address with another value of a field, or without it. */
function withField(address: string, field: FilterField, value: string): string {
  const next = new URLSearchParams(address);
  if (field === 'sort' && value === '') {
    next.delete('descending');
  }
  if (value === '') {
    next.delete(field);
  } else {
    next.set(field, value);
  }
  return next.toString();
}

interface Part {
  field: FilterField;
  name: string;
  /** The address without this part. */
  without: string;
}

/** Each value that the address filters by. */
export function partsOf(address: string): Part[] {
  const params = new URLSearchParams(address);
  const names: [FilterField, Record<string, string>][] = [
    ['priorities', PRIORITY_NAMES],
    ['categories', STATUS_NAMES],
    ['due', DUE_WORDS],
    ['claim', CLAIM_NAMES],
  ];
  return names.flatMap(([field, words]) => {
    const values = splitOf(params.get(field) ?? '');
    return values.map((value) => ({
      field,
      name: nameIn(words, value),
      without: withField(address, field, values.filter((other) => other !== value).join(',')),
    }));
  });
}

/** An address that the owner typed can name what does not exist. */
const nameIn = (names: Record<string, string>, word: string): string =>
  Object.hasOwn(names, word) ? (names[word] ?? word) : word;

/** What the address does besides the filter: the columns and the order. */
function orderPartsOf(address: string): Part[] {
  const params = new URLSearchParams(address);
  const group = params.get('group');
  const sort = params.get('sort');
  const groupName = nameIn(GROUP_NAMES, group ?? '');
  const sortName = nameIn(SORTS, sort ?? '');
  return [
    ...(group === null
      ? []
      : [
          {
            field: 'group' as const,
            name: `By ${groupName.toLowerCase()}`,
            without: withField(address, 'group', ''),
          },
        ]),
    ...(sort === null
      ? []
      : [
          {
            field: 'sort' as const,
            name: `${sortName} ${params.has('descending') ? 'down' : 'up'}`,
            without: withField(address, 'sort', ''),
          },
        ]),
  ];
}

function Choices({
  title,
  options,
  offered,
  isSeveral = false,
  value,
  onChange,
}: {
  title: string;
  options: Record<string, string>;
  offered?: string[];
  isSeveral?: boolean;
  /** The names of the options, with commas between them. */
  value: string;
  onChange: (value: string) => void;
}): JSX.Element {
  const nameId = useId();
  const chosen = isSeveral ? splitOf(value) : [value];
  return (
    <fieldset>
      <legend>{title}</legend>
      <div className="options">
        {[...new Set([...(offered ?? Object.keys(options)), ...chosen])].map((option) => (
          <label key={option}>
            <input
              type={isSeveral ? 'checkbox' : 'radio'}
              name={nameId}
              checked={chosen.includes(option)}
              onChange={({ target }) => {
                if (isSeveral) {
                  const others = chosen.filter((other) => other !== option);
                  onChange((target.checked ? [...others, option] : others).join(','));
                } else {
                  onChange(option);
                }
              }}
            />
            <span>{nameIn(options, option)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Which tasks a board shows, and how. */
interface Place {
  /** The filter, as the address of the page has it. */
  address: string;
  project: string | undefined;
  isList: boolean;
}

function SaveForm({
  address,
  project,
  isList,
  cancelLabel,
  onCancel,
  onSaved,
}: Place & {
  cancelLabel?: string;
  onCancel: () => void;
  onSaved: (view: number) => void;
}): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (name: unknown) => {
      const { group, sort, descending, ...filter } = Object.fromEntries(
        new URLSearchParams(address),
      );
      const lists = LISTS.flatMap((field) => {
        const value = filter[field];
        return value === undefined ? [] : [[field, splitOf(value)] as const];
      });
      const answer = await send('POST', '/api/views', {
        name,
        scope: project === undefined ? 'all' : { projects: [project] },
        layout: isList ? 'list' : 'board',
        group: group ?? null,
        sort: sort === undefined ? null : { by: sort, descending: descending === 'true' },
        filter: { ...filter, ...Object.fromEntries(lists) },
      });
      return (answer as { view: number }).view;
    },
  });
  return (
    <Form
      error={error}
      isPending={isPending}
      onSend={(form) => {
        // This does not run when the owner closed this form, so another page stays.
        mutate(new FormData(form).get('name'), { onSuccess: onSaved });
      }}
    >
      <Field label="Name" name="name" maxLength={100} autoFocus />
      <FormEnd
        label="Create view"
        error={error}
        isPending={isPending}
        onCancel={onCancel}
        {...(cancelLabel === undefined ? {} : { cancelLabel })}
      />
    </Form>
  );
}

/** The filter in a panel. The page behind it follows each choice at once. */
export function FilterForm({
  total,
  error,
  close,
  onShow,
  onSaved,
  ...place
}: Place & {
  /** How many tasks the filter has, once the server has said it. */
  total: number | undefined;
  error: Error | null;
  close: () => void;
  onShow: (address: string, isReplaced: boolean) => void;
  onSaved: (view: number) => void;
}): JSX.Element {
  const { address, project } = place;
  /** All choices of one opening are one step of the history. */
  const [hasChanged, setHasChanged] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  /** The button to the name takes the focus again when the owner comes back from there. */
  const [isBack, setIsBack] = useState(false);
  const params = new URLSearchParams(address);
  const show = (next: string): void => {
    onShow(next, hasChanged);
    setHasChanged(true);
  };
  const choices = (field: FilterField): { value: string; onChange: (value: string) => void } => ({
    value: params.get(field) ?? '',
    onChange: (value) => {
      show(withField(address, field, value));
    },
  });
  if (isSaving) {
    return (
      <SaveForm
        {...place}
        cancelLabel="Back"
        onCancel={() => {
          setIsSaving(false);
          setIsBack(true);
        }}
        onSaved={onSaved}
      />
    );
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <Choices title="Priority" options={PRIORITY_NAMES} isSeveral {...choices('priorities')} />
      <Choices
        title="Status"
        options={STATUS_NAMES}
        offered={STATUSES}
        isSeveral
        {...choices('categories')}
      />
      <Choices title="Due" options={DUE_NAMES} offered={DUE_CHOICES} {...choices('due')} />
      <Choices title="Claim" options={{ '': 'Any', ...CLAIM_NAMES }} {...choices('claim')} />
      <Choices
        title="Group by"
        options={GROUP_NAMES}
        offered={GROUP_CHOICES.filter((group) => group !== 'project' || project === undefined)}
        {...choices('group')}
      />
      <Choices title="Sort by" options={SORTS} offered={SORT_CHOICES} {...choices('sort')} />
      <label className="check">
        <input
          type="checkbox"
          disabled={!params.has('sort')}
          checked={params.has('descending')}
          onChange={({ target }) => {
            show(withField(address, 'descending', target.checked ? 'true' : ''));
          }}
        />
        Reverse the order
      </label>
      {error !== null && (
        <p ref={showProblem} className="danger" role="alert">
          {error.message}
        </p>
      )}
      <div className="buttons filter-end">
        <button type="submit" className="button main">
          {total === undefined ? 'Show tasks' : `Show ${total} ${total === 1 ? 'task' : 'tasks'}`}
        </button>
        <button
          type="button"
          className="button"
          onClick={() => {
            show('');
          }}
        >
          Clear
        </button>
        <button
          type="button"
          className="button bare"
          autoFocus={isBack}
          onClick={() => {
            setIsSaving(true);
          }}
        >
          Save as view
        </button>
      </div>
    </form>
  );
}

/** Each part of the filter below the headline. A click takes it away. */
export function FilterChips({
  clear,
  onShow,
  onSaved,
  ...place
}: Place & {
  /** The page without a filter. */
  clear: string;
  onShow: (address: string) => void;
  onSaved: (view: number) => void;
}): JSX.Element | null {
  const { address } = place;
  const groupRef = useRef<HTMLDivElement>(null);
  /** The place of the part that the owner took away. It had the focus. */
  const removedRef = useRef<number>(undefined);
  useEffect(() => {
    const removed = removedRef.current;
    if (removed === undefined) {
      return;
    }
    removedRef.current = undefined;
    const chips = groupRef.current?.querySelectorAll<HTMLElement>('.chip') ?? [];
    const next = chips[Math.min(removed, chips.length - 1)];
    (next ?? document.querySelector<HTMLElement>('main .filter-button'))?.focus();
  }, [address]);
  const parts = [...partsOf(address), ...orderPartsOf(address)];
  if (parts.length === 0) {
    return null;
  }
  return (
    <div className="chips" role="group" aria-label="Filter" ref={groupRef}>
      {parts.map(({ field, name, without }, index) => (
        <button
          key={`${field} ${name}`}
          type="button"
          className="chip"
          aria-label={`Remove ${name}`}
          onClick={() => {
            removedRef.current = index;
            onShow(without);
          }}
        >
          {name}
          <span aria-hidden="true">×</span>
        </button>
      ))}
      <Link
        href={clear}
        className="button bare"
        onClick={() => {
          removedRef.current = 0;
        }}
      >
        Clear
      </Link>
      <DialogButton label="Save as view" title="Save as view" className="button bare">
        {(close) => <SaveForm {...place} onCancel={close} onSaved={onSaved} />}
      </DialogButton>
    </div>
  );
}
