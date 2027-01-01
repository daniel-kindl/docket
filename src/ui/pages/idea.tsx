// The page of one item of the Dump (SPEC.md, R-049 and R-071). The server says what the owner
// can do with it.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type JSX, type RefObject } from 'react';
import { Link } from 'wouter';
import type { Added, CurrentIdea, IdeaPage as Idea, RefusedIdea } from '../../shared/schemas.ts';
import { ApiError, queries, send, sendFile } from '../api.ts';
import { useGivenFiles } from '../attach.tsx';
import { Clash, type ClashText } from '../clash.tsx';
import { MoreActions, type MenuItem } from '../more-actions.tsx';
import { LinkRows, newRow, type LinkRow } from '../edit.tsx';
import { formatSize, IDEA_STATE_NAMES, stateName } from '../format.ts';
import { Form } from '../form.tsx';
import { useKeptFocus } from '../kept-focus.ts';
import {
  ActorLabel,
  AddedList,
  DeletePart,
  DialogButton,
  Field,
  FormEnd,
  Images,
  Markdown,
  OutsideLink,
  LaterError,
  Pending,
  ProjectOptions,
  SendForm,
  Time,
} from '../parts.tsx';
import { QuickTaskForm } from '../quick.tsx';
import { focusInPlace } from '../place.ts';
import { Way } from '../way.tsx';

const toRows = (idea: CurrentIdea): LinkRow[] =>
  idea.links.map((link, index) => ({ ...link, row: `link-${index}` }));

/** Only what an edit sends. */
const toLinks = (links: CurrentIdea['links']): CurrentIdea['links'] =>
  links.map(({ url, label }) => ({ url, label }));

const isSame = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

const linkLines = (links: CurrentIdea['links']): string =>
  links.map(({ url, label }) => (label === '' ? url : `${label}: ${url}`)).join('\n');

/** Somebody else changed the item, and this is what it has now. */
const isRefusal = (error: Error | null): error is ApiError & { current: RefusedIdea } =>
  error instanceof ApiError && error.current !== undefined && !('title' in error.current);

interface Draft {
  base: CurrentIdea;
  text: string;
  links: LinkRow[];
  /** The texts that both sides changed. */
  clashes: ClashText[];
}

/** What the owner did not save. It is still there when they open the form again. */
const drafts = new Map<number, Draft>();

