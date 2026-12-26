// One item of the Dump (SPEC.md, R-049 and R-071). The server says what the owner can do with it.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState, type JSX, type ReactNode } from 'react';
import { Link } from 'wouter';
import type { Added, CurrentIdea, IdeaPage as Idea } from '../../shared/schemas.ts';
import { ApiError, leave, queries, send, sendFile } from '../api.ts';
import { AddFiles, hasFiles, pastedFiles } from '../attach.tsx';
import { LinkRows, type LinkRow } from '../edit.tsx';
import { formatSize, IDEA_STATE_NAMES } from '../format.ts';
import {
  ActorLabel,
  DeletePart,
  DialogButton,
  Field,
  FormEnd,
  Images,
  Links,
  Markdown,
  Pending,
  SendForm,
  Time,
} from '../parts.tsx';
import { QuickTaskForm } from '../quick.tsx';

const toRows = (idea: CurrentIdea): LinkRow[] =>
  idea.links.map((link, index) => ({ ...link, row: `link-${index}` }));

/** Only what an edit sends. */
const toLinks = (links: CurrentIdea['links']): CurrentIdea['links'] =>
  links.map(({ url, label }) => ({ url, label }));

const isSame = (one: unknown, other: unknown): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

const linkLines = (links: CurrentIdea['links']): string =>
  links.map(({ url, label }) => (label === '' ? url : `${label}: ${url}`)).join('\n');

