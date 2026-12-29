// What the owner wrote in a form and did not send. It is still there when the form opens again.
import { useLayoutEffect, type RefObject } from 'react';

type Values = Map<string, string>;

const drafts = new Map<string, Values>();

/** The form that shows a draft now. */
const shown = new Map<string, HTMLFormElement>();

type Named = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const fieldsOf = (form: HTMLFormElement): Named[] =>
  [...form.querySelectorAll<Named>('input, select, textarea')].filter(
    (field) =>
      field.name !== '' &&
      field.type !== 'hidden' &&
      // Of a choice, only the selected answer is what the owner wrote.
      (field.type !== 'radio' || (field as HTMLInputElement).checked),
  );

/** For a field that comes later than its form. */
export const draftOf = (name: string, field: string): string | undefined =>
  drafts.get(name)?.get(field);

/** Keeps the fields of a form under a name. Without a name, it keeps nothing. */
export function useDraft(
  formRef: RefObject<HTMLFormElement | null>,
  name: string | undefined,
): {
  keep: () => void;
  forget: () => void;
  /** Call it when the form is sent, and the result when the answer is good. */
  sending: () => () => void;
} {
  useLayoutEffect(() => {
    const form = formRef.current;
    if (form === null || name === undefined) {
      return undefined;
    }
    const values = drafts.get(name);
    if (values !== undefined) {
      for (const field of fieldsOf(form)) {
        // As a default value, the text would come back when the form is empty again.
        const { value } = field;
        field.value = values.get(field.name) ?? value;
        // A list that does not have the choice any more would be empty.
        if (field instanceof HTMLSelectElement && field.selectedIndex === -1) {
          field.value = value;
        }
      }
    }
    shown.set(name, form);
    return () => {
      if (shown.get(name) === form) {
        shown.delete(name);
      }
    };
  }, [formRef, name]);
  const forget = (): void => {
    if (name !== undefined) {
      drafts.delete(name);
    }
  };
  return {
    keep: () => {
      if (formRef.current !== null && name !== undefined) {
        drafts.set(
          name,
          new Map(fieldsOf(formRef.current).map((field) => [field.name, field.value])),
        );
      }
    },
    forget,
    sending: () => {
      const sent = name === undefined ? undefined : drafts.get(name);
      return () => {
        if (formRef.current !== null) {
          forget();
          formRef.current.reset();
        } else if (name !== undefined && sent !== undefined && drafts.get(name) === sent) {
          // The owner closed the form. The next one can show what is sent now, or a newer text.
          forget();
          shown.get(name)?.reset();
        }
      };
    },
  };
}