/** An edit sends what the owner changed. A refused one keeps it and shows what is there now. */
function EditForm({ idea, close: onClose }: { idea: Idea; close: () => void }): JSX.Element {
  const { number } = idea;
  // The page can load the item again while the owner writes. The form stays as it is.
  const [first] = useState(
    (): Draft =>
      drafts.get(number) ?? { base: idea, text: idea.text, links: toRows(idea), clashes: [] },
  );
  const [base, setBase] = useState(first.base);
  const [text, setText] = useState(first.text);
  const [links, setLinks] = useState(first.links);
  const [clashes, setClashes] = useState(first.clashes);

  const hasText = text !== base.text;
  const hasLinks = !isSame(toLinks(links), toLinks(base.links));
  const isUnchanged = !hasText && !hasLinks;
  useEffect(() => {
    if (isUnchanged) {
      drafts.delete(number);
    } else {
      drafts.set(number, { base, text, links, clashes });
    }
  }, [number, isUnchanged, base, text, links, clashes]);
  const close = (): void => {
    drafts.delete(number);
    onClose();
  };

  /** Takes over what the owner did not change, and shows the rest next to it. */
  const merge = (now: RefusedIdea): void => {
    const both = [
      { name: 'text', before: base.text, now: now.text, yours: text },
      {
        name: 'links',
        before: linkLines(base.links),
        now: linkLines(now.links),
        yours: linkLines(toLinks(links)),
      },
    ] as const;
    setClashes(
      both.flatMap(({ yours, ...one }) =>
        [one.before, yours].includes(one.now) || yours === one.before
          ? []
          : [{ ...one, by: now.changed_by[one.name] }],
      ),
    );
    setBase(now);
    if (!hasText) {
      setText(now.text);
    }
    if (!hasLinks) {
      setLinks(toRows(now));
    }
  };

  const { mutate, isPending, error } = useMutation({
    onMutate: () => drafts.get(number),
    mutationFn: async (changes: object) =>
      send('PATCH', `/api/ideas/${idea.number}`, { version: base.version, ...changes }),
    // The owner can be back in a new form before the answer. What they write there stays.
    onSuccess: (_answer, _changes, sent) => {
      if (drafts.get(number) === sent) {
        drafts.delete(number);
      }
    },
    onError: (refused) => {
      if (isRefusal(refused)) {
        merge(refused.current);
      } else {
        // The form shows what is wrong.
        setClashes([]);
      }
    },
  });

  const save = (): void => {
    if (hasText || hasLinks) {
      const changes = {
        ...(hasText ? { text } : {}),
        ...(hasLinks ? { links: toLinks(links) } : {}),
      };
      mutate(changes, { onSuccess: onClose });
    } else {
      close();
    }
  };

  /** Takes the text or the links of now. What else the owner changed waits in the form. */
  const keepNow = (name: string): void => {
    const rest = clashes.filter((clash) => clash.name !== name);
    if (rest.length === 0 && !(name === 'text' ? hasLinks : hasText)) {
      close();
      return;
    }
    if (name === 'text') {
      setText(base.text);
    } else {
      setLinks(toRows(base));
    }
    setClashes(rest);
  };

  // What is left of a conflict is in the texts.
  const problem = isRefusal(error) ? null : error;
  if (clashes.length > 0) {
    return (
      <Clash
        key={base.version}
        texts={clashes}
        yours={(name) =>
          name === 'text' ? (
            <textarea
              aria-label="Your text"
              rows={8}
              value={text}
              onChange={({ target }) => {
                setText(target.value);
              }}
            />
          ) : (
            <LinkRows links={links} onChange={setLinks} newRow={newRow} />
          )
        }
        isPending={isPending}
        error={problem}
        onKeep={keepNow}
        onSave={save}
      />
    );
  }

  return (
    <Form
      error={problem}
      isPending={isPending}
      inert={isPending}
      onSend={() => {
        save();
      }}
    >
      <Field label="Text" name="text">
        <textarea
          name="text"
          rows={8}
          value={text}
          onChange={({ target }) => {
            setText(target.value);
          }}
        />
      </Field>
      <LinkRows links={links} onChange={setLinks} newRow={newRow} />
      <FormEnd label="Save" error={problem} isPending={isPending} onCancel={close} />
    </Form>
  );
}

export function MakeTask({
  number,
  title,
  project,
  className,
  name,
}: {
  number: number;
  /** What the form suggests. */
  title: string;
  project: string | null;
  className: string;
  /** What the button is called in a list. */
  name?: string;
}): JSX.Element {
  const { data, error } = useQuery(queries.projects);
  return (
    <DialogButton
      label="Make a task"
      title="Make a task"
      isCompose
      className={className}
      {...(name === undefined ? {} : { name })}
    >
      {(close) => (
        <QuickTaskForm
          path={`/api/ideas/${number}/task`}
          title={title}
          project={project}
          data={data}
          error={error}
          close={close}
          onDone={close}
        />
      )}
    </DialogButton>
  );
}

function ArchiveButton({
  number,
  action,
}: {
  number: number;
  action: 'archive' | 'restore';
}): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () => send('POST', `/api/ideas/${number}/${action}`),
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
        {action === 'archive' ? 'Archive' : 'Restore'}
      </button>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </>
  );
}

