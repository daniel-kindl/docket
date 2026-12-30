// The one form of a new item of the Dump (SPEC.md, R-045). What the owner writes stays in the
// browser until the server has it. Chosen files do not survive a reload.
import { useMutation, useQuery } from '@tanstack/react-query';
import { createContext, useRef, useState, type JSX } from 'react';
import { ApiError, isFailure, queries, send, sendFile } from './api.ts';
import { AddFiles, hasFiles, pastedFiles } from './attach.tsx';
import { formatSize } from './format.ts';
import { Form } from './form.tsx';
import { Field, FormEnd, LaterError, ProjectOptions, sendLabel, showProblem } from './parts.tsx';
import {
  changeShare,
  isCurrent,
  newId,
  removeShare,
  type Share,
  type ShareContent,
} from './shares.ts';

/** Opens the dialog from a page, also with files, so that the frame says what was saved. */
export const AddIdeaContext = createContext<(files?: File[]) => void>(() => undefined);

const DRAFT = 'docket-idea-draft';
/** The text alone, as an earlier version kept it. */
const OLD_DRAFT = 'docket-idea';
const CHANGED = 'This share changed in another window. Load the page again.';

/** The content is wrong, so Docket refuses it each time. */
const WRONG_CONTENT = [400, 413, 415];
/**
 * Whether Docket stored nothing. A lost or broken answer does not say that. After one, a refusal
 * for another reason, such as an ended login, says nothing about the first try.
 */
const isRefusal = (error: unknown, isRetry: boolean): boolean =>
  error instanceof ApiError &&
  (isRetry ? WRONG_CONTENT.includes(error.status) : error.status >= 400 && error.status < 500);

/** One value, so that two tabs never mix theirs: the key of the project, a new line and the text. */
function readDraft(): { text: string; project: string } {
  const value = localStorage.getItem(DRAFT) ?? `\n${localStorage.getItem(OLD_DRAFT) ?? ''}`;
  const end = value.indexOf('\n');
  return { text: value.slice(end + 1), project: value.slice(0, end) };
}

function storeDraft(text: string, project: string): void {
  localStorage.setItem(DRAFT, `${project}\n${text}`);
  localStorage.removeItem(OLD_DRAFT);
}

function removeDraft(): void {
  localStorage.removeItem(DRAFT);
  localStorage.removeItem(OLD_DRAFT);
}

interface Input {
  text: string;
  files: Chosen[];
  /** The key of the project. */
  belongsTo: string | undefined;
}

interface Chosen {
  key: number;
  file: File;
  /** The ID of a file in a share. */
  request?: string | undefined;
  /** Why the server refused it. */
  problem?: Error | undefined;
}

/**
 * One save stores the text and all files. The item exists as soon as the server has the text or a
 * first file. A later save sends only the files that are still missing.
 */
