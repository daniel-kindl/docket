/** The error codes of SPEC.md, Table 4, that this version can return. */
export type ErrorCode =
  | 'invalid_input'
  | 'not_found'
  | 'not_allowed'
  | 'not_startable'
  | 'already_claimed'
  | 'claim_ended'
  | 'submission_outdated'
  | 'not_ready_to_finish'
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
  ) {
    super(message);
  }
}