/** The next steps are buttons, and the menu has the rest. */
function Actions({
  idea,
  onAddFiles,
  onDeleted,
}: {
  idea: Idea;
  onAddFiles: () => void;
  onDeleted: () => void;
}): JSX.Element {
  const { number, actions, versions } = idea;
  const items: MenuItem[] = [
    ...(actions.includes('edit')
      ? [
          {
            label: 'Edit',
            title: `Edit Idea ${number}`,
            dialog: (close: () => void) => <EditForm idea={idea} close={close} />,
          },
          { label: 'Add files', onSelect: onAddFiles },
        ]
      : []),
    ...(versions.length > 0
      ? [
          {
            label: 'Earlier versions',
            title: 'Earlier versions',
            dialog: (close: () => void) => <Versions idea={idea} close={close} />,
          },
        ]
      : []),
    ...(actions.includes('delete')
      ? [
          {
            label: 'Delete',
            title: `Delete Idea ${number}`,
            dialog: (close: () => void) => (
              <SendForm
                method="DELETE"
                path={`/api/ideas/${number}`}
                label="Delete idea"
                tone="danger"
                cancelLabel="Back"
                onCancel={close}
                onDone={onDeleted}
              />
            ),
          },
        ]
      : []),
  ];
  return (
    <div className="actions">
      {actions.includes('make_task') && (
        <MakeTask
          number={number}
          title={idea.suggested_title}
          project={idea.suggested_project}
          className="button main"
        />
      )}
      {(['archive', 'restore'] as const)
        .filter((action) => actions.includes(action))
        .map((action) => (
          <ArchiveButton key={action} number={number} action={action} />
        ))}
      <MoreActions items={items} />
    </div>
  );
}

/** Brings an earlier version back. It names the version of now that the page shows. */
function RestoreVersion({
  idea,
  version,
  onDone,
}: {
  idea: Idea;
  version: number;
  onDone: () => void;
}): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () =>
      send('POST', `/api/ideas/${idea.number}/versions/${version}/restore`, {
        version: idea.version,
      }),
    onSuccess: onDone,
  });
  return (
    <div className="buttons">
      <button
        type="button"
        className="button"
        aria-label={`Restore version ${version}`}
        disabled={isPending}
        onClick={() => {
          mutate();
        }}
      >
        Restore
      </button>
      {error !== null && (
        <span className="danger" role="alert">
          {error.message}
        </span>
      )}
    </div>
  );
}

function Versions({ idea, close }: { idea: Idea; close: () => void }): JSX.Element {
  return (
    <div className="stack versions">
      {idea.versions.map(({ version, text, links, by, at }) => (
        <details key={version}>
          <summary>
            <span className="entry">
              <span>Version {version}</span>
              <ActorLabel actor={by} />
              <span className="muted">
                <Time at={at} />
              </span>
            </span>
          </summary>
          <dl className="values">
            {text !== '' && (
              <>
                <dt>Text</dt>
                <dd>{text}</dd>
              </>
            )}
            {links.length > 0 && (
              <>
                <dt>Links</dt>
                <dd>{linkLines(links)}</dd>
              </>
            )}
          </dl>
          {idea.actions.includes('edit') && (
            <RestoreVersion idea={idea} version={version} onDone={close} />
          )}
        </details>
      ))}
      <div className="buttons">
        <button type="button" className="button" onClick={close}>
          Close
        </button>
      </div>
    </div>
  );
}

