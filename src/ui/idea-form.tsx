// The one field of a new item of the Dump (SPEC.md, R-045). What the owner writes stays in the
// browser until the server has it.
import { useMutation } from '@tanstack/react-query';
import { createContext, useState, type JSX } from 'react';
import { send } from './api.ts';
import { Field, FormEnd } from './parts.tsx';

/** Opens the dialog from a page, so that the frame says what was saved. */
export const AddIdeaContext = createContext<() => void>(() => undefined);

const DRAFT = 'docket-idea';

export function IdeaForm({
  close,
  onDone,
}: {
  close: () => void;
  onDone: (number: number) => void;
}): JSX.Element {
  const [content, setContent] = useState(() => localStorage.getItem(DRAFT) ?? '');
  const { mutate, isPending, error } = useMutation({
    mutationFn: async (sent: string) =>
      (await send('POST', '/api/ideas', { content: sent })) as { number: number },
    onSuccess: ({ number }, sent) => {
      // The owner can have written more in another page.
      if (localStorage.getItem(DRAFT) === sent) {
        localStorage.removeItem(DRAFT);
      }
      onDone(number);
    },
  });
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        mutate(content);
      }}
    >
      <Field label="Idea" name="content">
        <textarea
          name="content"
          rows={8}
          value={content}
          onChange={({ target }) => {
            setContent(target.value);
            localStorage.setItem(DRAFT, target.value);
          }}
        />
      </Field>
      <FormEnd label="Save" error={error} isPending={isPending} onCancel={close} />
    </form>
  );
}
