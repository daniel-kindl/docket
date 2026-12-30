import type { z } from 'zod';
import { WrongFields } from './errors.ts';

/** The message names this many problems, each with this many characters, and counts the rest. */
const MOST_PROBLEMS = 10;
const LONGEST_PROBLEM = 300;

const cut = (text: string): string =>
  text.length <= LONGEST_PROBLEM ? text : `${text.slice(0, LONGEST_PROBLEM).toWellFormed()}…`;

/** What the schemas do not say in words of their own. The owner reads it at the field. */
const inWords: z.core.$ZodErrorMap = (issue) => {
  if (issue.code === 'invalid_type' && issue.input === undefined) {
    return 'is required';
  }
  if (issue.code === 'invalid_type' && ['number', 'int'].includes(issue.expected)) {
    return 'must be a whole number';
  }
  if (issue.code === 'invalid_format' && issue.format === 'date') {
    return 'must be a day such as 2027-01-31';
  }
  if (issue.code === 'too_small' && issue.origin === 'string' && issue.minimum === 1) {
    return 'must not be empty';
  }
  if (issue.code === 'too_small' && issue.origin !== 'string' && issue.minimum === 0) {
    return issue.inclusive === true ? 'must be 0 or more' : 'must be a number more than 0';
  }
  if (issue.code === 'too_big' && issue.origin === 'string') {
    return `must have at most ${issue.maximum} characters`;
  }
  return undefined;
};

/** The field and its problem. A field that can have several forms gives the problem of each. */
function describe(issue: z.core.$ZodIssue): string {
  const text = problemOf(issue);
  const field = issue.path.join('.');
  return field === '' ? text : `${field}: ${text}`;
}

function problemOf(issue: z.core.$ZodIssue): string {
  const forms =
    issue.code === 'invalid_union' && issue.message === 'Invalid input'
      ? new Set(issue.errors.map((problems) => problems.map(describe).join(', ')))
      : new Set<string>();
  return forms.size === 0 ? issue.message : [...forms].join(', or ');
}

/** What a form sends in an object of its own: the changes of a task, and the filter of a view. */
const GROUPS = ['changes', 'filter'];

/** A form has a field for each part of each row of these, such as "links.0.url". */
const ROWS = ['links', 'checklist'];

/** The field of a form that has the problem. */
function fieldOf({ path }: z.core.$ZodIssue): string {
  const [first = '', ...rest] = path.map(String);
  const own = GROUPS.includes(first) && rest.length > 0 ? rest : [first, ...rest];
  return ROWS.includes(own[0] ?? '') ? own.join('.') : (own[0] ?? '');
}

/** Checks an input. The refusal names each wrong field but never repeats its value. */
export function readInput<Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
): z.output<Schema> {
  const result = schema.safeParse(input, { error: inWords });
  if (result.success) {
    return result.data;
  }
  const { issues } = result.error;
  const problems = issues.slice(0, MOST_PROBLEMS).map((issue) => cut(describe(issue)));
  if (issues.length > MOST_PROBLEMS) {
    problems.push(`and ${issues.length - MOST_PROBLEMS} more`);
  }
  throw new WrongFields(
    issues
      .map((issue) => ({ field: fieldOf(issue), problem: cut(problemOf(issue)) }))
      // A problem of the whole request has no field.
      .filter(({ field }) => field !== '')
      .reverse(),
    'Correct these fields and send the request again.',
    { message: problems.join('; ') },
  );
}