export function IdeaForm({
  share,
  files,
  onShareDone,
  close,
  onSaved,
  onRefused,
}: {
  /** What the phone shared. It stays in the browser until it is saved or cancelled. */
  share?: Share | undefined;
  /** What the owner dropped to open the form. */
  files?: File[] | undefined;
  /** Runs when the share is saved or cancelled, in place of `close`. */
  onShareDone: () => void;
  close: () => void;
  /** Runs when the item exists. */
  onSaved: (number: number) => void;
  /** Runs for each thing that a save did not store, when the owner closed the form during it. */
  onRefused: (problem: string) => void;
}): JSX.Element {
  const [first] = useState(() => share ?? readDraft());
  const [content, setContent] = useState(first.text);
  const { data, error: projectsError } = useQuery(queries.projects);
  const [project, setProject] = useState(first.project ?? '');
  /** Not a project that is gone or archived now. */
  const chosenProject =
    data === undefined || data.projects.some(({ key }) => key === project) ? project : '';
  const [chosen, setChosen] = useState<Chosen[]>(() =>
    (share?.files ?? (files ?? []).map((file) => ({ file }))).map((one, index) => ({
      ...one,
      key: index + 1,
    })),
  );
  const [item, setItem] = useState(share?.item);
  /** The ID of the request that perhaps made the item, because its answer was lost. */
  const [unclear, setUnclear] = useState(share?.unclear);
  const isUnclear = unclear !== undefined;
  const keyRef = useRef(chosen.length);
  /** The share as the form has it. */
  const shareRef = useRef<ShareContent | undefined>(share);
  /** Files came while a save was running. They wait for the next one. */
  const isLateRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  /**
   * Not behind the form for a task, and not in a dialog that closed. The dialog knows first: the
   * browser hides it a moment before the page takes the form out.
   */
  const isShown = (): boolean =>
    formRef.current?.closest('dialog')?.open === true &&
    formRef.current.closest('[hidden]') === null;
  /** Why the browser does not have the share as the form shows it. */
  const [storeProblem, setStoreProblem] = useState<string>();

  /** The changes run one by one, each on what the browser stored before. */
  const storeRef = useRef(Promise.resolve());
  const revisionRef = useRef(share?.revision ?? '');
  /** Another page changed the share, so this form is old. */
  const isOldRef = useRef(false);

  const storeShare = async (): Promise<void> => {
    const current = shareRef.current;
    if (current === undefined) {
      return;
    }
    const revision = newId();
    try {
      // All of it, so that a change that failed before is not lost.
      if (await changeShare(revisionRef.current, { ...current, revision })) {
        revisionRef.current = revision;
        setStoreProblem(undefined);
      } else {
        isOldRef.current = true;
        setStoreProblem(CHANGED);
      }
    } catch {
      setStoreProblem('The browser did not store this share. Save it before you leave.');
    }
  };
  const keepShare = async (change: Partial<ShareContent>): Promise<void> => {
    if (shareRef.current !== undefined) {
      shareRef.current = { ...shareRef.current, ...change };
      storeRef.current = storeRef.current.then(storeShare);
      await storeRef.current;
    }
  };
  const takeOut = async ({ key, file }: Chosen): Promise<void> => {
    setChosen((before) => before.filter((one) => one.key !== key));
    const files = shareRef.current?.files ?? [];
    await keepShare({ files: files.filter((one) => one.file !== file) });
  };
  /** From here on, the form takes no more files. */
  const endShare = async (): Promise<void> => {
    const ended = shareRef.current;
    if (ended !== undefined) {
      shareRef.current = undefined;
      try {
        await storeRef.current;
        await removeShare(ended.number, revisionRef.current);
      } catch {
        shareRef.current = ended;
        setStoreProblem('The browser did not remove this share. Try again.');
      }
    }
  };
  const writeDraft = (text: string): void => {
    if (share === undefined) {
      storeDraft(text, project);
    } else {
      // With the ID of the earlier text, the server could return the item that has this one.
      void keepShare({ text, request: newId() });
    }
  };
  const writeProject = (key: string): void => {
    if (share === undefined) {
      storeDraft(content, key);
    } else {
      // With the ID of before, the server could return the item without it.
      void keepShare({ project: key, request: newId() });
    }
  };
  /** Leaves the form, but not while the browser still has a share of it. */
  const finish = (): void => {
    if (share === undefined) {
      close();
    } else if (shareRef.current === undefined) {
      onShareDone();
    }
  };

  const save = async ({ text, files, belongsTo }: Input): Promise<boolean> => {
    await storeRef.current;
    if (
      shareRef.current !== undefined &&
      !(await isCurrent(shareRef.current.number, revisionRef.current).catch(() => true))
    ) {
      throw new Error(CHANGED);
    }
    let number = item;
    let canExist = isUnclear;
    const exists = async (made: number): Promise<void> => {
      number = made;
      setItem(made);
      setUnclear(undefined);
      await keepShare({ item: made, unclear: undefined });
      // The owner can have written more, or chosen another project, in another page.
      const kept = readDraft();
      if (share === undefined && kept.text === text && kept.project === project) {
        removeDraft();
      }
      onSaved(made);
    };
    /** Until the answer, the item can exist. Then another text or first file would make a second. */
    const create = async (
      id: string | undefined,
      request: () => Promise<unknown>,
    ): Promise<void> => {
      const isRetry = canExist;
      if (share !== undefined) {
        await keepShare({ unclear: id });
        // The other page can send another text, so this one must send nothing.
        if (isOldRef.current) {
          throw new Error(CHANGED);
        }
        setUnclear(id);
      }
      canExist = true;
      try {
        const made = (await request()) as { number: number };
        await exists(made.number);
      } catch (refused) {
        if (isRefusal(refused, isRetry)) {
          canExist = false;
          setUnclear(undefined);
          await keepShare({ unclear: undefined });
        }
        throw refused;
      }
    };
    // Without a text, the first file makes the item.
    if (number === undefined && (text.trim() !== '' || files.length === 0)) {
      const input = { content: text, request: shareRef.current?.request, project: belongsTo };
      await create(input.request, async () => send('POST', '/api/ideas', input));
    }
    const problems = new Map<number, Error>();
    // The unclear file goes first. Another one could be refused, and that says nothing about it.
    const isFirst = ({ request }: Chosen): boolean => isUnclear && request === unclear;
    const inOrder = [...files.filter(isFirst), ...files.filter((one) => !isFirst(one))];
    for (const one of inOrder) {
      const { key, file, request } = one;
      try {
        if (number === undefined) {
          await create(request, async () =>
            sendFile('/api/ideas/files', file, { request, project: belongsTo }),
          );
        } else {
          await sendFile(`/api/ideas/${number}/files`, file, { request });
        }
        await takeOut(one);
      } catch (refused) {
        problems.set(key, refused instanceof Error ? refused : new Error('It was not saved.'));
        // The next file must not make another item.
        if (number === undefined && (canExist || isOldRef.current)) {
          break;
        }
      }
    }
    // The form shows the problems only after the save, so what it knows until then can be lost.
    if (isShown()) {
      setChosen((before) =>
        before.map((one) => ({ ...one, problem: problems.get(one.key) ?? one.problem })),
      );
    } else {
      for (const { key, file } of files) {
        const problem = problems.get(key);
        if (problem !== undefined) {
          onRefused(`${file.name}: ${problem.message}`);
        }
      }
    }
    return problems.size === 0;
  };
  const {
    mutate,
    isPending,
    error: refusal,
  } = useMutation({
    // Two pages can have the same share, and only one of them may save it.
    mutationFn: async (input: Input) =>
      share === undefined
        ? save(input)
        : navigator.locks.request(`docket-share-${share.number}`, async () => save(input)),
    // This runs when all pages are new, and until then the form takes files. One that came during
    // the save waits for the next save, also after a reload.
    onSuccess: async (isComplete) => {
      if (isComplete && shareRef.current?.files.length === 0) {
        await endShare();
      }
    },
    onError: ({ message }) => {
      if (!isShown()) {
        onRefused(`The idea was not saved. ${message}`);
      }
    },
  });
  const addFiles = (files: File[]): void => {
    if (share !== undefined && shareRef.current === undefined) {
      return;
    }
    isLateRef.current ||= isPending;
    if (share === undefined) {
      const added = files.map((file) => ({ key: ++keyRef.current, file }));
      setChosen((before) => [...before, ...added]);
    } else {
      const added = files.map((file) => ({ request: newId(), file }));
      const shown = added.map((one) => ({ ...one, key: ++keyRef.current }));
      setChosen((before) => [...before, ...shown]);
      void keepShare({ files: [...(shareRef.current?.files ?? []), ...added] });
    }
  };
  const cancel = (): void => {
    // A save that runs still needs the share, and removes it when the server has all of it.
    if (share === undefined || isPending) {
      close();
    } else {
      void endShare().then(finish);
    }
  };
  // A file is enough, so with one an idea without a text is not wrong, also when it came later.
  const isRight = chosen.length > 0 && content.trim() === '' && isRefusal(refusal, true);
  const [ended, setEnded] = useState<Error | null>(null);
  if (isRight && ended !== refusal) {
    setEnded(refusal);
  }
  const error = isRight || ended === refusal ? null : refusal;
  const problems = chosen.filter(({ problem }) => problem !== undefined);
  const failure = problems.find(({ problem }) => isFailure(problem ?? null))?.problem;

  return (
    <Form
      error={error}
      isPending={isPending}
      names={{ text: 'content' }}
      ref={formRef}
      onSend={() => {
        isLateRef.current = false;
        mutate(
          {
            text: content,
            files: chosen,
            belongsTo: chosenProject === '' ? undefined : chosenProject,
          },
          {
            // This does not run when the owner closed this form, so a form after it stays open.
            onSuccess: (isComplete) => {
              if (isComplete && !isLateRef.current) {
                finish();
              }
            },
          },
        );
      }}
      onPaste={(event) => {
        const files = pastedFiles(event.clipboardData);
        if (files.length > 0) {
          event.preventDefault();
          addFiles(files);
        }
      }}
      onDragOver={(event) => {
        if (hasFiles(event.dataTransfer)) {
          event.preventDefault();
        }
      }}
      onDrop={(event) => {
        if (hasFiles(event.dataTransfer)) {
          event.preventDefault();
          addFiles([...event.dataTransfer.files]);
        }
      }}
    >
      <Field label="Idea" name="content">
        <textarea
          name="content"
          autoFocus
          data-first
          placeholder="Idea"
          rows={8}
          value={content}
          // A save has the text of its start. The text of an item that exists changes on its page.
          readOnly={isPending || isUnclear || item !== undefined}
          onChange={({ target }) => {
            setContent(target.value);
            writeDraft(target.value);
          }}
        />
      </Field>
      <Field label="Project" name="project" required={false}>
        <select
          name="project"
          value={chosenProject}
          disabled={isPending || isUnclear || item !== undefined}
          onChange={({ target }) => {
            setProject(target.value);
            writeProject(target.value);
          }}
        >
          <option value="">No project</option>
          {data === undefined ? (
            // The one of the draft, until its name is there.
            project !== '' && <option value={project}>{project}</option>
          ) : (
            <ProjectOptions projects={data.projects} />
          )}
        </select>
      </Field>
      <LaterError error={projectsError} />
      <AddFiles onFiles={addFiles} disabled={isPending} />
      {chosen.length > 0 && (
        <ul className="rows to-send" aria-label="Files">
          {chosen.map((one) => (
            <li key={one.key} className="row">
              <span className="wide">{one.file.name}</span>
              <span className="muted">{formatSize(one.file.size)}</span>
              <button
                type="button"
                className="button"
                aria-label={`Remove ${one.file.name}`}
                disabled={isPending || isUnclear}
                onClick={() => {
                  void takeOut(one);
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {problems.length > 0 && !isPending && (
        <div ref={showProblem} className="danger" role="alert">
          {problems.map(({ key, file, problem }) => (
            <p key={key}>
              {file.name}: {problem?.message}
            </p>
          ))}
        </div>
      )}
      {storeProblem !== undefined && error === null && (
        <p ref={showProblem} className="danger" role="alert">
          {storeProblem}
        </p>
      )}
      <FormEnd
        label={sendLabel('Save', failure ?? null)}
        error={error}
        isPending={isPending}
        onCancel={cancel}
      />
    </Form>
  );
}
