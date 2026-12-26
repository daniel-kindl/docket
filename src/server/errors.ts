import type { CurrentIdea, CurrentText } from '../shared/schemas.ts';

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
    /** What the caller needs to try again, for `version_conflict`. */
    readonly current?: CurrentText | CurrentIdea,
  ) {
    super(message);
  }
}
