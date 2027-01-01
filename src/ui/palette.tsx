// The field over the page that finds a page, a project or a task (SPEC.md, R-080).
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import { useLocation } from 'wouter';
import type { FindPage, Home, Task } from '../shared/schemas.ts';
import { client, queries } from './api.ts';

/** How many tasks the field shows. The page Search has the rest. */
const TASKS = 8;

/** A search starts after this pause in the typing. */
const PAUSE = 150;

const PAGES = [
  ['Plan', '/'],
  ['Inbox', '/inbox'],
  ['At work', '/work'],
  ['Board', '/board'],
  ['Roadmap', '/plan'],
  ['Calendar', '/plan/calendar'],
  ['Dump', '/dump'],
  ['Time', '/time'],
  ['Projects', '/projects'],
  ['Search', '/search'],
  ['Settings', '/settings'],
  ['Connections', '/settings/connections'],
  ['About', '/about'],
  ['More', '/more'],
] as const;

/** Settings has it only when something is in it. */
const ARCHIVE = ['Archive', '/settings/archive'] as const;

const NEW_TASK = 'New task';

interface Entry {
  name: string;
  /** What it is, or what it belongs to. */
  detail?: string;
  /** The keys that do the same. */
  keys?: string;
  /** Where it leads. Without an address, it opens the form for a task. */
  href?: string;
}

interface Group {
  name: string;
  entries: Entry[];
}

/** Before the owner writes: what they can do, and the tasks that need them or are at work. */
function atFirst(home: Home | undefined, current: Task | undefined): Group[] {
  const newTask = { name: NEW_TASK, keys: 'Alt N' };
  const tasks =
    home === undefined
      ? []
      : [
          ...[...home.questions, ...home.done].map((task) => ({ task, place: 'waiting' })),
          ...home.working.map((task) => ({ task, place: 'tasks' })),
        ]
          .filter(({ task }) => task.id !== current?.id)
          .map(({ task, place }) => ({
            name: task.title,
            detail: task.project.name,
            href: `/${place}/${task.id}`,
          }));
  return [
    current === undefined
      ? { name: 'Create', entries: [newTask] }
      : {
          name: current.id,
          entries: [{ name: 'Open task', href: `/tasks/${current.id}` }, newTask],
        },
    { name: 'Go to', entries: tasks.slice(0, TASKS) },
  ];
}

