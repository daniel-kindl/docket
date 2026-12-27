// One item of the Dump beside the list (SPEC.md, R-049 and R-071). The server says what the owner
// can do with it.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState, type JSX, type RefObject } from 'react';
import { Link } from 'wouter';
import type { CurrentIdea, IdeaPage as Idea } from '../../shared/schemas.ts';
import { ApiError, queries, send, sendFile } from '../api.ts';
import { hasFiles, pastedFiles } from '../attach.tsx';
import { MoreActions, type MenuItem } from '../decision.tsx';
import { LinkRows, type LinkRow } from '../edit.tsx';
import { formatSize, IDEA_STATE_NAMES } from '../format.ts';
import { Icon } from '../icons.tsx';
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
  Pending,
  RelatedIdeas,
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
    <div className="bar">
      {actions.includes('make_task') && <MakeTask idea={idea} />}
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

/** A paste or a drop in a dialog is for the dialog. */
const isForPage = ({ target }: Event): boolean =>
  !(target instanceof Element && target.closest('dialog') !== null);

/** The files of an item. The page of an item takes pasted and dropped ones. */
function Files({
  idea,
  takesAll,
  inputRef,
}: {
  idea: Idea;
  /** Beside the list, a paste or a drop could be meant for a new item. */
  takesAll: boolean;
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
  const take = useEffectEvent(add);

  useEffect(() => {
    if (!takesAll) {
      return undefined;
    }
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
  }, [takesAll]);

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

/** What agents added, apart from the original (SPEC.md, R-050). */
function Additions({ idea }: { idea: Idea }): JSX.Element {
  return (
    <>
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
      <RelatedIdeas ideas={idea.ideas} />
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
    </>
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
              <Icon name="link" />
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

export function IdeaSheet({
  number,
  isOpened,
  back,
  onDeleted,
}: {
  number: string;
  /** The address names the item. Else it is only the first of the list. */
  isOpened: boolean;
  /** The address of the list. */
  back: string;
  onDeleted: () => void;
}): JSX.Element {
  const { data: idea, error } = useQuery(queries.idea(number));
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isThere = idea !== undefined;
  useEffect(() => {
    // On the phone, the list is gone now, and the focus must not stay on it.
    if (isOpened && isThere && matchMedia('(max-width: 800px)').matches) {
      headingRef.current?.focus();
    }
  }, [isOpened, isThere]);
  const Heading = isOpened ? 'h1' : 'h2';
  const backLink = (
    <Link href={back} className="back">
      <Icon name="back" />
      Dump
    </Link>
  );
  // An item that was deleted a moment ago is still in the memory of the page.
  if (idea === undefined || (error instanceof ApiError && error.status === 404)) {
    return (
      <div className="decision">
        <div className="content">
          {backLink}
          <Pending error={error} />
        </div>
      </div>
    );
  }
  const { state, created_by, created_at, changed_by, changed_at, versions, body, links } = idea;
  return (
    <section className="decision" aria-label={`Idea ${idea.number}`}>
      <div className="content">
        {backLink}
        <div>
          <div className="meta">
            <ActorLabel actor={created_by} />
            <Time at={created_at} />
            <span>Idea {idea.number}</span>
            {state !== 'new' && <span className="strong">{IDEA_STATE_NAMES[state]}</span>}
            {versions.length > 0 && (
              <span className="fact">
                Changed by <ActorLabel actor={changed_by} /> <Time at={changed_at} />
              </span>
            )}
          </div>
          {/* Takes the focus when the last tag or note is deleted. */}
          <Heading className="title" ref={headingRef} tabIndex={-1}>
            {idea.suggested_title === '' ? `Idea ${idea.number}` : idea.suggested_title}
          </Heading>
        </div>
        {body !== '' && (
          <div className="lead">
            <Markdown text={body} />
          </div>
        )}
        {links.length > 0 && <LinkCards links={links} />}
        <Files idea={idea} takesAll={isOpened} inputRef={inputRef} />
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
