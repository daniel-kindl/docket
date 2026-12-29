// What the owner wrote in a form and did not send. It is still there when the form opens again.
import { useLayoutEffect, type RefObject } from 'react';

type Values = Map<string, string>;

const drafts = new Map<string, Values>();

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
): { keep: () => void; forget: () => void } {
  useLayoutEffect(() => {
    const values = name === undefined ? undefined : drafts.get(name);
    if (formRef.current !== null && values !== undefined) {
      for (const field of fieldsOf(formRef.current)) {
        // As a default value, the text would come back when the form is empty again.
        const { value } = field;
        field.value = values.get(field.name) ?? value;
        // A list that does not have the choice any more would be empty.
        if (field instanceof HTMLSelectElement && field.selectedIndex === -1) {
          field.value = value;
        }
      }
    }
  }, [formRef, name]);
  return {
    keep: () => {
      if (formRef.current !== null && name !== undefined) {
        drafts.set(
          name,
          new Map(fieldsOf(formRef.current).map((field) => [field.name, field.value])),
        );
      }
    },
    forget: () => {
      if (name !== undefined) {
        drafts.delete(name);
      }
    },
  };
}