export function Palette({
  home,
  current,
  close,
  onNewTask,
}: {
  home: Home | undefined;
  /** The entry that the Inbox shows. */
  current: Task | undefined;
  close: () => void;
  onNewTask: () => void;
}): JSX.Element {
  const [, navigate] = useLocation();
  const { data: projects } = useQuery(queries.projects);
  const [text, setText] = useState('');
  /** The text that the server gets, after a pause. */
  const [asked, setAsked] = useState('');
  /** The entry that Enter opens, when the owner selected another one than the first. */
  const [selected, setSelected] = useState<string>();
  const fieldRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** What the field has now, and nothing when it is closed. */
  const latestRef = useRef<string | null>('');
  const isDoneRef = useRef(false);
  // This part loads after its dialog opened.
  useEffect(() => {
    fieldRef.current?.focus();
    return () => {
      latestRef.current = null;
    };
  }, []);
  const wanted = text.trim();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAsked(wanted);
    }, PAUSE);
    return () => {
      window.clearTimeout(timer);
    };
  }, [wanted]);
  const found = useQuery({ ...queries.find(asked, TASKS, false), enabled: asked !== '' });

  const groupsFor = (answer: FindPage | undefined): Group[] => {
    if (wanted === '') {
      return atFirst(home, current);
    }
    // The start of a word, or "an" would find Plan before Anchor.
    const has = (name: string): boolean =>
      ` ${name}`.toLowerCase().includes(` ${wanted.toLowerCase()}`);
    const tasks = (answer?.tasks ?? []).map(({ id, title, project_name }) => ({
      name: title,
      detail: project_name,
      href: `/tasks/${id}`,
      isNamed: id === answer?.opens,
    }));
    const archived = projects?.archived;
    const hasArchive =
      archived !== undefined && archived.projects.length + archived.workspaces.length > 0;
    return [
      // The task that the text names by its ID comes before all else.
      { name: wanted.toUpperCase(), entries: tasks.filter(({ isNamed }) => isNamed) },
      {
        name: 'Go to',
        entries: [
          ...[...PAGES, ...(hasArchive ? [ARCHIVE] : [])]
            .filter(([name]) => has(name))
            .map(([name, href]) => ({ name, detail: 'Page', href })),
          ...(projects?.projects ?? [])
            .filter(({ name, key }) => has(name) || has(key))
            .map(({ name, key }) => ({
              name,
              detail: 'Project',
              href: `/projects/${key}`,
            })),
          ...(projects?.workspaces ?? [])
            .filter(({ name }) => has(name))
            .map(({ workspace, name }) => ({
              name,
              detail: 'Workspace',
              href: `/projects?workspace=${workspace}`,
            })),
          ...(projects?.views ?? [])
            .filter(({ name }) => has(name))
            .map(({ view, name }) => ({ name, detail: 'View', href: `/views/${view}` })),
          ...tasks.filter(({ isNamed }) => !isNamed),
          ...(archived?.projects ?? [])
            .filter(({ name, key }) => has(name) || has(key))
            .map(({ name, key }) => ({
              name,
              detail: 'Archived project',
              href: `/projects/${key}`,
            })),
          // The name of a project leads to its tasks first.
          ...[...(projects?.projects ?? []), ...(archived?.projects ?? [])]
            .filter(({ name, key }) => has(name) || has(key))
            .map(({ name, key }) => ({
              name,
              detail: 'Settings of the project',
              href: `/projects/${key}/settings`,
            })),
        ],
      },
      {
        name: 'More',
        entries: [
          ...(has(NEW_TASK) ? [{ name: NEW_TASK, keys: 'Alt N' }] : []),
          {
            name: `Search all text for “${wanted}”`,
            href: `/search?${new URLSearchParams({ q: wanted }).toString()}`,
          },
        ],
      },
    ];
  };
  const groups = groupsFor(asked === wanted ? found.data : undefined).filter(
    ({ entries }) => entries.length > 0,
  );
  const entries = groups.flatMap((group) => group.entries);
  const idOf = ({ href }: Entry): string => `go ${href ?? ''}`.replaceAll(' ', '-');
  const marked = entries.find((entry) => idOf(entry) === selected) ?? entries[0];
  const markedId = marked === undefined ? undefined : idOf(marked);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [markedId]);

  const open = ({ href }: Entry): void => {
    // The dialog closes with the first Enter, and a second one can still come.
    if (isDoneRef.current) {
      return;
    }
    isDoneRef.current = true;
    close();
    if (href === undefined) {
      onNewTask();
    } else {
      navigate(href);
    }
  };
  /** Opens the selected entry. An ID can lead to a task that the server did not name yet. */
  const enter = async (): Promise<void> => {
    const isAnswered = asked === wanted && !found.isPending;
    if (selected !== undefined || wanted === '' || isAnswered) {
      if (marked !== undefined) {
        open(marked);
      }
      return;
    }
    const answer = await client.query(queries.find(wanted, TASKS, false)).catch(() => undefined);
    const [first] = groupsFor(answer).flatMap((group) => group.entries);
    if (latestRef.current === text && first !== undefined) {
      open(first);
    }
  };
  const step = (event: KeyboardEvent): void => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void enter();
      return;
    }
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (by === undefined || marked === undefined) {
      return;
    }
    event.preventDefault();
    const next = entries[(entries.indexOf(marked) + by + entries.length) % entries.length];
    setSelected(next === undefined ? undefined : idOf(next));
  };

  return (
    <>
      <input
        ref={fieldRef}
        role="combobox"
        aria-label="Search or go to"
        placeholder="Search or go to"
        aria-expanded="true"
        aria-controls="go-to"
        aria-activedescendant={markedId}
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        maxLength={200}
        value={text}
        onChange={({ target }) => {
          setText(target.value);
          setSelected(undefined);
          latestRef.current = target.value;
        }}
        onKeyDown={step}
      />
      <div ref={listRef} id="go-to" role="listbox" aria-label="Results">
        {groups.map((group) => (
          <div key={group.name} role="group" aria-label={group.name}>
            <div className="group-name" aria-hidden="true">
              {group.name}
            </div>
            {group.entries.map((entry) => (
              <div
                key={idOf(entry)}
                id={idOf(entry)}
                role="option"
                aria-selected={entry === marked}
                onClick={() => {
                  open(entry);
                }}
              >
                <span className="cut">{entry.name}</span>
                {entry.detail !== undefined && <span className="muted">{entry.detail}</span>}
                {entry.keys !== undefined && <kbd>{entry.keys}</kbd>}
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="hidden-text" role="status">
        {found.error?.message}
      </div>
    </>
  );
}
