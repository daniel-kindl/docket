// The filter of a board and of its list (SPEC.md, R-034 and R-035). The address keeps it, the
// server applies it, and the owner can save it as a view.
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useId, useState, type JSX } from 'react';
import { queries, send } from './api.ts';
import {
  CATEGORY_NAMES,
  CLAIM_NAMES,
  DUE_WORDS,
  GROUP_NAMES,
  PRIORITY_NAMES,
  SORT_NAMES,
} from './format.ts';
import { Field, FormEnd } from './parts.tsx';

/** The other words are shown when the address has one. */
const DUE_CHOICES: string[] = ['overdue', 'today', 'this_week', 'next_week', 'none'];

/** The fields of the address. The first two take several values, with commas between them. */
const LISTS = ['priorities', 'categories'] as const;
type FilterField = (typeof LISTS)[number] | 'due' | 'claim' | 'group' | 'sort' | 'descending';

function Choices({
  title,
  options,
  isSeveral = false,
  value,
  onChange,
}: {
  title: string;
  options: Record<string, string>;
  isSeveral?: boolean;
  /** The names of the options, with commas between them. */
  value: string;
  onChange: (value: string) => void;
}): JSX.Element {
  const nameId = useId();
  const chosen = isSeveral ? value.split(',').filter((option) => option !== '') : [value];
  return (
    <fieldset>
      <legend>{title}</legend>
      <div className="options">
        {Object.entries(options).map(([option, label]) => (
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
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function SaveForm({
  address,
  project,
  isList,
  onBack,
  onSaved,
}: {
  address: string;
  project: string | undefined;
  isList: boolean;
  onBack: () => void;
  onSaved: (view: number) => void;
}): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (name: unknown) => {
      const { group, sort, descending, ...filter } = Object.fromEntries(
        new URLSearchParams(address),
      );
      const lists = LISTS.flatMap((field) => {
        const value = filter[field];
        return value === undefined ? [] : [[field, value.split(',')] as const];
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
    onSuccess: onSaved,
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        mutate(new FormData(event.currentTarget).get('name'));
      }}
    >
      <Field label="Name" name="name" maxLength={100} autoFocus />
      <FormEnd
        label="Create view"
        error={error}
        isPending={isPending}
        onCancel={onBack}
        cancelLabel="Back"
      />
    </form>
  );
}

export function FilterForm({
  address,
  project,
  isList,
  close,
  onShow,
  onSaved,
}: {
  /** The filter of now, as the address of the page has it. */
  address: string;
  project: string | undefined;
  isList: boolean;
  close: () => void;
  onShow: (address: string) => void;
  onSaved: (view: number) => void;
}): JSX.Element {
  const [draft, setDraft] = useState(address);
  const [isSaving, setIsSaving] = useState(false);
  /** The button to the name takes the focus again when the owner comes back from there. */
  const [isBack, setIsBack] = useState(false);
  const { data, error, isSuccess, isPlaceholderData, fetchStatus } = useQuery({
    ...queries.board(project, draft, 0),
    placeholderData: keepPreviousData,
  });
  const params = new URLSearchParams(draft);
  const choices = (field: FilterField): { value: string; onChange: (value: string) => void } => ({
    value: params.get(field) ?? '',
    onChange: (value) => {
      const next = new URLSearchParams(draft);
      if (field === 'sort' && value === '') {
        next.delete('descending');
      }
      if (value === '') {
        next.delete(field);
      } else {
        next.set(field, value);
      }
      setDraft(next.toString());
    },
  });
  if (isSaving) {
    return (
      <SaveForm
        address={draft}
        project={project}
        isList={isList}
        onBack={() => {
          setIsSaving(false);
          setIsBack(true);
        }}
        onSaved={onSaved}
      />
    );
  }
  // Until the server has answered, the number is of other choices or of an earlier time.
  const isKnown = isSuccess && !isPlaceholderData && fetchStatus === 'idle';
  const total = isKnown ? data.total : undefined;
  const due = params.get('due');
  const dueWords = Object.fromEntries(
    Object.entries(DUE_WORDS).filter(([word]) => DUE_CHOICES.includes(word) || word === due),
  );
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (isKnown) {
          onShow(draft);
        }
      }}
    >
      <Choices title="Priority" options={PRIORITY_NAMES} isSeveral {...choices('priorities')} />
      <Choices title="Status" options={CATEGORY_NAMES} isSeveral {...choices('categories')} />
      <Choices title="Due" options={{ '': 'Any', ...dueWords }} {...choices('due')} />
      <Choices title="Claim" options={{ '': 'Any', ...CLAIM_NAMES }} {...choices('claim')} />
      <Choices title="Group by" options={GROUP_NAMES} {...choices('group')} />
      <Choices title="Sort" options={{ '': 'Default', ...SORT_NAMES }} {...choices('sort')} />
      {params.has('sort') && (
        <Choices
          title="Direction"
          options={{ '': 'Ascending', true: 'Descending' }}
          {...choices('descending')}
        />
      )}
      {error !== null && (
        <p className="danger" role="alert">
          {error.message}
        </p>
      )}
      <div className="buttons filter-end">
        <button type="submit" className="button main" aria-disabled={!isKnown}>
          {total === undefined ? 'Show tasks' : `Show ${total} ${total === 1 ? 'task' : 'tasks'}`}
        </button>
        <button type="button" className="button" onClick={close}>
          Cancel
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
