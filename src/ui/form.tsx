// A form keeps what the owner wrote until the server has it, and an error is at its field
// (SPEC.md, R-086). The server finds the errors. The browser only finds what it cannot send.
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type Ref,
} from 'react';
import { ApiError } from './api.ts';
import { useHold } from './hold.ts';
import { focusInPlace } from './place.ts';

type Problems = Readonly<Record<string, string>>;
const NONE: Problems = {};

interface FormState {
  problems: Problems;
  /** Whether the answer is on the way. What the owner writes now would be lost. */
  isPending: boolean;
  /** Whether each problem of the error has a field. Then the form does not say it again. */
  isAtFields: (error: Error) => boolean;
  /** Ends the errors of a row that the owner removes, and that of its list. */
  forget: (row: string) => void;
}

const FormContext = createContext<FormState>({
  problems: NONE,
  isPending: false,
  isAtFields: () => false,
  forget: () => undefined,
});

export const useForm = (): FormState => use(FormContext);

type Named = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const nameOf = (target: EventTarget): string => (target as Partial<Named>).name ?? '';

/** The fields that this input changes: its own, and the one that `data-fills` names. */
const changedBy = (target: EventTarget): string[] =>
  [
    nameOf(target),
    (target instanceof HTMLElement ? target.getAttribute('data-fills') : null) ?? '',
  ].filter((name) => name !== '');

/** What the browser has no value for, such as a date without a year. */
function findHalf(form: HTMLFormElement): Problems | undefined {
  const half = [...form.querySelectorAll<HTMLInputElement>('input[name]')].filter(
    ({ validity: { badInput, rangeOverflow }, type }) =>
      badInput || (type.startsWith('date') && rangeOverflow),
  );
  return half.length === 0
    ? undefined
    : Object.fromEntries(
        half.map(({ name, type }) => [
          name,
          type === 'number'
            ? 'Must be a number.'
            : `Must be a date${type === 'date' ? '' : ' and a time'} with a year of four digits.`,
        ]),
      );
}

const fieldsOf = (error: Error | null, names: Problems): Problems =>
  Object.fromEntries(
    Object.entries((error instanceof ApiError ? error.fields : undefined) ?? NONE).map(
      ([name, problem]) => [names[name] ?? name, problem],
    ),
  );

const hasField = (form: HTMLFormElement | null, name: string): boolean =>
  Boolean(
    form?.querySelector(`.field [name="${CSS.escape(name)}"], [data-list="${CSS.escape(name)}"]`),
  );

export function Form({
  error,
  isPending = false,
  onSend,
  names = NONE,
  onInput,
  ref,
  children,
  ...rest
}: {
  error: Error | null;
  isPending?: boolean;
  onSend: (form: HTMLFormElement) => void;
  /** The field of the form for a field of the request, when their names differ. */
  names?: Readonly<Record<string, string>>;
  ref?: Ref<HTMLFormElement | null>;
  children: ReactNode;
} & Omit<JSX.IntrinsicElements['form'], 'onSubmit' | 'ref'>): JSX.Element {
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState<HTMLFormElement | null>(null);
  const [half, setHalf] = useState<Problems>();
  /** The fields that the owner changed after this error. */
  const [changed, setChanged] = useState<{ error: Error | null; names: string[] }>();
  const state = useMemo<FormState>(() => {
    const past = changed?.error === error ? changed.names : [];
    const found = Object.entries({ ...fieldsOf(error, names), ...half });
    return {
      problems: Object.fromEntries(found.filter(([name]) => !past.includes(name))),
      isPending,
      isAtFields: (problem) => {
        const fields = Object.keys(fieldsOf(problem, names));
        // A field that the owner corrected can be gone since then, such as a row.
        return (
          fields.length > 0 &&
          fields.every((name) => (problem === error && past.includes(name)) || hasField(form, name))
        );
      },
      forget: (row) => {
        const own = found
          .map(([name]) => name)
          .filter((name) => name.startsWith(`${row}.`) || row.startsWith(`${name}.`));
        if (own.length > 0) {
          setChanged({ error, names: [...past, ...own] });
        }
      },
    };
  }, [error, names, half, changed, isPending, form]);
  useImperativeHandle<HTMLFormElement | null, HTMLFormElement | null>(
    ref,
    () => formRef.current,
    [],
  );
  const keep = useCallback((element: HTMLFormElement | null) => {
    formRef.current = element;
    setForm(element);
  }, []);
  useHold(isPending);
  // The request has the values of its start, so what the owner changes now would be lost.
  useLayoutEffect(() => {
    const parts = isPending
      ? [...(formRef.current?.children ?? [])].filter(
          (part) => part instanceof HTMLElement && !part.matches('.buttons'),
        )
      : [];
    for (const part of parts) {
      part.toggleAttribute('inert', true);
    }
    return () => {
      for (const part of parts) {
        part.toggleAttribute('inert', false);
      }
    };
  }, [isPending]);
  useEffect(() => {
    if (error !== null || half !== undefined) {
      const wrong = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      wrong?.focus();
      if (document.activeElement === document.body) {
        // The button was off during the request. It can be outside of the form.
        const button = [...(formRef.current?.elements ?? [])].find(
          (element) => element instanceof HTMLButtonElement && element.type === 'submit',
        );
        focusInPlace(button instanceof HTMLElement ? button : null);
      }
    }
  }, [error, half]);
  return (
    <form
      {...rest}
      ref={keep}
      noValidate
      onInput={(event) => {
        const right = changedBy(event.target).filter((name) => state.problems[name] !== undefined);
        if (right.length > 0) {
          const past = changed?.error === error ? changed.names : [];
          setChanged({ error, names: [...past, ...right] });
        }
        onInput?.(event);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        const found = findHalf(event.currentTarget);
        setHalf(found);
        // Nothing goes to the server with a half date, so what the owner corrected stays correct.
        setChanged(
          found === undefined || changed?.error !== error
            ? undefined
            : { error, names: changed.names.filter((name) => found[name] === undefined) },
        );
        if (found === undefined && !isPending) {
          onSend(event.currentTarget);
        }
      }}
    >
      <FormContext value={state}>{children}</FormContext>
    </form>
  );
}

/** The name of a field, the field, and what is wrong with it. */
export function FieldArea({
  label,
  name,
  children,
}: {
  /** Without it, the field has a name of its own, such as `aria-label`. */
  label?: string;
  name: string;
  children: ReactNode;
}): JSX.Element {
  const { problems, isPending } = useForm();
  const problem = problems[name];
  const id = useId();
  const areaRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const field = areaRef.current?.querySelector('input, select, textarea');
    if (field === null || field === undefined || problem === undefined) {
      return undefined;
    }
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', id);
    return () => {
      field.removeAttribute('aria-invalid');
      field.removeAttribute('aria-describedby');
    };
  }, [problem, id]);
  return (
    <div ref={areaRef} className="field" inert={isPending}>
      {label === undefined ? (
        children
      ) : (
        <label>
          <span>{label}</span>
          {children}
        </label>
      )}
      {problem !== undefined && (
        <p id={id} className="danger">
          {problem}
        </p>
      )}
    </div>
  );
}