/** The files of an item. The page of an item takes pasted and dropped ones. */
function Files({
  idea,
  inputRef,
}: {
  idea: Idea;
  inputRef: RefObject<HTMLInputElement | null>;
}): JSX.Element {
  const { number, files } = idea;
  const [problems, setProblems] = useState<{ key: number; text: string }[]>([]);
  const keyRef = useRef(0);
  const { mutate, isPending } = useMutation({
    // Files that come during an upload wait for its end.
    scope: { id: `files of idea ${number}` },
    mutationFn: async (added: File[]) => {
      for (const file of added) {
        try {
          await sendFile(`/api/ideas/${number}/files`, file);
        } catch (error) {
          const reason = error instanceof Error ? error.message : 'It was not saved.';
          const problem = { key: ++keyRef.current, text: `${file.name}: ${reason}` };
          setProblems((before) => [...before, problem]);
        }
      }
    },
  });
  const add = (added: File[]): void => {
    // What was refused stays until all is sent and the owner adds more.
    if (!isPending) {
      setProblems([]);
    }
    mutate(added);
  };
  useGivenFiles(true, add);

  const isImage = ({ type }: Idea['files'][number]): boolean => type.startsWith('image/');
  const others = files.filter((file) => !isImage(file));
  const remove = (file: number, name: string): JSX.Element => (
    <DeletePart path={`/api/ideas/files/${file}`} label="Delete file" name={name} />
  );
  return (
    <div className="stack files">
      {/* The menu opens it. */}
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        aria-label="Add files"
        onChange={({ target }) => {
          add([...(target.files ?? [])]);
          // The same file can be selected again, also after an error.
          target.value = '';
        }}
      />
      <p className="muted" role="status">
        {isPending ? 'Uploading' : ''}
      </p>
      {problems.length > 0 && (
        <div className="danger" role="alert">
          {problems.map(({ key, text }) => (
            <p key={key}>{text}</p>
          ))}
        </div>
      )}
      <Images images={files.filter(isImage)} path="/api/ideas/files">
        {({ file, name, by, at }) => (
          <span className="line">
            <span className="meta">
              <span>{name}</span>
              <ActorLabel actor={by} />
              <Time at={at} />
            </span>
            {remove(file, name)}
          </span>
        )}
      </Images>
      {others.length > 0 && (
        <ul className="rows attached" aria-label="Files">
          {others.map(({ file, name, size, by, at }) => (
            <li key={file} className="row">
              <span className="wide">{name}</span>
              <span className="muted">{formatSize(size)}</span>
              <ActorLabel actor={by} />
              <span className="muted">
                <Time at={at} />
              </span>
              <a href={`/api/ideas/files/${file}`} download aria-label={`Download ${name}`}>
                Download
              </a>
              {remove(file, name)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The owner says that an item belongs to a project (SPEC.md, R-045). */
function AddProject({ number }: { number: number }): JSX.Element | null {
  const { data, error } = useQuery(queries.projects);
  if (data === undefined) {
    return <LaterError error={error} />;
  }
  return data.projects.length === 0 ? null : (
    <DialogButton label="Add project" title="Add project">
      {(close) => (
        <SendForm
          path={`/api/ideas/${number}/projects`}
          label="Add"
          onCancel={close}
          onDone={close}
        >
          <Field label="Project" name="project">
            <select name="project" autoFocus data-first>
              {/* The browser takes the first one when the chosen project is gone. */}
              <option value="">Choose a project</option>
              <ProjectOptions projects={data.projects} />
            </select>
          </Field>
          <LaterError error={error} />
        </SendForm>
      )}
    </DialogButton>
  );
}

/** The projects, the tasks and the other items of an item, in one list. */
const relationsOf = ({ projects, tasks, ideas }: Idea): (Added & Relation)[] => [
  ...projects.map(({ key, name, by, at }) => ({
    href: `/projects/${key}`,
    name,
    is: `Project ${key}`,
    by,
    at,
  })),
  ...tasks.map(({ id, title, by, at, ...task }) => ({
    href: `/tasks/${id}`,
    name: `${id} ${title}`,
    is: stateName(task),
    by,
    at,
  })),
  ...ideas.map(({ number, title, state, by, at }) => ({
    href: `/dump/${number}`,
    name: `Idea ${number} ${title}`,
    is: IDEA_STATE_NAMES[state],
    by,
    at,
  })),
];

interface Relation {
  href: string;
  name: string;
  /** What it is, or how it stands. */
  is: string;
}

/** What was added, apart from the original (SPEC.md, R-050). */
function Additions({ idea }: { idea: Idea }): JSX.Element {
  return (
    <aside aria-label="Added">
      <AddedList
        title="Notes"
        items={idea.notes}
        itemKey={({ number }) => number}
        // A note can be long, so its place in the list names it.
        removal={({ number }, index) => ({
          path: `/api/ideas/notes/${number}`,
          label: 'Delete note',
          name: String(index + 1),
        })}
      >
        {({ text }) => <Markdown text={text} />}
      </AddedList>
      <AddedList
        title="Belongs to"
        items={relationsOf(idea)}
        itemKey={({ href }) => href}
        end={<AddProject number={idea.number} />}
      >
        {({ href, name, is }) => (
          <span className="related">
            <Link href={href}>{name}</Link>
            <span className="muted">{is}</span>
          </span>
        )}
      </AddedList>
      <AddedList
        title="Tags"
        items={idea.tags}
        itemKey={({ tag }) => tag}
        removal={({ tag }) => ({
          path: `/api/ideas/${idea.number}/tags?tag=${encodeURIComponent(tag)}`,
          label: 'Delete tag',
          name: tag,
        })}
      >
        {({ tag }) => <span className="tag">{tag}</span>}
      </AddedList>
    </aside>
  );
}

/** Each link as a card with its title and its host. */
function LinkCards({ links }: { links: Idea['links'] }): JSX.Element {
  return (
    <ul className="cards" aria-label="Links">
      {links.map(({ url, label, title }) => {
        const name = label === '' ? (title ?? '') : label;
        return (
          <li key={`${url} ${label}`}>
            <OutsideLink href={url}>
              <span>
                {name === '' ? url : <bdi className="strong">{name}</bdi>}
                {name !== '' && <span className="muted"> {new URL(url).host}</span>}
              </span>
            </OutsideLink>
          </li>
        );
      })}
    </ul>
  );
}

export function OpenIdea({
  number,
  back,
  takesFocus,
  onDeleted,
}: {
  number: string;
  /** The address of the list. */
  back: string;
  /** The link in the list is gone now, and the focus with it. */
  takesFocus: boolean;
  onDeleted: () => void;
}): JSX.Element {
  const { data: idea, error } = useQuery(queries.idea(number));
  const { headingRef, onFocus } = useKeptFocus();
  const inputRef = useRef<HTMLInputElement>(null);
  const isThere = idea !== undefined || error !== null;
  useEffect(() => {
    if (takesFocus && isThere && document.activeElement === document.body) {
      focusInPlace(headingRef.current);
    }
  }, [takesFocus, isThere, headingRef]);
  const isGone = idea === undefined || (error instanceof ApiError && error.status === 404);
  return (
    <div className="work-page idea-page" onFocus={onFocus}>
      <title>{`Idea ${number} · Docket`}</title>
      <Way steps={[{ name: 'Dump', href: back }]} here={`Idea ${number}`}>
        {!isGone && (
          <span className="muted place">
            {idea.place.at} of {idea.place.of}
          </span>
        )}
      </Way>
      {/* An item that was deleted a moment ago is still in the memory of the page. */}
      {isGone ? (
        <>
          <h1 className="title" ref={headingRef} tabIndex={-1}>
            Idea {number}
          </h1>
          <Pending error={error} />
        </>
      ) : (
        <>
          <LaterError error={error} />
          <Sheet idea={idea} headingRef={headingRef} inputRef={inputRef} onDeleted={onDeleted} />
        </>
      )}
    </div>
  );
}

function Sheet({
  idea,
  headingRef,
  inputRef,
  onDeleted,
}: {
  idea: Idea;
  headingRef: RefObject<HTMLHeadingElement | null>;
  inputRef: RefObject<HTMLInputElement | null>;
  onDeleted: () => void;
}): JSX.Element {
  const { state, created_by, created_at, changed_by, changed_at, versions, body, links } = idea;
  return (
    <section aria-label={`Idea ${idea.number}`}>
      {/* Takes the focus when the last tag or note is deleted. */}
      <h1 className="title" ref={headingRef} tabIndex={-1}>
        {idea.suggested_title === '' ? `Idea ${idea.number}` : idea.suggested_title}
      </h1>
      <div className="meta">
        <ActorLabel actor={created_by} />
        <Time at={created_at} />
        <span className="strong">{IDEA_STATE_NAMES[state]}</span>
        {versions.length > 0 && (
          <span className="fact">
            Changed by <ActorLabel actor={changed_by} /> <Time at={changed_at} />
          </span>
        )}
      </div>
      <div className="idea-parts">
        <div className="stack">
          {body !== '' && (
            <div className="lead">
              <Markdown text={body} />
            </div>
          )}
          {links.length > 0 && <LinkCards links={links} />}
          <Files idea={idea} inputRef={inputRef} />
        </div>
        <Additions idea={idea} />
      </div>
      <Actions
        idea={idea}
        onAddFiles={() => {
          inputRef.current?.click();
        }}
        onDeleted={onDeleted}
      />
    </section>
  );
}
