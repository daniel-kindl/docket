// The one form of a new item of the Dump (SPEC.md, R-045). What the owner writes stays in the
// browser until the server has it. Chosen files do not survive a reload.
import { useMutation } from '@tanstack/react-query';
import { createContext, useRef, useState, type JSX } from 'react';
import { send, sendFile } from './api.ts';
import { AddFiles, hasFiles, pastedFiles } from './attach.tsx';
import { formatSize } from './format.ts';
import { Field, FormEnd } from './parts.tsx';

/** Opens the dialog from a page, so that the frame says what was saved. */
export const AddIdeaContext = createContext<() => void>(() => undefined);

const DRAFT = 'docket-idea';

interface Chosen {
  key: number;
  file: File;
  /** Why the server refused it. */
  problem?: string | undefined;
}

/**
 * One save stores the text and all files. The item exists as soon as the server has the text or a
 * first file. A later save sends only the files that are still missing.
 */
export function IdeaForm({
  close,
  onSaved,
  onRefused,
}: {
  close: () => void;
  /** Runs when the item exists. */
  onSaved: (number: number) => void;
  /** Runs for each thing that a save did not store, when the owner closed the form during it. */
  onRefused: (problem: string) => void;
}): JSX.Element {
  const [content, setContent] = useState(() => localStorage.getItem(DRAFT) ?? '');
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const [item, setItem] = useState<number>();
  const keyRef = useRef(0);
  /** Files came while a save was running. They wait for the next one. */
  const isLateRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  /** The dialog knows first: the browser hides it a moment before the page takes the form out. */
  const isShown = (): boolean => formRef.current?.closest('dialog')?.open === true;
  const takeOut = (key: number): void => {
    setChosen((before) => before.filter((one) => one.key !== key));
  };

  const { mutate, isPending, error } = useMutation({
    mutationFn: async ({ text, files }: { text: string; files: Chosen[] }) => {
      let number = item;
      const exists = (made: number): void => {
        number = made;
        setItem(made);
        // The owner can have written more in another page.
        if (localStorage.getItem(DRAFT) === text) {
          localStorage.removeItem(DRAFT);
        }
        onSaved(made);
      };
      // Without a text, the first file makes the item.
      if (number === undefined && (text.trim() !== '' || files.length === 0)) {
        const made = (await send('POST', '/api/ideas', { content: text })) as { number: number };
        exists(made.number);
      }
      const problems = new Map<number, string>();
      for (const { key, file } of files) {
        try {
          if (number === undefined) {
            const made = (await sendFile('/api/ideas/files', file)) as { number: number };
            exists(made.number);
          } else {
            await sendFile(`/api/ideas/${number}/files`, file);
          }
          takeOut(key);
        } catch (refused) {
          problems.set(key, refused instanceof Error ? refused.message : 'It was not saved.');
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
            onRefused(`${file.name}: ${problem}`);
          }
        }
      }
      return problems.size === 0;
    },
    onError: ({ message }) => {
      if (!isShown()) {
        onRefused(`The idea was not saved. ${message}`);
      }
    },
  });
  const addFiles = (files: File[]): void => {
    isLateRef.current ||= isPending;
    const added = files.map((file) => ({ key: ++keyRef.current, file }));
    setChosen((before) => [...before, ...added]);
  };
  const problems = chosen.filter(({ problem }) => problem !== undefined);

  return (
    <form
      ref={formRef}
      onSubmit={(event) => {
        event.preventDefault();
        isLateRef.current = false;
        mutate(
          { text: content, files: chosen },
          {
            // This does not run when the owner closed this form, so a form after it stays open.
            onSuccess: (isComplete) => {
              if (isComplete && !isLateRef.current) {
                close();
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
          rows={8}
          value={content}
          // A save has the text of its start. The text of an item that exists changes on its page.
          readOnly={isPending || item !== undefined}
          onChange={({ target }) => {
            setContent(target.value);
            localStorage.setItem(DRAFT, target.value);
          }}
        />
      </Field>
      <AddFiles onFiles={addFiles} disabled={isPending} />
      {chosen.length > 0 && (
        <ul className="rows to-send" aria-label="Files">
          {chosen.map(({ key, file }) => (
            <li key={key} className="row">
              <span className="wide">{file.name}</span>
              <span className="muted">{formatSize(file.size)}</span>
              <button
                type="button"
                className="button"
                aria-label={`Remove ${file.name}`}
                disabled={isPending}
                onClick={() => {
                  takeOut(key);
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {problems.length > 0 && !isPending && (
        <div className="danger" role="alert">
          {problems.map(({ key, file, problem }) => (
            <p key={key}>
              {file.name}: {problem}
            </p>
          ))}
        </div>
      )}
      <FormEnd label="Save" error={error} isPending={isPending} onCancel={close} />
    </form>
  );
}
