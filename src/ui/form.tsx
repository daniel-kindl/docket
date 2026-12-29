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
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type Ref,
} from 'react';
import { ApiError } from './api.ts';
import { useHold } from './hold.ts';

type Problems = Readonly<Record<string, string>>;
const NONE: Problems = {};

interface FormState {
  problems: Problems;
  /** Whether the answer is on the way. What the owner writes now would be lost. */
  isPending: boolean;
  /** Whether each problem of the error has a field. Then the form does not say it again. */
  isAtFields: (error: Error) => boolean;
}

const FormContext = createContext<FormState>({
  problems: NONE,
  isPending: false,
  isAtFields: () => false,
});

export const useForm = (): FormState => use(FormContext);

type Named = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const nameOf = (target: EventTarget): string => (target as Partial<Named>).name ?? '';

/** What is in a field and has no value, such as a date without a year. */
function findHalf(form: HTMLFormElement): Problems | undefined {
  const half = [...form.querySelectorAll<HTMLInputElement>('input[name]')].filter(
    ({ validity }) => validity.badInput,
  );
  return half.length === 0
    ? undefined
    : Object.fromEntries(
        half.map(({ name, type }) => [
          name,
          type === 'number' ? 'Must be a number.' : 'Must be a complete date.',
        ]),
      );
}

const hasField = (form: HTMLFormElement | null, name: string): boolean =>
  form?.querySelector(`.field [name="${CSS.escape(name)}"]`) != null;

export function Form({
  error,
  isPending = false,
  onSend,
  onInput,
  ref,
  children,
  ...rest
}: {
  error: Error | null;
  isPending?: boolean;
  onSend: (form: HTMLFormElement) => void;
  ref?: Ref<HTMLFormElement>;
  children: ReactNode;
} & Omit<JSX.IntrinsicElements['form'], 'onSubmit' | 'ref'>): JSX.Element {
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState<HTMLFormElement | null>(null);
  const [half, setHalf] = useState<Problems>();
  /** The fields that the owner changed after this error. */
  const [changed, setChanged] = useState<{ error: Error | null; names: string[] }>();
  const refused = error instanceof ApiError ? error.fields : undefined;
  const past = changed?.error === error ? changed.names : [];
  const problems = Object.fromEntries(
    Object.entries({ ...refused, ...half }).filter(([name]) => !past.includes(name)),
  );
  useImperativeHandle(ref, () => formRef.current as HTMLFormElement, []);
  const keep = useCallback((element: HTMLFormElement | null) => {
    formRef.current = element;
    setForm(element);
  }, []);
  useHold(isPending);
  useEffect(() => {
    if (error !== null || half !== undefined) {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [error, half]);
  return (
    <form
      {...rest}
      ref={keep}
      noValidate
      onInput={(event) => {
        const name = nameOf(event.target);
        if (problems[name] !== undefined) {
          setChanged({ error, names: [...past, name] });
        }
        onInput?.(event);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        const found = findHalf(event.currentTarget);
        setHalf(found);
        setChanged(undefined);
        if (found === undefined && !isPending) {
          onSend(event.currentTarget);
        }
      }}
    >
      <FormContext
        value={{
          problems,
          isPending,
          isAtFields: (problem) => {
            const names = problem instanceof ApiError ? Object.keys(problem.fields ?? {}) : [];
            return names.length > 0 && names.every((name) => hasField(form, name));
          },
        }}
      >
        {children}
      </FormContext>
    </form>
  );
}

/** The name of a field, the field, and what is wrong with it. */
export function FieldArea({
  label,
  name,
  children,
}: {
  label: string;
  name: string;
  children: ReactNode;
}): JSX.Element {
  const { problems, isPending } = useForm();
  const problem = problems[name];
  const id = useId();
  const labelRef = useRef<HTMLLabelElement>(null);
  useLayoutEffect(() => {
    const field = labelRef.current?.control;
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
    <div className="field" inert={isPending}>
      <label ref={labelRef}>
        {label}
        {children}
      </label>
      {problem !== undefined && (
        <p id={id} className="danger">
          {problem}
        </p>
      )}
    </div>
  );
}