/** An edit sends what the owner changed. A refused one keeps it and shows what is there now. */
function EditForm({ idea, close }: { idea: Idea; close: () => void }): JSX.Element {
  // The page can load the item again while the owner writes. The form stays as it is.
  const [base, setBase] = useState<CurrentIdea>(() => idea);
  const [text, setText] = useState(idea.text);
  const [links, setLinks] = useState(() => toRows(idea));
  const [current, setCurrent] = useState<Partial<CurrentIdea>>({});
  const rowRef = useRef(0);
  const newRow = (): string => `new-${++rowRef.current}`;

  const hasText = text !== base.text;
  const hasLinks = !isSame(toLinks(links), toLinks(base.links));

  /** Takes over what the owner did not change, and shows the rest next to it. */
  const merge = (now: CurrentIdea): void => {
    setCurrent({
      ...(hasText ? { text: now.text } : {}),
      ...(hasLinks ? { links: now.links } : {}),
    });
    setBase(now);
    if (!hasText) {
      setText(now.text);
    }
    if (!hasLinks) {
      setLinks(toRows(now));
    }
  };

  const { mutate, isPending, error } = useMutation({
    mutationFn: async (changes: object) =>
      send('PATCH', `/api/ideas/${idea.number}`, { version: base.version, ...changes }),
    onSuccess: close,
    onError: (refused) => {
      if (
        refused instanceof ApiError &&
        refused.current !== undefined &&
        !('title' in refused.current)
      ) {
        merge(refused.current);
      }
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (hasText || hasLinks) {
          mutate({ ...(hasText ? { text } : {}), ...(hasLinks ? { links: toLinks(links) } : {}) });
        } else {
          close();
        }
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
      <FormEnd label="Save" error={error} isPending={isPending} onCancel={close}>
        <dl className="values">
          {current.text !== undefined && (
            <>
              <dt>Current text</dt>
              <dd>{current.text}</dd>
            </>
          )}
          {current.links !== undefined && (
            <>
              <dt>Current links</dt>
              <dd>{linkLines(current.links)}</dd>
            </>
          )}
        </dl>
      </FormEnd>
    </form>
  );
}

function MakeTask({ idea }: { idea: Idea }): JSX.Element {
  const { data, error } = useQuery(queries.projects);
  return (
    <DialogButton label="Make a task" title="Make a task" className="button main">
      {(close) => (
        <QuickTaskForm
          path={`/api/ideas/${idea.number}/task`}
          title={idea.suggested_title}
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

function Actions({ idea }: { idea: Idea }): JSX.Element {
  const { number, actions } = idea;
  return (
    <>
      {actions.map((action) => {
        switch (action) {
          case 'make_task':
            return <MakeTask key={action} idea={idea} />;
          case 'edit':
            return (
              <DialogButton key={action} label="Edit" title={`Edit Idea ${number}`}>
                {(close) => <EditForm idea={idea} close={close} />}
              </DialogButton>
            );
          case 'archive':
          case 'restore':
            return <ArchiveButton key={action} number={number} action={action} />;
          case 'delete':
            return (
              <DialogButton key={action} label="Delete" title={`Delete Idea ${number}`}>
                {(close) => (
                  <SendForm
                    method="DELETE"
                    path={`/api/ideas/${number}`}
                    label="Delete idea"
                    tone="danger"
                    cancelLabel="Back"
                    onCancel={close}
                    onDone={() => {
                      leave(`/dump/${number}`, '/dump');
                    }}
                  />
                )}
              </DialogButton>
            );
        }
      })}
    </>
  );
}

/** Brings an earlier version back. It names the version of now that the page shows. */
function RestoreVersion({ idea, version }: { idea: Idea; version: number }): JSX.Element {
  const { mutate, isPending, error } = useMutation({
    mutationFn: async () =>
      send('POST', `/api/ideas/${idea.number}/versions/${version}/restore`, {
        version: idea.version,
      }),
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

function Versions({ idea }: { idea: Idea }): JSX.Element {
  return (
    <section>
      <h2>Earlier versions</h2>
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
          {idea.actions.includes('edit') && <RestoreVersion idea={idea} version={version} />}
        </details>
      ))}
    </section>
  );
}

/** A paste or a drop in a dialog is for the dialog. */
const isForPage = ({ target }: Event): boolean =>
  !(target instanceof Element && target.closest('dialog') !== null);

/** The files of an item. The page takes chosen, pasted and dropped ones. */
function Files({ idea }: { idea: Idea }): JSX.Element {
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
  const take = useEffectEvent(add);

  useEffect(() => {
    const paste = (event: ClipboardEvent): void => {
      const added = event.clipboardData === null ? [] : pastedFiles(event.clipboardData);
      if (added.length > 0 && isForPage(event)) {
        event.preventDefault();
        take(added);
      }
    };
    const over = (event: DragEvent): void => {
      if (event.dataTransfer !== null && hasFiles(event.dataTransfer) && isForPage(event)) {
        event.preventDefault();
      }
    };
    const drop = (event: DragEvent): void => {
      if (event.dataTransfer !== null && hasFiles(event.dataTransfer) && isForPage(event)) {
        event.preventDefault();
        take([...event.dataTransfer.files]);
      }
    };
    window.addEventListener('paste', paste);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('paste', paste);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);

  const isImage = ({ type }: Idea['files'][number]): boolean => type.startsWith('image/');
  const others = files.filter((file) => !isImage(file));
  const remove = (file: number, name: string): JSX.Element => (
    <DeletePart path={`/api/ideas/files/${file}`} label="Delete file" name={name} />
  );
  return (
    <section className="stack">
      <div className="line">
        <h2>Files</h2>
        <AddFiles onFiles={add} disabled={isPending} />
      </div>
      {problems.length > 0 && (
        <div className="danger" role="alert">
          {problems.map(({ key, text }) => (
            <p key={key}>{text}</p>
          ))}
        </div>
      )}
      <Images images={files.filter(isImage)} path="/api/ideas/files">
        {({ file, name, by, at }) => (
          <>
            <span className="cut">{name}</span>
            <span className="line">
              <ActorLabel actor={by} />
              {remove(file, name)}
            </span>
            <span className="muted">
              <Time at={at} />
            </span>
          </>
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
    </section>
  );
}

function AddedBy({ by, at }: Added): JSX.Element {
  return (
    <span className="entry">
      <ActorLabel actor={by} />
      <span className="muted">
        <Time at={at} />
      </span>
    </span>
  );
}

/** A list of what agents added. An empty one is not on the page. */
function AddedList<Item extends Added>({
  title,
  items,
  itemKey,
  children,
}: {
  title: string;
  items: Item[];
  itemKey: (item: Item) => string | number;
  children: (item: Item) => ReactNode;
}): JSX.Element | null {
  return items.length === 0 ? null : (
    <section>
      <h2>{title}</h2>
      <ul className="added">
        {items.map((item) => (
          <li key={itemKey(item)}>
            {children(item)}
            <AddedBy by={item.by} at={item.at} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What agents added, apart from the original (SPEC.md, R-050). */
function Additions({ idea }: { idea: Idea }): JSX.Element {
  return (
    <>
      <AddedList title="Tags" items={idea.tags} itemKey={({ tag }) => tag}>
        {({ tag }) => <span className="tag">{tag}</span>}
      </AddedList>
      <AddedList title="Notes" items={idea.notes} itemKey={({ text }) => text}>
        {({ text }) => <Markdown text={text} />}
      </AddedList>
      <AddedList title="Tasks" items={idea.tasks} itemKey={({ id }) => id}>
        {({ id, title, status }) => (
          <span className="related">
            <Link href={`/tasks/${id}`}>
              {id} {title}
            </Link>
            <span className="muted">{status.name}</span>
          </span>
        )}
      </AddedList>
      <AddedList title="Projects" items={idea.projects} itemKey={({ key }) => key}>
        {({ key, name }) => (
          <span className="related">
            <Link href={`/projects/${key}`}>
              {key} {name}
            </Link>
          </span>
        )}
      </AddedList>
      <AddedList title="Ideas" items={idea.ideas} itemKey={({ number }) => number}>
        {({ number, title, state }) => (
          <span className="related">
            <Link href={`/dump/${number}`}>
              Idea {number} {title}
            </Link>
            <span className="muted">{IDEA_STATE_NAMES[state]}</span>
          </span>
        )}
      </AddedList>
    </>
  );
}

export function IdeaPage({ number }: { number: string }): JSX.Element {
  const { data: idea, error } = useQuery(queries.idea(number));
  // An item that was deleted a moment ago is still in the memory of the page.
  if (idea === undefined || (error instanceof ApiError && error.status === 404)) {
    return <Pending error={error} />;
  }
  return (
    <>
      <title>{`Idea ${idea.number} · Docket`}</title>
      <header className="top">
        <Link href="/dump">Dump</Link>
        <h1>Idea {idea.number}</h1>
        <span className="muted">{IDEA_STATE_NAMES[idea.state]}</span>
        <span className="space" />
        <Actions idea={idea} />
      </header>
      <div className="content page">
        {idea.text !== '' && <Markdown text={idea.text} />}
        {idea.links.length > 0 && <Links links={idea.links} />}
        <Files idea={idea} />
        <Additions idea={idea} />
        {idea.versions.length > 0 && <Versions idea={idea} />}
        <span className="fact muted">
          Created by <ActorLabel actor={idea.created_by} /> <Time at={idea.created_at} />
        </span>
        {idea.versions.length > 0 && (
          <span className="fact muted">
            Changed by <ActorLabel actor={idea.changed_by} /> <Time at={idea.changed_at} />
          </span>
        )}
      </div>
    </>
  );
}
