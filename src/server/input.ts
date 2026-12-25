import type { z } from 'zod';
import { Refusal } from './errors.ts';

/** Checks an input. The refusal names each wrong field but never repeats its value. */
export function readInput<Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
): z.output<Schema> {
  const result = schema.safeParse(input);
  if (result.success) {
    return result.data;
  }
  const problems = result.error.issues.map((issue) => {
    const field = issue.path.join('.');
    return field === '' ? issue.message : `${field}: ${issue.message}`;
  });
  throw new Refusal(
    'invalid_input',
    problems.join('; '),
    'Correct these fields and send the request again.',
  );
}
