/** The error codes of SPEC.md, Table 4, that this version can return. */
export type ErrorCode =
  | 'invalid_input'
  | 'not_found'
  | 'not_allowed'
  | 'not_startable'
  | 'already_claimed'
  | 'claim_ended'
  | 'version_conflict'
  | 'cycle'
  | 'submission_outdated'
  | 'not_ready_to_finish'
  | 'github_unavailable'
  | 'request_id_reused'
  | 'too_large'
  | 'wrong_type'
  | 'conflict';

/** A refused request. `next` is the next useful action for the caller. */
export class Refusal extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly next: string,
    /** The task that the request is about, for the log. */
    readonly task?: string,
    readonly claim?: number,
    /** What the caller needs to try again, for `version_conflict`, in the form of its interface. */
    readonly current?: object,
  ) {
    super(message);
  }
}

/** Refuses values of an input. The message for an agent names each field, as the schemas do. */
export class WrongFields extends Refusal {
  /** What the owner reads at each field of a form. */
  readonly fields: Record<string, string>;

  constructor(
    problems: { field: string; problem: string }[],
    next: string,
    {
      code = 'invalid_input',
      message = problems.map(({ field, problem }) => `${field}: ${problem}`).join('; '),
      task,
    }: { code?: 'invalid_input' | 'conflict'; message?: string; task?: string } = {},
  ) {
    super(code, message, next, task);
    this.fields = Object.fromEntries(
      problems.map(({ field, problem }) => [
        field,
        `${problem.charAt(0).toUpperCase()}${problem.slice(1).replace(/\.$/, '')}.`,
      ]),
    );
  }
}
