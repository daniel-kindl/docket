import type { z } from 'zod';
import { Refusal } from './errors.ts';

/** A refusal names this many problems, each with this many characters, and counts the rest. */
const MOST_PROBLEMS = 10;
const LONGEST_PROBLEM = 300;

const cut = (text: string): string =>
  text.length <= LONGEST_PROBLEM ? text : `${text.slice(0, LONGEST_PROBLEM).toWellFormed()}…`;

/** Checks an input. The refusal names each wrong field but never repeats its value. */
export function readInput<Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
): z.output<Schema> {
  const result = schema.safeParse(input);
  if (result.success) {
    return result.data;
  }
  const { issues } = result.error;
  const problems = issues.slice(0, MOST_PROBLEMS).map((issue) => {
    const field = issue.path.join('.');
    return cut(field === '' ? issue.message : `${field}: ${issue.message}`);
  });
  if (issues.length > MOST_PROBLEMS) {
    problems.push(`and ${issues.length - MOST_PROBLEMS} more`);
  }
  throw new Refusal(
    'invalid_input',
    problems.join('; '),
    'Correct these fields and send the request again.',
  );
}
